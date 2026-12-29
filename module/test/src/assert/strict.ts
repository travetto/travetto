import nodeAssert from 'node:assert/strict';

import { createAssertProxy } from './proxy.ts';

const strictProxy = createAssertProxy(nodeAssert);

export const {
  AssertionError,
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
} = strictProxy;

export const Assert = Reflect.get(nodeAssert, 'Assert');

export default strictProxy;
