import nodeAssert, { AssertionError } from 'node:assert/strict';
import {
  isBigInt64Array,
  isBigUint64Array,
  isFloat16Array,
  isFloat32Array,
  isFloat64Array,
  isUint16Array,
  isUint32Array,
  isUint8Array,
  isUint8ClampedArray
} from 'node:util/types';

import type { Class } from '@travetto/runtime';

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

const INSTANCE_CHECKS = new Map<Function, Function>([
  [Buffer, Buffer.isBuffer],
  [Array, Array.isArray],
  [Float16Array, isFloat16Array],
  [Float32Array, isFloat32Array],
  [Float64Array, isFloat64Array],
  [Uint8Array, isUint8Array],
  [Uint16Array, isUint16Array],
  [Uint32Array, isUint32Array],
  [Uint8ClampedArray, isUint8ClampedArray],
  [BigUint64Array, isBigUint64Array],
  [BigInt64Array, isBigInt64Array]
]);

/**
 * Assertion class combining selected `node:assert/strict` methods with Travetto helpers and TAP assert capture.
 */
export class Assert {
  static AssertionError = AssertionError;

  static ok: typeof nodeAssert.ok = AssertCapture.wrap('ok', nodeAssert.ok, nodeAssert);
  static strictEqual: typeof nodeAssert.strictEqual = AssertCapture.wrap('strictEqual', nodeAssert.strictEqual, nodeAssert);
  static notStrictEqual: typeof nodeAssert.notStrictEqual = AssertCapture.wrap('notStrictEqual', nodeAssert.notStrictEqual, nodeAssert);
  static deepStrictEqual: typeof nodeAssert.deepStrictEqual = AssertCapture.wrap('deepStrictEqual', nodeAssert.deepStrictEqual, nodeAssert);
  static throws: typeof nodeAssert.throws = AssertCapture.wrap('throws', nodeAssert.throws, nodeAssert);
  static doesNotThrow: typeof nodeAssert.doesNotThrow = AssertCapture.wrap('doesNotThrow', nodeAssert.doesNotThrow, nodeAssert);
  static rejects: typeof nodeAssert.rejects = AssertCapture.wrap('rejects', nodeAssert.rejects, nodeAssert);
  static doesNotReject: typeof nodeAssert.doesNotReject = AssertCapture.wrap('doesNotReject', nodeAssert.doesNotReject, nodeAssert);
  static match: typeof nodeAssert.match = AssertCapture.wrap('match', nodeAssert.match, nodeAssert);
  static doesNotMatch: typeof nodeAssert.doesNotMatch = AssertCapture.wrap('doesNotMatch', nodeAssert.doesNotMatch, nodeAssert);
  static fail: typeof nodeAssert.fail = AssertCapture.wrap('fail', nodeAssert.fail, nodeAssert);

