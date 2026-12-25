import nodeAssert, { AssertionError } from 'node:assert/strict';
import { isPromise } from 'node:util/types';

import { castTo } from '@travetto/runtime';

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

type NodeAssertMethods = {
  [K in keyof typeof nodeAssert]: (typeof nodeAssert)[K];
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

function wrapMethod(operator: string, fn: Function, thisArg: unknown): Function {
  const wrapped = (...args: unknown[]): unknown => invokeWrapped(fn, thisArg, args, operator, wrapped);
  return wrapped;
}

/**
 * Assertion class wrapping `node:assert/strict` with Travetto helpers and TAP assert capture.
 */
export class Assert {
  static AssertionError = AssertionError;

  static {
    const target: Record<string, unknown> = castTo(this);
    const skip = new Set(['AssertionError', 'length', 'name', 'prototype']);

    for (const key of Object.getOwnPropertyNames(this)) {
      if (skip.has(key)) {
        continue;
      }
      const value = target[key];
      if (typeof value === 'function') {
        target[key] = wrapMethod(key, value, this);
      }
    }

    for (const key of Object.getOwnPropertyNames(nodeAssert)) {
      if (skip.has(key)) {
        continue;
      }
      const value = Reflect.get(nodeAssert, key);
      target[key] = typeof value === 'function' ? wrapMethod(key, value, nodeAssert) : value;
    }
  }

  /**
   * Assert that `value` is neither `null` nor `undefined`
   */
  static exists<T>(value: T, message?: string): asserts value is NonNullable<T> {
    if (value === null || value === undefined) {
      throw new AssertionError({
        message: message ?? `Expected value to exist, received ${`${value}`}`,
        actual: value,
        expected: 'non-nullish value',
        operator: 'exists',
        stackStartFn: this.exists
      });
    }
  }

  /**
   * Assert that `value` is falsy
   */
  static notOk(value: unknown, message?: string): asserts value is false | 0 | '' | null | undefined {
    if (value) {
      throw new AssertionError({
        message: message ?? `Expected falsy value, received ${`${value}`}`,
        actual: value,
        expected: false,
        operator: 'notOk',
        stackStartFn: this.notOk
      });
    }
  }

  /**
   * Assert that `value` has `property` (using the `in` operator)
   */
  static hasProperty<K extends PropertyKey>(value: unknown, property: K, message?: string): asserts value is Record<K, unknown> {
    if (!value || (typeof value !== 'object' && typeof value !== 'function') || !(property in value)) {
      throw new AssertionError({
        message: message ?? `Expected object to have property ${`${property}`}`,
        actual: value,
        expected: property,
        operator: 'hasProperty',
        stackStartFn: this.hasProperty
      });
    }
  }

  /**
   * Assert that `value` does not have `property` (using the `in` operator)
   */
  static doesNotHaveProperty(value: unknown, property: PropertyKey, message?: string): void {
    if (value && (typeof value === 'object' || typeof value === 'function') && property in value) {
      throw new AssertionError({
        message: message ?? `Expected object not to have property ${`${property}`}`,
        actual: value,
        expected: property,
        operator: 'doesNotHaveProperty',
        stackStartFn: this.doesNotHaveProperty
      });
    }
  }

  /**
   * Assert that `value` is an instance of `expectedConstructor`
   */
  static instanceOf<T>(value: unknown, expectedConstructor: abstract new (...args: never[]) => T, message?: string): asserts value is T {
    if (!(value instanceof expectedConstructor)) {
      throw new AssertionError({
        message: message ?? `Expected value to be an instance of ${expectedConstructor.name}`,
        actual: value,
        expected: expectedConstructor.name,
        operator: 'instanceOf',
        stackStartFn: this.instanceOf
      });
    }
  }

  /**
   * Assert that a string, array, or Set/Map-like value contains `needle`
   */
  static includes(haystack: string, needle: string, message?: string): void;
  static includes<T>(haystack: readonly T[], needle: T, message?: string): void;
  static includes<T>(haystack: { has(value: T): boolean }, needle: T, message?: string): void;
  static includes(haystack: string | readonly unknown[] | { has(value: unknown): boolean }, needle: unknown, message?: string): void {
    if (!hasValue(haystack, needle)) {
      throw new AssertionError({
        message: message ?? `Expected value to include ${`${needle}`}`,
        actual: haystack,
        expected: needle,
        operator: 'includes',
        stackStartFn: this.includes
      });
    }
  }

  /**
   * Assert that a string, array, or Set/Map-like value does not contain `needle`
   */
  static doesNotInclude(haystack: string, needle: string, message?: string): void;
  static doesNotInclude<T>(haystack: readonly T[], needle: T, message?: string): void;
  static doesNotInclude<T>(haystack: { has(value: T): boolean }, needle: T, message?: string): void;
  static doesNotInclude(haystack: string | readonly unknown[] | { has(value: unknown): boolean }, needle: unknown, message?: string): void {
    if (hasValue(haystack, needle)) {
      throw new AssertionError({
        message: message ?? `Expected value not to include ${`${needle}`}`,
        actual: haystack,
        expected: needle,
        operator: 'doesNotInclude',
        stackStartFn: this.doesNotInclude
      });
    }
  }

  /**
   * Assert that `actual` is strictly greater than `expected`
   */
  static greaterThan(actual: number | bigint, expected: number | bigint, message?: string): void {
    if (!(actual > expected)) {
      throw new AssertionError({
        message: message ?? `Expected ${actual} to be greater than ${expected}`,
        actual,
        expected,
        operator: 'greaterThan',
        stackStartFn: this.greaterThan
      });
    }
  }

  /**
   * Assert that `actual` is strictly less than `expected`
   */
  static lessThan(actual: number | bigint, expected: number | bigint, message?: string): void {
    if (!(actual < expected)) {
      throw new AssertionError({
        message: message ?? `Expected ${actual} to be less than ${expected}`,
        actual,
        expected,
        operator: 'lessThan',
        stackStartFn: this.lessThan
      });
    }
  }

  /**
   * Assert that `actual` is greater than or equal to `expected`
   */
  static greaterThanOrEqual(actual: number | bigint, expected: number | bigint, message?: string): void {
    if (!(actual >= expected)) {
      throw new AssertionError({
        message: message ?? `Expected ${actual} to be greater than or equal to ${expected}`,
        actual,
        expected,
        operator: 'greaterThanOrEqual',
        stackStartFn: this.greaterThanOrEqual
      });
    }
  }

  /**
   * Assert that `actual` is less than or equal to `expected`
   */
  static lessThanOrEqual(actual: number | bigint, expected: number | bigint, message?: string): void {
    if (!(actual <= expected)) {
      throw new AssertionError({
        message: message ?? `Expected ${actual} to be less than or equal to ${expected}`,
        actual,
        expected,
        operator: 'lessThanOrEqual',
        stackStartFn: this.lessThanOrEqual
      });
    }
  }

  /**
   * Assert that `actual` is within `[minimum, maximum]` inclusive
   */
  static inRange(actual: number | bigint, minimum: number | bigint, maximum: number | bigint, message?: string): void {
    if (!(actual >= minimum && actual <= maximum)) {
      throw new AssertionError({
        message: message ?? `Expected ${actual} to be between ${minimum} and ${maximum} inclusive`,
        actual,
        expected: [minimum, maximum],
        operator: 'inRange',
        stackStartFn: this.inRange
      });
    }
  }

  /**
   * Assert that a string, array, Set, Map, or object is empty
   */
  static isEmpty(value: unknown, message?: string): void {
    const size = getSize(value, true);
    if (size !== 0) {
      throw new AssertionError({
        message: message ?? `Expected value to be empty, received size ${size}`,
        actual: size,
        expected: 0,
        operator: 'isEmpty',
        stackStartFn: this.isEmpty
      });
    }
  }

  /**
   * Assert that a string, array, Set, Map, or object is not empty
   */
  static isNotEmpty(value: unknown, message?: string): void {
    const size = getSize(value, true);
    if (size === undefined || size === 0) {
      throw new AssertionError({
        message: message ?? 'Expected value not to be empty',
        actual: size,
        expected: '> 0',
        operator: 'isNotEmpty',
        stackStartFn: this.isNotEmpty
      });
    }
  }

  /**
   * Assert that a string, array, Set, Map, or array-like object has the expected length/size
   */
  static hasSize(value: string | { length: number } | { size: number }, expectedSize: number, message?: string): void {
    const size = getSize(value);
    if (size !== expectedSize) {
      throw new AssertionError({
        message: message ?? `Expected size ${expectedSize}, received ${size}`,
        actual: size,
        expected: expectedSize,
        operator: 'hasSize',
        stackStartFn: this.hasSize
      });
    }
  }

  /**
   * Assert that `typeof value` matches `expectedType`
   */
  static typeOf<K extends keyof TypeOfMap>(value: unknown, expectedType: K, message?: string): asserts value is TypeOfMap[K] {
    const actualType = typeof value;
    if (actualType !== expectedType) {
      throw new AssertionError({
        message: message ?? `Expected typeof value to be ${expectedType}, received ${actualType}`,
        actual: actualType,
        expected: expectedType,
        operator: 'typeOf',
        stackStartFn: this.typeOf
      });
    }
  }
}

export type TravettoAssert = typeof Assert & NodeAssertMethods;

/**
 * Assertion alias wrapping `node:assert/strict` with Travetto helpers and TAP assert capture.
 */
export const assert: TravettoAssert = castTo(Assert);
export { AssertionError };
