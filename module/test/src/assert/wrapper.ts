import nodeAssert from 'node:assert/strict';

import { AssertCapture } from './capture.ts';

const wrap = <K extends keyof typeof nodeAssert>(name: K): (typeof nodeAssert)[K] => {
  const value = nodeAssert[name];
  return (typeof value === 'function' ? AssertCapture.wrap(name, value, nodeAssert) : value) as (typeof nodeAssert)[K];
};

function assert(value: unknown, message?: string | Error): asserts value {
  AssertCapture.checkOk(value, assert, message);
}

export function ok(value: unknown, message?: string | Error): asserts value {
  AssertCapture.checkOk(value, ok, message);
}

export const { AssertionError } = nodeAssert;
export const Assert = Reflect.get(nodeAssert, 'Assert');

export const deepEqual = wrap('deepEqual');
export const deepStrictEqual = wrap('deepStrictEqual');
export const doesNotMatch = wrap('doesNotMatch');
export const doesNotReject = wrap('doesNotReject');
export const doesNotThrow = wrap('doesNotThrow');
export const equal = wrap('equal');
export const fail = wrap('fail');
export const ifError = wrap('ifError');
export const match = wrap('match');
export const notDeepEqual = wrap('notDeepEqual');
export const notDeepStrictEqual = wrap('notDeepStrictEqual');
export const notEqual = wrap('notEqual');
export const notStrictEqual = wrap('notStrictEqual');
export const partialDeepStrictEqual = wrap('partialDeepStrictEqual');
export const rejects = wrap('rejects');
export const strictEqual = wrap('strictEqual');
export const throws = wrap('throws');

export const strict = assert as unknown as typeof nodeAssert;

Object.assign(assert, {
  AssertionError,
  Assert,
  deepEqual,
  deepStrictEqual,
  doesNotMatch,
  doesNotReject,
  doesNotThrow,
  equal,
  fail,
  ifError,
  match,
  notDeepEqual,
  notDeepStrictEqual,
  notEqual,
  notStrictEqual,
  ok,
  partialDeepStrictEqual,
  rejects,
  strict,
  strictEqual,
  throws
});

export default assert as unknown as typeof nodeAssert;
