import { type TimeSpan, TimeUtil, Util } from '@travetto/runtime';

import { TimeoutError } from '../model/error.ts';

const UNCAUGHT_ERR_EVENTS = ['unhandledRejection', 'uncaughtException'] as const;

export class Barrier {
  /**
   * Track timeout
   */
  static timeout(duration: number | TimeSpan, operation: string = 'Operation'): { promise: Promise<void>; resolve: () => unknown } {
    const resolver = Promise.withResolvers<void>();
    const durationMs = TimeUtil.duration(duration, 'ms');
    let timeout: NodeJS.Timeout;
    if (!durationMs) {
      resolver.resolve();
    } else {
      const msg = `${operation} timed out after ${duration}${typeof duration === 'number' ? 'ms' : ''}`;
      timeout = setTimeout(() => resolver.reject(new TimeoutError(msg)), durationMs).unref();
    }

    resolver.promise.finally(() => {
      clearTimeout(timeout);
    });
    return resolver;
  }

  /**
   * Track uncaught error
   */
  static uncaughtErrorPromise(): { promise: Promise<void>; resolve: () => unknown } {
    const uncaught = Promise.withResolvers<void>();
    const onError = (error: Error): void => {
      Util.queueMacroTask().then(() => uncaught.reject(error));
    };
    UNCAUGHT_ERR_EVENTS.map(key => process.on(key, onError));
    uncaught.promise.finally(() => {
      UNCAUGHT_ERR_EVENTS.map(key => process.off(key, onError));
    });
    return uncaught;
  }

  /**
   * Wait for operation to finish, with timeout and unhandled error support
   */
  static async awaitOperation(timeout: number | TimeSpan, operation: () => Promise<unknown>): Promise<Error | undefined> {
    const uncaught = this.uncaughtErrorPromise();
    const timer = this.timeout(timeout);

    try {
      let capturedError: Error | undefined;
      await Promise.race([operation(), uncaught.promise, timer.promise]).catch(error => (capturedError ??= error));
      return capturedError;
    } finally {
      timer.resolve();
      uncaught.resolve();
    }
  }
}