  /**
   * Assert that `value` is neither `null` nor `undefined`
   */
  static exists<T>(value: T, message?: string): asserts value is NonNullable<T> {
    AssertCapture.check(
      value !== null && value !== undefined,
      'exists',
      this.exists,
      () =>
        new AssertionError({
          message: message ?? `Expected value to exist, received ${String(value)}`,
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
    AssertCapture.check(
      !value,
      'notOk',
      this.notOk,
      () =>
        new AssertionError({
          message: message ?? `Expected falsy value, received ${String(value)}`,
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
    AssertCapture.check(
      !!value && (typeof value === 'object' || typeof value === 'function') && property in value,
      'hasProperty',
      this.hasProperty,
      () =>
        new AssertionError({
          message: message ?? `Expected object to have property ${String(property)}`,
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
    AssertCapture.check(
      !value || (typeof value !== 'object' && typeof value !== 'function') || !(property in value),
      'doesNotHaveProperty',
      this.doesNotHaveProperty,
      () =>
        new AssertionError({
          message: message ?? `Expected object not to have property ${String(property)}`,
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
  static instanceOf<T>(value: unknown, expectedConstructor: Class<T>, message?: string): asserts value is T {
    const checkFunction = INSTANCE_CHECKS.get(expectedConstructor) ?? ((input: unknown) => input instanceof expectedConstructor);

    AssertCapture.check(
      checkFunction(value),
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
    AssertCapture.check(
      AssertUtil.hasValue(haystack, needle),
      'includes',
      this.includes,
      () =>
        new AssertionError({
          message: message ?? `Expected value to include ${String(needle)}`,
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
    AssertCapture.check(
      !AssertUtil.hasValue(haystack, needle),
      'doesNotInclude',
      this.doesNotInclude,
      () =>
        new AssertionError({
          message: message ?? `Expected value not to include ${String(needle)}`,
          actual: haystack,
          expected: needle,
          operator: 'doesNotInclude',
          stackStartFn: this.doesNotInclude
        })
    );
  }

  /**
   * Assert that `actual` starts with `prefix`
   */
  static startsWith(actual: string, prefix: string, message?: string): void {
    AssertCapture.check(
      actual.startsWith(prefix),
      'startsWith',
      this.startsWith,
      () =>
        new AssertionError({
          message: message ?? `Expected "${actual}" to start with "${prefix}"`,
          actual,
          expected: prefix,
          operator: 'startsWith',
          stackStartFn: this.startsWith
        })
    );
  }

  /**
   * Assert that `actual` does not start with `prefix`
   */
  static doesNotStartWith(actual: string, prefix: string, message?: string): void {
    AssertCapture.check(
      !actual.startsWith(prefix),
      'doesNotStartWith',
      this.doesNotStartWith,
      () =>
        new AssertionError({
          message: message ?? `Expected "${actual}" not to start with "${prefix}"`,
          actual,
          expected: prefix,
          operator: 'doesNotStartWith',
          stackStartFn: this.doesNotStartWith
        })
    );
  }

  /**
   * Assert that `actual` ends with `suffix`
   */
  static endsWith(actual: string, suffix: string, message?: string): void {
    AssertCapture.check(
      actual.endsWith(suffix),
      'endsWith',
      this.endsWith,
      () =>
        new AssertionError({
          message: message ?? `Expected "${actual}" to end with "${suffix}"`,
          actual,
          expected: suffix,
          operator: 'endsWith',
          stackStartFn: this.endsWith
        })
    );
  }

  /**
   * Assert that `actual` does not end with `suffix`
   */
  static doesNotEndWith(actual: string, suffix: string, message?: string): void {
    AssertCapture.check(
      !actual.endsWith(suffix),
      'doesNotEndWith',
      this.doesNotEndWith,
      () =>
        new AssertionError({
          message: message ?? `Expected "${actual}" not to end with "${suffix}"`,
          actual,
          expected: suffix,
          operator: 'doesNotEndWith',
          stackStartFn: this.doesNotEndWith
        })
    );
  }

  /**
   * Assert that at least one item in `items` satisfies `predicate`
   */
  static anySatisfy<T>(items: Iterable<T>, predicate: (value: T, index: number) => unknown, message?: string): void {
    AssertCapture.check(
      Iterator.from(items).some(predicate),
      'anySatisfy',
      this.anySatisfy,
      () =>
        new AssertionError({
          message: message ?? 'Expected at least one item to satisfy predicate',
          actual: items,
          expected: predicate.toString(),
          operator: 'anySatisfy',
          stackStartFn: this.anySatisfy
        })
    );
  }

  /**
   * Assert that no item in `items` satisfies `predicate`
   */
  static doesNotSatisfyAny<T>(items: Iterable<T>, predicate: (value: T, index: number) => unknown, message?: string): void {
    AssertCapture.check(
      !Iterator.from(items).some(predicate),
      'doesNotSatisfyAny',
      this.doesNotSatisfyAny,
      () =>
        new AssertionError({
          message: message ?? 'Expected no item to satisfy predicate',
          actual: items,
          expected: predicate.toString(),
          operator: 'doesNotSatisfyAny',
          stackStartFn: this.doesNotSatisfyAny
        })
    );
  }

  /**
   * Assert that every item in `items` satisfies `predicate`
   */
  static allSatisfy<T>(items: Iterable<T>, predicate: (value: T, index: number) => unknown, message?: string): void {
    AssertCapture.check(
      Iterator.from(items).every(predicate),
      'allSatisfy',
      this.allSatisfy,
      () =>
        new AssertionError({
          message: message ?? 'Expected every item to satisfy predicate',
          actual: items,
          expected: predicate.toString(),
          operator: 'allSatisfy',
          stackStartFn: this.allSatisfy
        })
    );
  }

  /**
   * Assert that not every item in `items` satisfies `predicate`
   */
  static doesNotSatisfyAll<T>(items: Iterable<T>, predicate: (value: T, index: number) => unknown, message?: string): void {
    AssertCapture.check(
      !Iterator.from(items).every(predicate),
      'doesNotSatisfyAll',
      this.doesNotSatisfyAll,
      () =>
        new AssertionError({
          message: message ?? 'Expected not every item to satisfy predicate',
          actual: items,
          expected: predicate.toString(),
          operator: 'doesNotSatisfyAll',
          stackStartFn: this.doesNotSatisfyAll
        })
    );
  }

  /**
   * Assert that `actual` is strictly greater than `expected`
   */
  static greaterThan(actual: number | bigint, expected: number | bigint, message?: string): void {
    AssertCapture.check(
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
    AssertCapture.check(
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
    AssertCapture.check(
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
    AssertCapture.check(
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
    AssertCapture.check(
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
    const size = AssertUtil.getSize(value, true);
    AssertCapture.check(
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
    const size = AssertUtil.getSize(value, true);
    AssertCapture.check(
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
    const size = AssertUtil.getSize(value);
    AssertCapture.check(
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
    AssertCapture.check(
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

export const assert: typeof Assert = Assert;
export { AssertionError };
