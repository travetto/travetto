// oxlint-disable-next-line no-restricted-imports
import nodeAssert from 'node:assert';

import { createAssertProxy } from './proxy.ts';
import strictProxy from './strict.ts';

const looseProxy = createAssertProxy(nodeAssert, strictProxy);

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
} = looseProxy;

export const Assert = Reflect.get(nodeAssert, 'Assert');

export default looseProxy;
