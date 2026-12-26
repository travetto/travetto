import { AssertionError } from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { isPromise } from 'node:util/types';

import type { Assertion, TestConfig } from '../model/test.ts';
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
   * Capture the caller source location relative to `boundary` when listeners are attached
   */
  capturePosition(boundary: Function): { import: string; line: number } | undefined {
    if (!this.hasListeners()) {
      return undefined;
    }
    const holder = new Error();
    Error.captureStackTrace(holder, boundary);
    return AssertUtil.getPositionOfError(holder);
  }

  /**
   * Evaluate a condition, recording the assertion outcome and throwing on failure
   */
  check(condition: boolean, operator: string, stackStartFn: Function, createError: () => AssertionError): void {
    const position = this.capturePosition(stackStartFn);
    if (!condition) {
      const error = createError();
      if (position) {
        this.record(operator, position, error);
      }
      throw error;
    }
    if (position) {
      this.record(operator, position);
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
                this.record(operator, position);
              }
              return value;
            },
            error => {
              if (position) {
                this.record(operator, position, error);
              }
              throw error;
            }
          );
        }
        if (position) {
          this.record(operator, position);
        }
        return result;
      } catch (error) {
        if (position) {
          this.record(operator, position, error);
        }
        throw error;
      }
    };
    return wrapped as unknown as T;
  }

  /**
   * Record an assertion outcome, enriching error details and source line text
   */
  record(operator: string, position: { import: string; line: number } | undefined, error?: unknown): void {
    const importName = position?.import ?? '';
    const line = position?.line ?? 1;
    const assertionError = error instanceof AssertionError ? error : undefined;
    const normalizedError = error instanceof Error ? error : undefined;

    this.add({
      import: importName,
      line,
      operator: assertionError?.operator ?? operator,
      text: AssertUtil.readSourceLine(importName, line) ?? operator,
      ...(assertionError
        ? { actual: assertionError.actual, expected: assertionError.expected, message: assertionError.message }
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
        classId: test.classId,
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
