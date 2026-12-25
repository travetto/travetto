import nodeAssert, { AssertionError } from 'node:assert';
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import { isPromise } from 'node:util/types';

import { RuntimeIndex } from '@travetto/runtime';

import { AssertCapture } from './capture.ts';
import { AssertUtil } from './util.ts';

const NESTED_ASSERT_OPERATORS = new Set(['throws', 'doesNotThrow', 'rejects', 'doesNotReject']);
const SKIP_IMPORTS = new Set(['@travetto/test/src/assert/proxy.ts', '@travetto/test/src/assert/proxy']);
const nestedContext = new AsyncLocalStorage<boolean>();
const sourceLineCache = new Map<string, string[]>();

const readSourceLine = (importName: string, line: number): string | undefined => {
  const sourceFile = importName ? RuntimeIndex.getFromImport(importName)?.sourceFile : undefined;
  if (!sourceFile || line < 1) {
    return;
  }
  let lines = sourceLineCache.get(sourceFile);
  if (!lines) {
    try {
      lines = fs.readFileSync(sourceFile, 'utf8').split('\n');
      sourceLineCache.set(sourceFile, lines);
    } catch {
      return;
    }
  }
  return lines[line - 1]?.trim();
};

const emitResult = (operator: string, position: { import: string; line: number } | undefined, error?: unknown): void => {
  const importName = position?.import ?? '';
  const line = position?.line ?? 1;
  const assertionError = error instanceof AssertionError ? error : undefined;
  const normalizedError = error instanceof Error ? error : undefined;

  AssertCapture.add({
    import: importName,
    line,
    operator: assertionError?.operator ?? operator,
    text: readSourceLine(importName, line) ?? operator,
    ...(assertionError
      ? { actual: assertionError.actual, expected: assertionError.expected, message: assertionError.message }
      : normalizedError
        ? { message: normalizedError.message }
        : {}),
    ...(normalizedError ? { error: normalizedError } : {})
  });
};

const invokeWrapped = (target: Function, thisArg: unknown, args: unknown[], operator: string, boundary: Function): unknown => {
  if (!AssertCapture.hasListeners() || nestedContext.getStore()) {
    return Reflect.apply(target, thisArg, args);
  }

  const holder = new Error();
  Error.captureStackTrace(holder, boundary);
  const position = AssertUtil.getPositionOfError(holder, SKIP_IMPORTS);
  const execute = (): unknown => Reflect.apply(target, thisArg, args);

  try {
    const result = NESTED_ASSERT_OPERATORS.has(operator) ? nestedContext.run(true, execute) : execute();
    if (isPromise(result)) {
      return result.then(
        value => {
          emitResult(operator, position);
          return value;
        },
        error => {
          emitResult(operator, position, error);
          throw error;
        }
      );
    }
    emitResult(operator, position);
    return result;
  } catch (error) {
    emitResult(operator, position, error);
    throw error;
  }
};

const wrappedMethods = new Map<PropertyKey, Function>();

const assertProxy = new Proxy(nodeAssert, {
  apply(target, thisArg, args): unknown {
    return invokeWrapped(target, thisArg, args, 'ok', assertProxy);
  },
  get(target, property, receiver): unknown {
    if (property === 'AssertionError') {
      return AssertionError;
    }
    const value = Reflect.get(target, property, receiver);
    if (typeof value !== 'function' || typeof property !== 'string') {
      return value;
    }
    return wrappedMethods.getOrInsertComputed(property, () => {
      const method = (...args: unknown[]): unknown => invokeWrapped(value, target, args, property, method);
      return method;
    });
  }
});

export { AssertionError };
export default assertProxy;
