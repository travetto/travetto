import { AssertionError } from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import module from 'node:module';

import type { Assertion, TestConfig } from '../model/test.ts';
import { AssertUtil } from './util.ts';

export interface CapturedAssertion extends Partial<Assertion> {
  import: string;
  line: number;
  text: string;
  operator: string;
}

const ASSERT_SPECIFIERS = new Set(['node:assert', 'node:assert/strict', 'assert', 'assert/strict']);

/**
 * Assertion capturer
 */
class $AssertCapture {
  #emitter = new EventEmitter();
  #capturedErrors = new WeakSet<Error>();
  #hookRegistered = false;

  /**
   * Register an ESM resolve hook that redirects `node:assert` / `node:assert/strict` imports in test files to the assert proxy
   */
  registerHook(): void {
    if (this.#hookRegistered) {
      return;
    }
    this.#hookRegistered = true;
    const proxyUrl = new URL('./proxy.js', import.meta.url).href;
    module.registerHooks({
      resolve: (specifier, context, nextResolve) => {
        const parentUrl = context.parentURL ?? '';
        const isTestFile =
          parentUrl.includes('/test/') &&
          !parentUrl.includes('/src/') &&
          (!parentUrl.includes('/support/') || parentUrl.includes('/support/test/'));
        if (ASSERT_SPECIFIERS.has(specifier) && isTestFile) {
          return { url: proxyUrl, shortCircuit: true };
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
