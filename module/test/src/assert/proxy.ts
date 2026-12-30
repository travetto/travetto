import nodeAssert from 'node:assert/strict';

import { AssertCapture } from './capture.ts';

const SKIP_WRAP = new Set<string>(['Assert', 'AssertionError', 'CallTracker']);
const wrappedMethods = new Map<string, Function>();

function assertOk(value: unknown, message?: string | Error): asserts value {
  AssertCapture.checkOk(value, assertOk, message);
}

/**
 * Proxies `node:assert/strict` with TAP assertion capture and expression diagnostics.
 */
const strictProxy: typeof nodeAssert = new Proxy(nodeAssert, {
  apply: function assertApply(_target, _thisArg, argumentsList: [unknown, (string | Error)?]) {
    AssertCapture.checkOk(argumentsList[0], assertApply, argumentsList[1]);
  },
  get(base, property, receiver) {
    if (property === 'ok') {
      return assertOk;
    }
    if (property === 'strict') {
      return strictProxy;
    }
    const value = Reflect.get(base, property, receiver);
    if (typeof value === 'function' && typeof property === 'string' && !SKIP_WRAP.has(property)) {
      return wrappedMethods.getOrInsertComputed(property, () => AssertCapture.wrap(property, value, base));
    }
    return value;
  }
});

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
