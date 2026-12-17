import { RuntimeError } from './error.ts';
import { ShutdownManager, type ShutdownReason } from './shutdown.ts';
import { Util } from './util.ts';

type RetryRunState = {
  iteration: number;
  startTime: number;
  errorIterations: number;
  result?: ShutdownReason;
};

type RetryRunConfig = {
  maxRetries: number;
  maxRetryWindow: number;
  signal?: AbortSignal;
  onRetry: (state: RetryRunState, config: RetryRunConfig) => unknown | Promise<unknown>;
};

/**
 * Utilities for watching resources
 */
export class WatchUtil {
  /** Compute the delay before restarting */
  static computeRestartDelay(state: RetryRunState, config: RetryRunConfig): number {
    return state.result === 'error' ? config.maxRetryWindow / (config.maxRetries + 1) : 10;
  }

  /**
   * Run with restart capability
   */
  static async runWithRetry(
    run: (state: RetryRunState & { signal: AbortSignal }) => Promise<ShutdownReason>,
    options?: Partial<RetryRunConfig>
  ): Promise<void> {
    let retryExhausted = false;

    const state: RetryRunState = {
      iteration: 0,
      errorIterations: 0,
      startTime: Date.now()
    };

    const config: RetryRunConfig = {
      maxRetryWindow: 10 * 1000,
      maxRetries: 10,
      onRetry: () => Util.nonBlockingTimeout(this.computeRestartDelay(state, config)),
      ...options
    };

    outer: while (!ShutdownManager.signal.aborted && !retryExhausted) {
      if (state.iteration > 0) {
        await config.onRetry(state, config);
      }

      state.result = await run({ ...state, signal: ShutdownManager.signal }).catch(() => 'error' as const);
      switch (state.result) {
        case 'quit':
          break outer;
        case 'error':
          state.errorIterations += 1;
          break;
        case 'restart': {
          state.startTime = Date.now();
          state.errorIterations = 0;
        }
      }

      retryExhausted = state.errorIterations >= config.maxRetries || Date.now() - state.startTime >= config.maxRetryWindow;
      state.iteration += 1;
    }

    if (retryExhausted) {
      throw new RuntimeError(`Operation failed after ${state.errorIterations} attempts`);
    }
  }
}
