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

function include(haystack: string | readonly unknown[] | { has(value: unknown): boolean }, needle: unknown, message?: string): void {
  if (!hasValue(haystack, needle)) {
    throw new AssertionError({
      message: message ?? `Expected value to include ${`${needle}`}`,
      actual: haystack,
      expected: needle,
      operator: 'include',
      stackStartFn: include
    });
  }
}

function notInclude(haystack: string | readonly unknown[] | { has(value: unknown): boolean }, needle: unknown, message?: string): void {
  if (hasValue(haystack, needle)) {
    throw new AssertionError({
      message: message ?? `Expected value not to include ${`${needle}`}`,
      actual: haystack,
      expected: needle,
      operator: 'notInclude',
      stackStartFn: notInclude
    });
  }
}

function isNotOk(value: unknown, message?: string): asserts value is false | 0 | '' | null | undefined {
  if (value) {
    throw new AssertionError({
      message: message ?? `Expected falsy value, received ${`${value}`}`,
      actual: value,
      expected: false,
      operator: 'isNotOk',
      stackStartFn: isNotOk
    });
  }
}

function isAbove(actual: number | bigint, expected: number | bigint, message?: string): void {
  if (!(actual > expected)) {
    throw new AssertionError({
      message: message ?? `Expected ${actual} to be greater than ${expected}`,
      actual,
      expected,
      operator: 'isAbove',
      stackStartFn: isAbove
    });
  }
}

function isBelow(actual: number | bigint, expected: number | bigint, message?: string): void {
  if (!(actual < expected)) {
    throw new AssertionError({
      message: message ?? `Expected ${actual} to be less than ${expected}`,
      actual,
      expected,
      operator: 'isBelow',
      stackStartFn: isBelow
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

function isAtLeast(actual: number | bigint, expected: number | bigint, message?: string): void {
  if (!(actual >= expected)) {
    throw new AssertionError({
      message: message ?? `Expected ${actual} to be at least ${expected}`,
      actual,
      expected,
      operator: 'isAtLeast',
      stackStartFn: isAtLeast
    });
  }
}

function isAtMost(actual: number | bigint, expected: number | bigint, message?: string): void {
  if (!(actual <= expected)) {
    throw new AssertionError({
      message: message ?? `Expected ${actual} to be at most ${expected}`,
      actual,
      expected,
      operator: 'isAtMost',
      stackStartFn: isAtMost
    });
  }
}

function isEmpty(value: unknown, message?: string): void {
  const size = getSize(value, true);
  if (size !== 0) {
    throw new AssertionError({
      message: message ?? `Expected value to be empty, received size ${size}`,
      actual: size,
      expected: 0,
      operator: 'isEmpty',
      stackStartFn: isEmpty
    });
  }
}

function isNotEmpty(value: unknown, message?: string): void {
  const size = getSize(value, true);
  if (size === undefined || size === 0) {
    throw new AssertionError({
      message: message ?? `Expected value not to be empty`,
      actual: size,
      expected: '> 0',
      operator: 'isNotEmpty',
      stackStartFn: isNotEmpty
    });
  }
}

function lengthOf(value: unknown, expectedLength: number, message?: string): void {
  const size = getSize(value);
  if (size !== expectedLength) {
    throw new AssertionError({
      message: message ?? `Expected length ${expectedLength}, received ${size}`,
      actual: size,
      expected: expectedLength,
      operator: 'lengthOf',
      stackStartFn: lengthOf
    });
  }
}

export const CustomAssertions = new Map<string, Function>([
  ['instanceOf', instanceOf],
  ['include', include],
  ['notInclude', notInclude],
  ['isNotOk', isNotOk],
  ['isAbove', isAbove],
  ['isBelow', isBelow],
  ['isAtLeast', isAtLeast],
  ['isAtMost', isAtMost],
  ['isEmpty', isEmpty],
  ['isNotEmpty', isNotEmpty],
  ['lengthOf', lengthOf],
  ['inRange', inRange],
  ['typeOf', typeOf]
]);
