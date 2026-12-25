import { AssertionError } from 'node:assert/strict';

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

function instanceOf<T>(value: unknown, expectedConstructor: abstract new (...args: never[]) => T, message?: string): asserts value is T {
  if (!(value instanceof expectedConstructor)) {
    throw new AssertionError({
      message: message ?? `Expected value to be an instance of ${expectedConstructor.name}`,
      actual: value,
      expected: expectedConstructor.name,
      operator: 'instanceOf',
      stackStartFn: instanceOf
    });
  }
}

function includes(haystack: string | readonly unknown[] | { has(value: unknown): boolean }, needle: unknown, message?: string): void {
  if (!hasValue(haystack, needle)) {
    throw new AssertionError({
      message: message ?? `Expected value to include ${`${needle}`}`,
      actual: haystack,
      expected: needle,
      operator: 'includes',
      stackStartFn: includes
    });
  }
}

function doesNotInclude(haystack: string | readonly unknown[] | { has(value: unknown): boolean }, needle: unknown, message?: string): void {
  if (hasValue(haystack, needle)) {
    throw new AssertionError({
      message: message ?? `Expected value not to include ${`${needle}`}`,
      actual: haystack,
      expected: needle,
      operator: 'doesNotInclude',
      stackStartFn: doesNotInclude
    });
  }
}

function notOk(value: unknown, message?: string): asserts value is false | 0 | '' | null | undefined {
  if (value) {
    throw new AssertionError({
      message: message ?? `Expected falsy value, received ${`${value}`}`,
      actual: value,
      expected: false,
      operator: 'notOk',
      stackStartFn: notOk
    });
  }
}

function greaterThan(actual: number | bigint, expected: number | bigint, message?: string): void {
  if (!(actual > expected)) {
    throw new AssertionError({
      message: message ?? `Expected ${actual} to be greater than ${expected}`,
      actual,
      expected,
      operator: 'greaterThan',
      stackStartFn: greaterThan
    });
  }
}

function lessThan(actual: number | bigint, expected: number | bigint, message?: string): void {
  if (!(actual < expected)) {
    throw new AssertionError({
      message: message ?? `Expected ${actual} to be less than ${expected}`,
      actual,
      expected,
      operator: 'lessThan',
      stackStartFn: lessThan
    });
  }
}

function inRange(actual: number | bigint, minimum: number | bigint, maximum: number | bigint, message?: string): void {
  if (!(actual >= minimum && actual <= maximum)) {
    throw new AssertionError({
      message: message ?? `Expected ${actual} to be between ${minimum} and ${maximum} inclusive`,
      actual,
      expected: [minimum, maximum],
      operator: 'inRange',
      stackStartFn: inRange
    });
  }
}

function typeOf(value: unknown, expectedType: string, message?: string): void {
  const actualType = typeof value;
  if (actualType !== expectedType) {
    throw new AssertionError({
      message: message ?? `Expected typeof value to be ${expectedType}, received ${actualType}`,
      actual: actualType,
      expected: expectedType,
      operator: 'typeOf',
      stackStartFn: typeOf
    });
  }
}

export const CustomAssertions = new Map<string, Function>([
  ['instanceOf', instanceOf],
  ['includes', includes],
  ['doesNotInclude', doesNotInclude],
  ['notOk', notOk],
  ['greaterThan', greaterThan],
  ['lessThan', lessThan],
  ['inRange', inRange],
  ['typeOf', typeOf]
]);
