import nodeAssert, { AssertionError } from 'node:assert/strict';

import { AssertCapture } from './capture.ts';

const SKIP_WRAP = new Set<string>(['AssertionError', 'CallTracker']);
const wrappedMethods = new Map<string, Function>();

function assertOk(value: unknown, message?: string | Error): asserts value {
  AssertCapture.checkOk(value, assertOk, message);
}

/**
 * `node:assert/strict` proxy with TAP assertion capture and expression diagnostics.
 */
export const assert: typeof nodeAssert = new Proxy(nodeAssert, {
  apply: function assertApply(_target, _thisArg, argumentsList: [unknown, (string | Error)?]) {
    AssertCapture.checkOk(argumentsList[0], assertApply, argumentsList[1]);
  },
  get(target, property, receiver) {
    if (property === 'ok') {
      return assertOk;
    }
    if (property === 'strict') {
      return assert;
    }
    const value = Reflect.get(target, property, receiver);
    if (typeof value === 'function' && typeof property === 'string' && !SKIP_WRAP.has(property)) {
      return wrappedMethods.getOrInsertComputed(property, () => AssertCapture.wrap(property, value, target));
    }
    return value;
  }
});

export { AssertionError };
