import assert from 'node:assert';

import { type Class, RuntimeError } from '@travetto/runtime';

import { TestExecutionError } from '../model/error.ts';
import type { TestConfig, TestStatus, ThrowableError } from '../model/test.ts';
import { AssertCapture } from './capture.ts';
import { AssertUtil } from './util.ts';

const isClass = (input: unknown): input is Class =>
  input === Error || input === RuntimeError || Object.getPrototypeOf(input) !== Object.getPrototypeOf(Function);

/**
 * Assertion error validation and failure reporting
 */
export class AssertCheck {
  /**
   * Check a given error against a `@ShouldThrow` expectation
   * @param shouldThrow Should the test throw anything
   * @param error The provided error
   */
  static checkError(shouldThrow: ThrowableError | undefined, error: Error | string | undefined): Error | undefined {
    if (!shouldThrow) {
      // If we shouldn't be throwing anything, we are good
      return;
    } else if (!error) {
      return new assert.AssertionError({ message: 'Expected to throw an error, but got nothing' });
    } else if (typeof shouldThrow === 'string') {
      if (!(error instanceof Error ? error.message : error).includes(shouldThrow)) {
        const actual = error instanceof Error ? `'${error.message}'` : `'${error}'`;
        return new assert.AssertionError({
          message: `Expected error containing text '${shouldThrow}', but got ${actual}`,
          actual,
          expected: shouldThrow
        });
      }
    } else if (shouldThrow instanceof RegExp) {
      if (!shouldThrow.test(typeof error === 'string' ? error : error.message)) {
        const actual = error instanceof Error ? `'${error.message}'` : `'${error}'`;
        return new assert.AssertionError({
          message: `Expected error with message matching '${shouldThrow.source}', but got ${actual}`,
          actual,
          expected: shouldThrow.source
        });
      }
    } else if (isClass(shouldThrow)) {
      if (!(error instanceof shouldThrow)) {
        return new assert.AssertionError({
          message: `Expected to throw ${shouldThrow.name}, but got ${error}`,
          actual: error ?? 'nothing',
          expected: shouldThrow.name
        });
      }
    } else if (typeof shouldThrow === 'function') {
      const target = shouldThrow.name ? `("${shouldThrow.name}")` : '';
      try {
        const result = shouldThrow(error);
        if (result === false) {
          return new assert.AssertionError({ message: `Checking function ${target} indicated an invalid error`, actual: error });
        } else if (typeof result === 'string') {
          return new assert.AssertionError({ message: result, actual: error });
        }
      } catch (checkError) {
        if (checkError instanceof assert.AssertionError) {
          return checkError;
        } else {
          return new assert.AssertionError({ message: `Checking function ${target} threw an error`, actual: checkError });
        }
      }
    }
  }

  /**
   * Record any unhandled or failed assertion error
   */
  static checkUnhandled(test: TestConfig, error: Error | assert.AssertionError): void {
    if (AssertCapture.isCaptured(error)) {
      return;
    }

    const position = AssertUtil.getPositionOfError(error);
    const assertionError = error instanceof assert.AssertionError ? error : undefined;

    AssertCapture.add({
      import: position?.import ?? test.declarationImport ?? test.import,
      line: position?.line ?? test.lineStart,
      operator: assertionError?.operator ?? 'throws',
      error,
      unexpected: true,
      message: error.message,
      text: assertionError?.operator || '(uncaught)',
      ...(assertionError ? { actual: assertionError.actual, expected: assertionError.expected } : {})
    });
  }

  /**
   * Validate the test result based on the error and test configuration
   */
  static validateTestResultError(test: TestConfig, error: Error | undefined): [TestStatus, Error | undefined] {
    if (error instanceof assert.AssertionError) {
      this.checkUnhandled(test, error);
      return ['failed', error];
    } else if (error instanceof TestExecutionError) {
      this.checkUnhandled(test, error);
      return ['errored', error];
    } else if (error === undefined || test.shouldThrow) {
      error = this.checkError(test.shouldThrow, error); // Rewrite error
      if (error) {
        this.checkUnhandled(test, error);
      }
      return [error ? 'failed' : 'passed', error];
    } else {
      this.checkUnhandled(test, error);
      return ['errored', error];
    }
  }
}
