import { RuntimeIndex, Util } from '@travetto/runtime';

import type { SuiteConfig } from '../model/suite.ts';
import type { Assertion, TestConfig } from '../model/test.ts';

/**
 * Assertion utilities
 */
export class AssertUtil {
  /**
   * Determine file location for a given error and the stack trace
   */
  static getPositionOfError(error: Error, skipImports?: Set<string>): { import: string; line: number } | undefined {
    const frames = Util.stackTraceToParts(error.stack ?? new Error().stack!).map(frame => {
      const entry = RuntimeIndex.getEntry(frame.filename);
      return { ...frame, import: entry?.import ?? undefined!, line: entry?.type === 'ts' ? frame.line : 1 };
    });

    return frames.find(frame => frame.import && !skipImports?.has(frame.import));
  }

  /**
   * Generate a suite error given a suite config, and an error
   */
  static generateAssertion(config: { suite: SuiteConfig; test: TestConfig; error: Error; importLocation?: string }): Assertion {
    const { suite, test, error: errorValue, importLocation } = config;
    const error = errorValue.cause && errorValue.cause instanceof Error ? errorValue.cause : errorValue;
    const testImport = importLocation ?? test.import;
    const position = this.getPositionOfError(error);
    const line = position?.line ?? (testImport === suite.import ? suite.lineStart : 1);
    return {
      import: position?.import ?? testImport,
      methodName: test.methodName,
      classId: suite.classId,
      operator: 'throw',
      error,
      line,
      message: error.message.split(/\n/)[0],
      text: test.methodName
    };
  }
}
