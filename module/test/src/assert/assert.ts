import nodeAssert, { AssertionError } from 'node:assert/strict';
import { isPromise } from 'node:util/types';

import { AssertCapture } from './capture.ts';
import { AssertUtil } from './util.ts';

type TypeOfMap = {
  string: string;
  number: number;
  bigint: bigint;
  boolean: boolean;
  symbol: symbol;
  undefined: undefined;
  object: object | null;
  function: Function;
};

function hasValue(haystack: string | readonly unknown[] | { has(value: unknown): boolean }, needle: unknown): boolean {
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

function getSize(value: unknown, allowObjectKeys = false): number | undefined {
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

function capturePosition(boundary: Function): ReturnType<typeof AssertUtil.getPositionOfError> | undefined {
  if (!AssertCapture.hasListeners()) {
    return undefined;
  }
  const holder = new Error();
  Error.captureStackTrace(holder, boundary);
  return AssertUtil.getPositionOfError(holder);
}

function check(condition: boolean, operator: string, stackStartFn: Function, createError: () => AssertionError): void {
  const position = capturePosition(stackStartFn);
  if (!condition) {
    const error = createError();
    if (position) {
      AssertCapture.record(operator, position, error);
    }
    throw error;
  }
  if (position) {
    AssertCapture.record(operator, position);
  }
}

function wrap<T extends Function>(operator: string, fn: T): T {
  const wrapped = (...args: unknown[]): unknown => {
    const position = capturePosition(wrapped);
    try {
      const result = fn.apply(nodeAssert, args);
      if (isPromise(result)) {
        return result.then(
          value => {
            if (position) {
              AssertCapture.record(operator, position);
            }
            return value;
          },
          error => {
            if (position) {
              AssertCapture.record(operator, position, error);
            }
            throw error;
          }
        );
      }
      if (position) {
        AssertCapture.record(operator, position);
      }
      return result;
    } catch (error) {
      if (position) {
        AssertCapture.record(operator, position, error);
      }
      throw error;
    }
  };
  return wrapped as unknown as T;
}

/**
 * Assertion class combining selected `node:assert/strict` methods with Travetto helpers and TAP assert capture.
 */
export class Assert {
  static AssertionError = AssertionError;

  static ok: typeof nodeAssert.ok = wrap('ok', nodeAssert.ok);
  static strictEqual: typeof nodeAssert.strictEqual = wrap('strictEqual', nodeAssert.strictEqual);
  static notStrictEqual: typeof nodeAssert.notStrictEqual = wrap('notStrictEqual', nodeAssert.notStrictEqual);
  static deepStrictEqual: typeof nodeAssert.deepStrictEqual = wrap('deepStrictEqual', nodeAssert.deepStrictEqual);
  static throws: typeof nodeAssert.throws = wrap('throws', nodeAssert.throws);
  static doesNotThrow: typeof nodeAssert.doesNotThrow = wrap('doesNotThrow', nodeAssert.doesNotThrow);
  static rejects: typeof nodeAssert.rejects = wrap('rejects', nodeAssert.rejects);
  static doesNotReject: typeof nodeAssert.doesNotReject = wrap('doesNotReject', nodeAssert.doesNotReject);
  static match: typeof nodeAssert.match = wrap('match', nodeAssert.match);
  static doesNotMatch: typeof nodeAssert.doesNotMatch = wrap('doesNotMatch', nodeAssert.doesNotMatch);
  static fail: typeof nodeAssert.fail = wrap('fail', nodeAssert.fail);

  /**
   * Assert that `value` is neither `null` nor `undefined`
   */
  static exists<T>(value: T, message?: string): asserts value is NonNullable<T> {
    check(
      value !== null && value !== undefined,
      'exists',
      this.exists,
      () =>
        new AssertionError({
          message: message ?? `Expected value to exist, received ${`${value}`}`,
          actual: value,
          expected: 'non-nullish value',
          operator: 'exists',
          stackStartFn: this.exists
        })
    );
  }

  /**
   * Assert that `value` is falsy
   */
  static notOk(value: unknown, message?: string): asserts value is false | 0 | '' | null | undefined {
    check(
      !value,
      'notOk',
      this.notOk,
      () =>
        new AssertionError({
          message: message ?? `Expected falsy value, received ${`${value}`}`,
          actual: value,
          expected: false,
          operator: 'notOk',
          stackStartFn: this.notOk
        })
    );
  }

  /**
   * Assert that `value` has `property` (using the `in` operator)
   */
  static hasProperty<K extends PropertyKey>(value: unknown, property: K, message?: string): asserts value is Record<K, unknown> {
    check(
      !!value && (typeof value === 'object' || typeof value === 'function') && property in value,
      'hasProperty',
      this.hasProperty,
      () =>
        new AssertionError({
          message: message ?? `Expected object to have property ${`${property}`}`,
          actual: value,
          expected: property,
          operator: 'hasProperty',
          stackStartFn: this.hasProperty
        })
    );
  }

  /**
   * Assert that `value` does not have `property` (using the `in` operator)
   */
  static doesNotHaveProperty(value: unknown, property: PropertyKey, message?: string): void {
    check(
      !value || (typeof value !== 'object' && typeof value !== 'function') || !(property in value),
      'doesNotHaveProperty',
      this.doesNotHaveProperty,
      () =>
        new AssertionError({
          message: message ?? `Expected object not to have property ${`${property}`}`,
          actual: value,
          expected: property,
          operator: 'doesNotHaveProperty',
          stackStartFn: this.doesNotHaveProperty
        })
    );
  }

  /**
   * Assert that `value` is an instance of `expectedConstructor`
   */
  static instanceOf<T>(value: unknown, expectedConstructor: abstract new (...args: never[]) => T, message?: string): asserts value is T {
    check(
      value instanceof expectedConstructor,
      'instanceOf',
      this.instanceOf,
      () =>
        new AssertionError({
          message: message ?? `Expected value to be an instance of ${expectedConstructor.name}`,
          actual: value,
          expected: expectedConstructor.name,
          operator: 'instanceOf',
          stackStartFn: this.instanceOf
        })
    );
  }

  /**
   * Assert that a string, array, or Set/Map-like value contains `needle`
   */
  static includes(haystack: string, needle: string, message?: string): void;
  static includes<T>(haystack: readonly T[], needle: T, message?: string): void;
  static includes<T>(haystack: { has(value: T): boolean }, needle: T, message?: string): void;
  static includes(haystack: string | readonly unknown[] | { has(value: unknown): boolean }, needle: unknown, message?: string): void {
    check(
      hasValue(haystack, needle),
      'includes',
      this.includes,
      () =>
        new AssertionError({
          message: message ?? `Expected value to include ${`${needle}`}`,
          actual: haystack,
          expected: needle,
          operator: 'includes',
          stackStartFn: this.includes
        })
    );
  }

  /**
   * Assert that a string, array, or Set/Map-like value does not contain `needle`
   */
  static doesNotInclude(haystack: string, needle: string, message?: string): void;
  static doesNotInclude<T>(haystack: readonly T[], needle: T, message?: string): void;
  static doesNotInclude<T>(haystack: { has(value: T): boolean }, needle: T, message?: string): void;
  static doesNotInclude(haystack: string | readonly unknown[] | { has(value: unknown): boolean }, needle: unknown, message?: string): void {
    check(
      !hasValue(haystack, needle),
      'doesNotInclude',
      this.doesNotInclude,
      () =>
        new AssertionError({
          message: message ?? `Expected value not to include ${`${needle}`}`,
          actual: haystack,
          expected: needle,
          operator: 'doesNotInclude',
          stackStartFn: this.doesNotInclude
        })
    );
  }

  /**
   * Assert that `actual` is strictly greater than `expected`
   */
  static greaterThan(actual: number | bigint, expected: number | bigint, message?: string): void {
    check(
      actual > expected,
      'greaterThan',
      this.greaterThan,
      () =>
        new AssertionError({
          message: message ?? `Expected ${actual} to be greater than ${expected}`,
          actual,
          expected,
          operator: 'greaterThan',
          stackStartFn: this.greaterThan
        })
    );
  }

  /**
   * Assert that `actual` is strictly less than `expected`
   */
  static lessThan(actual: number | bigint, expected: number | bigint, message?: string): void {
    check(
      actual < expected,
      'lessThan',
      this.lessThan,
      () =>
        new AssertionError({
          message: message ?? `Expected ${actual} to be less than ${expected}`,
          actual,
          expected,
          operator: 'lessThan',
          stackStartFn: this.lessThan
        })
    );
  }

  /**
   * Assert that `actual` is greater than or equal to `expected`
   */
  static greaterThanOrEqual(actual: number | bigint, expected: number | bigint, message?: string): void {
    check(
      actual >= expected,
      'greaterThanOrEqual',
      this.greaterThanOrEqual,
      () =>
        new AssertionError({
          message: message ?? `Expected ${actual} to be greater than or equal to ${expected}`,
          actual,
          expected,
          operator: 'greaterThanOrEqual',
          stackStartFn: this.greaterThanOrEqual
        })
    );
  }

  /**
   * Assert that `actual` is less than or equal to `expected`
   */
  static lessThanOrEqual(actual: number | bigint, expected: number | bigint, message?: string): void {
    check(
      actual <= expected,
      'lessThanOrEqual',
      this.lessThanOrEqual,
      () =>
        new AssertionError({
          message: message ?? `Expected ${actual} to be less than or equal to ${expected}`,
          actual,
          expected,
          operator: 'lessThanOrEqual',
          stackStartFn: this.lessThanOrEqual
        })
    );
  }

  /**
   * Assert that `actual` is within `[minimum, maximum]` inclusive
   */
  static inRange(actual: number | bigint, minimum: number | bigint, maximum: number | bigint, message?: string): void {
    check(
      actual >= minimum && actual <= maximum,
      'inRange',
      this.inRange,
      () =>
        new AssertionError({
          message: message ?? `Expected ${actual} to be between ${minimum} and ${maximum} inclusive`,
          actual,
          expected: [minimum, maximum],
          operator: 'inRange',
          stackStartFn: this.inRange
        })
    );
  }

  /**
   * Assert that a string, array, Set, Map, or object is empty
   */
  static isEmpty(value: unknown, message?: string): void {
    const size = getSize(value, true);
    check(
      size === 0,
      'isEmpty',
      this.isEmpty,
      () =>
        new AssertionError({
          message: message ?? `Expected value to be empty, received size ${size}`,
          actual: size,
          expected: 0,
          operator: 'isEmpty',
          stackStartFn: this.isEmpty
        })
    );
  }

  /**
   * Assert that a string, array, Set, Map, or object is not empty
   */
  static isNotEmpty(value: unknown, message?: string): void {
    const size = getSize(value, true);
    check(
      size !== undefined && size > 0,
      'isNotEmpty',
      this.isNotEmpty,
      () =>
        new AssertionError({
          message: message ?? 'Expected value not to be empty',
          actual: size,
          expected: '> 0',
          operator: 'isNotEmpty',
          stackStartFn: this.isNotEmpty
        })
    );
  }

  /**
   * Assert that a string, array, Set, Map, or array-like object has the expected length/size
   */
  static hasSize(value: string | { length: number } | { size: number }, expectedSize: number, message?: string): void {
    const size = getSize(value);
    check(
      size === expectedSize,
      'hasSize',
      this.hasSize,
      () =>
        new AssertionError({
          message: message ?? `Expected size ${expectedSize}, received ${size}`,
          actual: size,
          expected: expectedSize,
          operator: 'hasSize',
          stackStartFn: this.hasSize
        })
    );
  }

  /**
   * Assert that `typeof value` matches `expectedType`
   */
  static typeOf<K extends keyof TypeOfMap>(value: unknown, expectedType: K, message?: string): asserts value is TypeOfMap[K] {
    const actualType = typeof value;
    check(
      actualType === expectedType,
      'typeOf',
      this.typeOf,
      () =>
        new AssertionError({
          message: message ?? `Expected typeof value to be ${expectedType}, received ${actualType}`,
          actual: actualType,
          expected: expectedType,
          operator: 'typeOf',
          stackStartFn: this.typeOf
        })
    );
  }
}

export const assert = Assert;
export { AssertionError };
