import type nodeAssert from 'node:assert/strict';

import { AssertCapture } from './capture.ts';

const SKIP_WRAP = new Set<string>(['Assert', 'AssertionError', 'CallTracker']);

/**
 * Create a `Proxy` wrapping a `node:assert` / `node:assert/strict` module with TAP capture and expression diagnostics.
 */
export function createAssertProxy<T extends typeof nodeAssert>(target: T, strictProxy?: typeof nodeAssert): T {
  const wrappedMethods = new Map<string, Function>();

  function assertOk(value: unknown, message?: string | Error): asserts value {
    AssertCapture.checkOk(value, assertOk, message);
  }

  const proxy: T = new Proxy(target, {
    apply: function assertApply(_target, _thisArg, argumentsList: [unknown, (string | Error)?]) {
      AssertCapture.checkOk(argumentsList[0], assertApply, argumentsList[1]);
    },
    get(base, property, receiver) {
      if (property === 'ok') {
        return assertOk;
      }
      if (property === 'strict') {
        return strictProxy ?? proxy;
      }
      const value = Reflect.get(base, property, receiver);
      if (typeof value === 'function' && typeof property === 'string' && !SKIP_WRAP.has(property)) {
        return wrappedMethods.getOrInsertComputed(property, () => AssertCapture.wrap(property, value, base));
      }
      return value;
    }
  });

  return proxy;
}
