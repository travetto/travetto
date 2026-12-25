import type { TimeSpan } from '@travetto/runtime';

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

declare module '@travetto/runtime' {
  interface EnvData {
    /**
     * The default time to wait for each phase to finish.
     * @default 15s
     */
    TRV_TEST_PHASE_TIMEOUT: TimeSpan | number;
    /**
     * The default time for a single test to finish.
     * @default 5s
     */
    TRV_TEST_TIMEOUT: TimeSpan | number;
    /**
     * The tags to include or exclude during testing
     */
    TRV_TEST_TAGS: string[];
  }
}

declare module 'node:assert' {
  /**
   * Assert that `value` is an instance of `expectedConstructor`
   */
  export function instanceOf<T>(
    value: unknown,
    expectedConstructor: abstract new (...args: never) => T,
    message?: string
  ): asserts value is T;

  /**
   * Assert that a string, array, or Set/Map-like value contains `needle`
   */
  export function includes(haystack: string, needle: string, message?: string): void;
  export function includes<T>(haystack: readonly T[], needle: T, message?: string): void;
  export function includes<T>(haystack: { has(value: T): boolean }, needle: T, message?: string): void;

  /**
   * Assert that a string, array, or Set/Map-like value does not contain `needle`
   */
  export function doesNotInclude(haystack: string, needle: string, message?: string): void;
  export function doesNotInclude<T>(haystack: readonly T[], needle: T, message?: string): void;
  export function doesNotInclude<T>(haystack: { has(value: T): boolean }, needle: T, message?: string): void;

  /**
   * Assert that `actual` is strictly greater than `expected`
   */
  export function greaterThan(actual: number | bigint, expected: number | bigint, message?: string): void;

  /**
   * Assert that `actual` is strictly less than `expected`
   */
  export function lessThan(actual: number | bigint, expected: number | bigint, message?: string): void;

  /**
   * Assert that `actual` is greater than or equal to `expected`
   */
  export function greaterThanOrEqual(actual: number | bigint, expected: number | bigint, message?: string): void;

  /**
   * Assert that `actual` is less than or equal to `expected`
   */
  export function lessThanOrEqual(actual: number | bigint, expected: number | bigint, message?: string): void;

  /**
   * Assert that a string, array, Set, Map, or object is empty
   */
  export function isEmpty(value: unknown, message?: string): void;

  /**
   * Assert that a string, array, Set, Map, or object is not empty
   */
  export function isNotEmpty(value: unknown, message?: string): void;

  /**
   * Assert that a string, array, Set, Map, or array-like object has the expected length/size
   */
  export function hasLength(value: string | { length: number } | { size: number }, expectedLength: number, message?: string): void;

  /**
   * Assert that `actual` is within `[minimum, maximum]` inclusive
   */
  export function inRange(actual: number | bigint, minimum: number | bigint, maximum: number | bigint, message?: string): void;

  /**
   * Assert that `typeof value` matches `expectedType`
   */
  export function typeOf<K extends keyof TypeOfMap>(value: unknown, expectedType: K, message?: string): asserts value is TypeOfMap[K];
}

declare module 'node:assert/strict' {
  import {
    doesNotInclude,
    greaterThan,
    greaterThanOrEqual,
    hasLength,
    includes,
    inRange,
    instanceOf,
    isEmpty,
    isNotEmpty,
    lessThan,
    lessThanOrEqual,
    typeOf
  } from 'node:assert';

  namespace strict {
    export {
      doesNotInclude,
      greaterThan,
      greaterThanOrEqual,
      hasLength,
      includes,
      inRange,
      instanceOf,
      isEmpty,
      isNotEmpty,
      lessThan,
      lessThanOrEqual,
      typeOf
    };
  }
}
