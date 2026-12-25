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

function exists<T>(value: T, message?: string): asserts value is NonNullable<T> {
  if (value === null || value === undefined) {
    throw new AssertionError({
      message: message ?? `Expected value to exist, received ${`${value}`}`,
      actual: value,
      expected: 'non-nullish value',
      operator: 'exists',
      stackStartFn: exists
    });
  }
}

function hasProperty<K extends PropertyKey>(value: unknown, property: K, message?: string): asserts value is Record<K, unknown> {
  if (!value || (typeof value !== 'object' && typeof value !== 'function') || !(property in value)) {
    throw new AssertionError({
      message: message ?? `Expected object to have property ${`${property}`}`,
      actual: value,
      expected: property,
      operator: 'hasProperty',
      stackStartFn: hasProperty
    });
  }
}

function doesNotHaveProperty(value: unknown, property: PropertyKey, message?: string): void {
  if (value && (typeof value === 'object' || typeof value === 'function') && property in value) {
    throw new AssertionError({
      message: message ?? `Expected object not to have property ${`${property}`}`,
      actual: value,
      expected: property,
      operator: 'doesNotHaveProperty',
      stackStartFn: doesNotHaveProperty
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

function greaterThanOrEqual(actual: number | bigint, expected: number | bigint, message?: string): void {
  if (!(actual >= expected)) {
    throw new AssertionError({
      message: message ?? `Expected ${actual} to be greater than or equal to ${expected}`,
      actual,
      expected,
      operator: 'greaterThanOrEqual',
      stackStartFn: greaterThanOrEqual
    });
  }
}

function lessThanOrEqual(actual: number | bigint, expected: number | bigint, message?: string): void {
  if (!(actual <= expected)) {
    throw new AssertionError({
      message: message ?? `Expected ${actual} to be less than or equal to ${expected}`,
      actual,
      expected,
      operator: 'lessThanOrEqual',
      stackStartFn: lessThanOrEqual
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
      message: message ?? 'Expected value not to be empty',
      actual: size,
      expected: '> 0',
      operator: 'isNotEmpty',
      stackStartFn: isNotEmpty
    });
  }
}

function hasSize(value: unknown, expectedSize: number, message?: string): void {
  const size = getSize(value);
  if (size !== expectedSize) {
    throw new AssertionError({
      message: message ?? `Expected size ${expectedSize}, received ${size}`,
      actual: size,
      expected: expectedSize,
      operator: 'hasSize',
      stackStartFn: hasSize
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
  ['exists', exists],
  ['notOk', notOk],
  ['hasProperty', hasProperty],
  ['doesNotHaveProperty', doesNotHaveProperty],
  ['instanceOf', instanceOf],
  ['includes', includes],
  ['doesNotInclude', doesNotInclude],
  ['greaterThan', greaterThan],
  ['lessThan', lessThan],
  ['greaterThanOrEqual', greaterThanOrEqual],
  ['lessThanOrEqual', lessThanOrEqual],
  ['inRange', inRange],
  ['isEmpty', isEmpty],
  ['isNotEmpty', isNotEmpty],
  ['hasSize', hasSize],
  ['typeOf', typeOf]
]);
