import fs from 'node:fs';

import { RuntimeIndex, Util } from '@travetto/runtime';

import type { SuiteConfig } from '../model/suite.ts';
import type { Assertion, TestConfig } from '../model/test.ts';

/**
 * Assertion utilities
 */
export class AssertUtil {
  static #sourceLineCache = new Map<string, string[]>();

  /**
   * Check whether a string, array, or Set/Map-like container holds `needle`
   */
  static hasValue(haystack: string | readonly unknown[] | { has(value: unknown): boolean }, needle: unknown): boolean {
    if (typeof haystack === 'string') {
      return typeof needle === 'string' && haystack.includes(needle);
    }
    if (Array.isArray(haystack)) {
      return haystack.includes(needle);
    }
    if (haystack && typeof haystack === 'object' && 'has' in haystack && typeof haystack.has === 'function') {
      return haystack.has(needle);
    }
    return false;
  }

  /**
   * Determine the size/length of a string, array, Set, Map, or array-like object (optionally falling back to key count)
   */
  static getSize(value: unknown, allowObjectKeys = false): number | undefined {
    if (typeof value === 'string' || Array.isArray(value)) {
      return value.length;
    }
    if (value && typeof value === 'object') {
      if ('size' in value && typeof value.size === 'number') {
        return value.size;
      }
      if ('length' in value && typeof value.length === 'number') {
        return value.length;
      }
      if (allowObjectKeys) {
        return Object.keys(value).length;
      }
    }
    return undefined;
  }

  /**
   * Read and cache a single 1-based source line for an indexed import
   */
  static readSourceLine(importName: string, line: number): string | undefined {
    const sourceFile = importName ? RuntimeIndex.getFromImport(importName)?.sourceFilePath : undefined;
    if (!sourceFile || line < 1) {
      return;
    }
    let lines = this.#sourceLineCache.get(sourceFile);
    if (!lines) {
      try {
        lines = fs.readFileSync(sourceFile, 'utf8').split('\n');
        this.#sourceLineCache.set(sourceFile, lines);
      } catch {
        return;
      }
    }
    return lines[line - 1]?.trim();
  }

  /**
   * Determine file location for a given error and the stack trace
   */
  static getPositionOfError(error: Error): { import: string; line: number } | undefined {
    const frames = Util.stackTraceToParts(error.stack ?? new Error().stack!).map(frame => {
      const entry = RuntimeIndex.getEntry(frame.filename);
      return { ...frame, import: entry?.import ?? undefined!, line: entry?.type === 'ts' ? frame.line : 1 };
    });

    return frames.find(frame => frame.import);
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
