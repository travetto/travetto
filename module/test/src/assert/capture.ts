import { AssertionError } from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import module from 'node:module';
import { fileURLToPath } from 'node:url';
import { isPromise } from 'node:util/types';

import { RuntimeIndex } from '@travetto/runtime';

import type { Assertion, TestConfig } from '../model/test.ts';
import { AssertExpression } from './expression.ts';
import { AssertUtil } from './util.ts';

export interface CapturedAssertion extends Partial<Assertion> {
  import: string;
  line: number;
  text: string;
  operator: string;
}

/**
 * Assertion capturer
 */
class $AssertCapture {
  #emitter = new EventEmitter();
  #capturedErrors = new WeakSet<Error>();
  #hookRegistered = false;

  /**
   * Register an ESM resolve hook that redirects `node:assert` and `node:assert/strict` imports to the assert proxies
   */
  registerHook(): void {
    if (this.#hookRegistered) {
      return;
    }
    this.#hookRegistered = true;
    const assertDirectoryUrl = new URL('./', import.meta.url).href;
    const strictProxyUrl = new URL('./strict.js', import.meta.url).href;
    const looseProxyUrl = new URL('./loose.js', import.meta.url).href;

    module.registerHooks({
      resolve(specifier, context, nextResolve) {
        const parentUrl = context.parentURL ?? '';
        if (
          parentUrl.startsWith('file://') &&
          !parentUrl.startsWith(assertDirectoryUrl) &&
          RuntimeIndex.getEntry(fileURLToPath(parentUrl))
        ) {
          if (specifier === 'node:assert/strict' || specifier === 'assert/strict') {
            return { url: strictProxyUrl, shortCircuit: true };
          }
          if (specifier === 'node:assert' || specifier === 'assert') {
            return { url: looseProxyUrl, shortCircuit: true };
          }
        }
        return nextResolve(specifier, context);
      }
    });
  }

  /**
   * Whether any collector is currently listening for assertions
   */
  hasListeners(): boolean {
    return this.#emitter.listenerCount('assert') > 0;
  }

  /**
   * Whether an error has already been recorded as an assertion event
   */
  isCaptured(error: Error): boolean {
    return this.#capturedErrors.has(error);
  }

  /**
   * Capture the caller source location relative to `boundary` when listeners are attached (or when forced)
   */
  capturePosition(boundary: Function, force = false): { import: string; line: number } | undefined {
    if (!force && !this.hasListeners()) {
      return undefined;
    }
    const holder = new Error();
    Error.captureStackTrace(holder, boundary);
    return AssertUtil.getPositionOfError(holder);
  }

  /**
   * Evaluate a truthy assertion (`assert()` / `assert.ok()`), parsing the source expression for richer diagnostics
   */
  checkOk(value: unknown, stackStartFn: Function, message?: string | Error): void {
    const listening = this.hasListeners();
    if (!value) {
      const position = this.capturePosition(stackStartFn, true);
      const parsed = AssertExpression.parseAtPosition(position, message !== undefined);
      const operator = parsed?.operator ?? 'ok';
      const hasActual = !parsed || operator === 'ok' || parsed.actualIsLiteral;
      const hasExpected = !parsed || parsed.expectedIsLiteral;
      const actual = !parsed || operator === 'ok' ? value : parsed.actual;
      const expected = parsed ? parsed.expected : true;
      const error =
        message instanceof Error
          ? message
          : new AssertionError({
              message: message ?? parsed?.message ?? `Expected truthy value, received ${String(value)}`,
              ...(hasActual ? { actual } : {}),
              ...(hasExpected ? { expected } : {}),
              operator,
              stackStartFn
            });
      if (listening && position) {
        this.record({ operator, position, error, text: parsed?.callText, hasActual, hasExpected });
      }
      throw error;
    }
    if (listening) {
      const position = this.capturePosition(stackStartFn);
      if (position) {
        this.record({ operator: 'ok', position });
      }
    }
  }

  /**
   * Wrap an external assertion function (e.g. from `node:assert/strict`) to capture its outcomes
   */
  wrap<T extends Function>(operator: string, target: T, thisArg: unknown): T {
    const wrapped = (...args: unknown[]): unknown => {
      const position = this.capturePosition(wrapped);
      try {
        const result = target.apply(thisArg, args);
        if (isPromise(result)) {
          return result.then(
            value => {
              if (position) {
                this.record({ operator, position });
              }
              return value;
            },
            error => {
              if (position) {
                this.record({ operator, position, error });
              }
              throw error;
            }
          );
        }
        if (position) {
          this.record({ operator, position });
        }
        return result;
      } catch (error) {
        if (position) {
          this.record({ operator, position, error });
        }
        throw error;
      }
    };
    return wrapped as unknown as T;
  }

  /**
   * Record an assertion outcome, enriching error details and source line text
   */
  record(input: {
    operator: string;
    position?: { import: string; line: number };
    error?: unknown;
    text?: string;
    hasActual?: boolean;
    hasExpected?: boolean;
  }): void {
    const { operator, position, error, text, hasActual = true, hasExpected = true } = input;
    const importName = position?.import ?? '';
    const line = position?.line ?? 1;
    const assertionError = error instanceof AssertionError ? error : undefined;
    const normalizedError = error instanceof Error ? error : undefined;

    this.add({
      import: importName,
      line,
      operator: assertionError?.operator ?? operator,
      text:
        text ??
        (line > 0
          ? AssertUtil.readSourceLines(importName)
              ?.at(line - 1)
              ?.trim()
          : undefined) ??
        operator,
      ...(assertionError
        ? {
            ...(hasActual ? { actual: assertionError.actual } : {}),
            ...(hasExpected ? { expected: assertionError.expected } : {}),
            message: assertionError.message
          }
        : normalizedError
          ? { message: normalizedError.message }
          : {}),
      ...(normalizedError ? { error: normalizedError } : {})
    });
  }

  /**
   * Collect all events until the handler is closed
   * @param test Test to capture for
   * @param listener optional listener for events
   */
  collector(test: TestConfig, listener?: (a: Assertion) => void): () => Assertion[] {
    const assertions: Assertion[] = [];

    // Emit and collect, every assertion as it occurs
    const handler = (a: CapturedAssertion): void => {
      const assertion: Assertion = {
        ...a,
        className: test.className,
        methodName: test.methodName
      };
      assertions.push(assertion);
      if (listener) {
        listener(assertion);
      }
    };

    this.#emitter.on('assert', handler);

    return () => {
      this.#emitter.off('assert', handler);
      return assertions;
    };
  }

  add(a: CapturedAssertion): void {
    if (a.error) {
      this.#capturedErrors.add(a.error);
    }
    this.#emitter.emit('assert', a);
  }
}

export const AssertCapture = new $AssertCapture();
