import nodeAssert, { AssertionError } from 'node:assert/strict';
import { isPromise } from 'node:util/types';

import { castTo } from '@travetto/runtime';

import { AssertCapture } from './capture.ts';
import { CustomAssertions } from './extensions.ts';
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

export interface TravettoAssertExtensions {
  /**
   * Assert that `value` is neither `null` nor `undefined`
   */
  exists<T>(value: T, message?: string): asserts value is NonNullable<T>;

  /**
   * Assert that `value` is falsy
   */
  notOk(value: unknown, message?: string): asserts value is false | 0 | '' | null | undefined;

  /**
   * Assert that `value` has `property` (using the `in` operator)
   */
  hasProperty<K extends PropertyKey>(value: unknown, property: K, message?: string): asserts value is Record<K, unknown>;

  /**
   * Assert that `value` does not have `property` (using the `in` operator)
   */
  doesNotHaveProperty(value: unknown, property: PropertyKey, message?: string): void;

  /**
   * Assert that `value` is an instance of `expectedConstructor`
   */
  instanceOf<T>(value: unknown, expectedConstructor: abstract new (...args: never) => T, message?: string): asserts value is T;

  /**
   * Assert that a string, array, or Set/Map-like value contains `needle`
   */
  includes(haystack: string, needle: string, message?: string): void;
  includes<T>(haystack: readonly T[], needle: T, message?: string): void;
  includes<T>(haystack: { has(value: T): boolean }, needle: T, message?: string): void;

  /**
   * Assert that a string, array, or Set/Map-like value does not contain `needle`
   */
  doesNotInclude(haystack: string, needle: string, message?: string): void;
  doesNotInclude<T>(haystack: readonly T[], needle: T, message?: string): void;
  doesNotInclude<T>(haystack: { has(value: T): boolean }, needle: T, message?: string): void;

  /**
   * Assert that `actual` is strictly greater than `expected`
   */
  greaterThan(actual: number | bigint, expected: number | bigint, message?: string): void;

  /**
   * Assert that `actual` is strictly less than `expected`
   */
  lessThan(actual: number | bigint, expected: number | bigint, message?: string): void;

  /**
   * Assert that `actual` is greater than or equal to `expected`
   */
  greaterThanOrEqual(actual: number | bigint, expected: number | bigint, message?: string): void;

  /**
   * Assert that `actual` is less than or equal to `expected`
   */
  lessThanOrEqual(actual: number | bigint, expected: number | bigint, message?: string): void;

  /**
   * Assert that a string, array, Set, Map, or object is empty
   */
  isEmpty(value: unknown, message?: string): void;

  /**
   * Assert that a string, array, Set, Map, or object is not empty
   */
  isNotEmpty(value: unknown, message?: string): void;

  /**
   * Assert that a string, array, Set, Map, or array-like object has the expected length/size
   */
  hasSize(value: string | { length: number } | { size: number }, expectedSize: number, message?: string): void;

  /**
   * Assert that `actual` is within `[minimum, maximum]` inclusive
   */
  inRange(actual: number | bigint, minimum: number | bigint, maximum: number | bigint, message?: string): void;

  /**
   * Assert that `typeof value` matches `expectedType`
   */
  typeOf<K extends keyof TypeOfMap>(value: unknown, expectedType: K, message?: string): asserts value is TypeOfMap[K];
}

export type TravettoAssert = {
  [K in keyof typeof nodeAssert]: (typeof nodeAssert)[K];
} & TravettoAssertExtensions;

function invokeWrapped(target: Function, thisArg: unknown, args: unknown[], operator: string, boundary: Function): unknown {
  if (!AssertCapture.hasListeners()) {
    return Reflect.apply(target, thisArg, args);
  }

  const holder = new Error();
  Error.captureStackTrace(holder, boundary);
  const position = AssertUtil.getPositionOfError(holder);

  try {
    const result = Reflect.apply(target, thisArg, args);
    if (isPromise(result)) {
      return result.then(
        value => {
          AssertCapture.record(operator, position);
          return value;
        },
        error => {
          AssertCapture.record(operator, position, error);
          throw error;
        }
      );
    }
    AssertCapture.record(operator, position);
    return result;
  } catch (error) {
    AssertCapture.record(operator, position, error);
    throw error;
  }
}

function wrapMethod(operator: string, fn: Function): Function {
  const wrapped = (...args: unknown[]): unknown => invokeWrapped(fn, nodeAssert, args, operator, wrapped);
  return wrapped;
}

const assertRecord: Record<string, unknown> = { AssertionError };

for (const key of Object.getOwnPropertyNames(nodeAssert)) {
  if (key === 'AssertionError' || key === 'length' || key === 'name' || key === 'prototype') {
    continue;
  }
  const value = Reflect.get(nodeAssert, key);
  if (typeof value === 'function') {
    assertRecord[key] = wrapMethod(key, value);
  } else {
    assertRecord[key] = value;
  }
}

for (const [name, helper] of CustomAssertions) {
  assertRecord[name] = wrapMethod(name, helper);
}

/**
 * Assertion library wrapping `node:assert/strict` with Travetto helpers and TAP assert capture.
 */
export const assert: TravettoAssert = castTo(assertRecord);
export { AssertionError };
