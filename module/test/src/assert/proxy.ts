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

const readSourceLine = (importName: string | undefined, line: number | undefined): string | undefined => {
  if (!importName || !line || line < 1) {
    return;
  }
  const sourceFile = RuntimeIndex.getFromImport(importName)?.sourceFile;
  if (!sourceFile) {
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
  const text = readSourceLine(importName, line) ?? operator;
  const assertionError = error instanceof AssertionError ? error : undefined;
  const normalizedError = error instanceof Error ? error : undefined;

  AssertCapture.add({
    import: importName,
    line,
    operator: assertionError?.operator ?? operator,
    text,
    ...(assertionError
      ? {
          actual: assertionError.actual,
          expected: assertionError.expected,
          message: assertionError.message
        }
      : normalizedError
        ? { message: normalizedError.message }
        : {}),
    ...(normalizedError ? { error: normalizedError } : {})
  });
};

const captureCallerPosition = (boundary: Function): { import: string; line: number } | undefined => {
  const holder = new Error();
  Error.captureStackTrace(holder, boundary);
  return AssertUtil.getPositionOfError(holder, SKIP_IMPORTS);
};

const invokeWrapped = <T extends (...args: never[]) => unknown>(
  target: T,
  thisArg: unknown,
  args: Parameters<T>,
  operator: string,
  boundary: Function
): ReturnType<T> => {
  if (!AssertCapture.hasListeners() || nestedContext.getStore()) {
    return Reflect.apply(target, thisArg, args) as ReturnType<T>;
  }

  const position = captureCallerPosition(boundary);
  const execute = (): unknown => Reflect.apply(target, thisArg, args);
  const isNested = NESTED_ASSERT_OPERATORS.has(operator);

  try {
    const result = isNested ? nestedContext.run(true, execute) : execute();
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
      ) as ReturnType<T>;
    }
    emitResult(operator, position);
    return result as ReturnType<T>;
  } catch (error) {
    emitResult(operator, position, error);
    throw error;
  }
};

const createAssertProxy = (target: typeof nodeAssert): typeof nodeAssert => {
  const wrappedMethods = new Map<PropertyKey, unknown>();

  const proxy = new Proxy(target, {
    apply(fn, thisArg, args): unknown {
      return invokeWrapped(fn, thisArg, args as Parameters<typeof fn>, 'ok', proxy);
    },
    get(obj, property, receiver): unknown {
      if (property === 'AssertionError') {
        return Reflect.get(obj, property, receiver);
      }
      if (property === 'strict') {
        let strictProxy = wrappedMethods.get(property);
        if (!strictProxy) {
          strictProxy = createAssertProxy(Reflect.get(obj, property, receiver) as typeof nodeAssert);
          wrappedMethods.set(property, strictProxy);
        }
        return strictProxy;
      }
      const value = Reflect.get(obj, property, receiver);
      if (typeof value !== 'function' || typeof property !== 'string') {
        return value;
      }
      let wrapped = wrappedMethods.get(property);
      if (!wrapped) {
        const method = function (...args: unknown[]): unknown {
          return invokeWrapped(value as (...parameters: never[]) => unknown, obj, args as never[], property, method);
        };
        wrapped = method;
        wrappedMethods.set(property, wrapped);
      }
      return wrapped;
    }
  });

  return proxy;
};

const assertProxy = createAssertProxy(nodeAssert);

export const {
  ok,
  equal,
  notEqual,
  deepEqual,
  notDeepEqual,
  strictEqual,
  notStrictEqual,
  deepStrictEqual,
  notDeepStrictEqual,
  throws,
  doesNotThrow,
  rejects,
  doesNotReject,
  fail,
  ifError,
  match,
  doesNotMatch,
  partialDeepStrictEqual,
  strict
} = assertProxy;

export { AssertionError };
export default assertProxy;
