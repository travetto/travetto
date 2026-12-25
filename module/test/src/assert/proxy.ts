import nodeAssert, { AssertionError } from 'node:assert/strict';
import { isPromise } from 'node:util/types';

import { AssertCapture } from './capture.ts';
import { CustomAssertions } from './extensions.ts';
import { AssertUtil } from './util.ts';

const invokeWrapped = (target: Function, thisArg: unknown, args: unknown[], operator: string, boundary: Function): unknown => {
  if (!AssertCapture.hasListeners()) {
    return Reflect.apply(target, thisArg, args);
  }

  const holder = new Error();
  Error.captureStackTrace(holder, boundary);
  const position = AssertUtil.getPositionOfError(holder);

  try {
    const result = Reflect.apply(target, thisArg, args);
    if (isPromise(result)) {
      return result.then(
        value => {
          AssertCapture.record(operator, position);
          return value;
        },
        error => {
          AssertCapture.record(operator, position, error);
          throw error;
        }
      );
    }
    AssertCapture.record(operator, position);
    return result;
  } catch (error) {
    AssertCapture.record(operator, position, error);
    throw error;
  }
};

const wrappedMethods = new Map<PropertyKey, Function>();
const apply = (target: typeof nodeAssert, thisArg: unknown, args: unknown[]): unknown => invokeWrapped(target, thisArg, args, 'ok', apply);

const assertProxy = new Proxy(nodeAssert, {
  apply,
  get(target, property, receiver): unknown {
    if (property === 'AssertionError') {
      return AssertionError;
    }
    const value =
      typeof property === 'string'
        ? (CustomAssertions.get(property) ?? Reflect.get(target, property, receiver))
        : Reflect.get(target, property, receiver);
    if (typeof value !== 'function' || typeof property !== 'string') {
      return value;
    }
    return wrappedMethods.getOrInsertComputed(property, () => {
      const method = (...args: unknown[]): unknown => invokeWrapped(value, target, args, property, method);
      return method;
    });
  }
});

export { AssertionError };
export default assertProxy;
