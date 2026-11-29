import http, { Agent } from 'node:http';
import rl from 'node:readline/promises';
import timers from 'node:timers/promises';

import type { ManifestContext } from '@travetto/manifest';

import { CommonUtil } from '../common.ts';
import {
  type CompilerEventPayload,
  type CompilerEventType,
  type CompilerLoggerShape,
  type CompilerServerInfo,
  type CompilerStateType,
  READY_STATES
} from '../types.ts';
import { CompilerUtil } from '../util.ts';

const isConnectionReset = (value: unknown) => typeof value === 'object' && !!value && 'code' in value && value.code === 'ECONNRESET';

type FetchEventsConfig<T> = {
  signal?: AbortSignal;
  until?: (event: T) => boolean;
  enforceIteration?: boolean;
};

const streamAgent = new Agent({
  keepAlive: true,
  keepAliveMsecs: 10000,
  timeout: 1000 * 60 * 60 * 24
});

/**
 * Compiler Client Operations
 */
export class CompilerClient {
  #url: string;
  #log: CompilerLoggerShape;
  #ctx: ManifestContext;

  constructor(ctx: ManifestContext, log: CompilerLoggerShape) {
    this.#ctx = ctx;
    this.#url = ctx.build.compilerUrl.replace('localhost', '127.0.0.1');
    this.#log = log;
  }

  toString(): string {
    return `[${this.constructor.name} url=${this.#url}]`;
  }

  get url(): string {
    return this.#url;
  }

  async #fetch(urlPath: string, options?: RequestInit & { timeout?: number }, logTimeout = true): Promise<{ ok: boolean; text: string }> {
    const controller = new AbortController();
    const timeoutController = new AbortController();

    options?.signal?.addEventListener('abort', () => controller.abort());
    timers
      .setTimeout(options?.timeout ?? 100, undefined, { ref: false, signal: timeoutController.signal })
      .then(() => {
        logTimeout && this.#log.error(`Timeout on request to ${this.#url}${urlPath}`);
        controller.abort('TIMEOUT');
      })
      .catch(() => {});
    const response = await fetch(`${this.#url}${urlPath}`, { ...options, signal: controller.signal });
    const out = { ok: response.ok, text: await response.text() };
    timeoutController.abort();
    return out;
  }

  /** Get server information, if server is running */
  info(): Promise<CompilerServerInfo | undefined> {
    return this.#fetch('/info', { timeout: 200 }, false).then(
      response => JSON.parse(response.text),
      () => undefined
    );
  }

  async isWatching(): Promise<boolean> {
    const info = await this.info();
    return CompilerUtil.isServerRunning(info) && info.watching === true;
  }

  /** Clean the server */
  async clean(): Promise<boolean> {
    return this.#fetch('/clean', { timeout: 10000 }).then(
      response => response.ok,
      () => false
    );
  }

  /** Stop server and wait for shutdown */
  async stop(): Promise<boolean> {
    const info = await this.info();
    if (!info) {
      return false;
    }

    await this.#fetch('/stop').catch(() => {});
    this.#log.debug('Waiting for compiler and server to exit');
    await CompilerUtil.killProcesses([info.compilerProcessId, info.serverProcessId]);
    return true;
  }

  /** Fetch compiler events */
  async *fetchEvents<V extends CompilerEventType, T extends CompilerEventPayload<V>>(
    type: V,
    config: FetchEventsConfig<T> = {}
  ): AsyncIterable<T> {
    let info = await this.info();
    if (!info) {
      return;
    }

    this.#log.debug(`Starting watch for events of type "${type}"`);

    let signal = config.signal;

    // Ensure we capture end of process at least
    if (!signal) {
      const controller = new AbortController();
      process.on('SIGINT', () => controller.abort());
      signal = controller.signal;
    }

    const { iteration } = info;

    for (;;) {
      const controller = new AbortController();
      const quit = (): void => controller.abort();
      try {
        signal.addEventListener('abort', quit);
        const response = await new Promise<http.IncomingMessage>((resolve, reject) =>
          http.get(`${this.#url}/event/${type}`, { agent: streamAgent, signal: controller.signal }, resolve).on('error', reject)
        );

        for await (const line of rl.createInterface(response)) {
          if (line.trim().at(0) === '{') {
            const event: T = JSON.parse(line);
            if (config.until?.(event)) {
              await CommonUtil.queueMacroTask();
              controller.abort();
            }
            yield event;
          }
        }
      } catch (error) {
        const aborted = controller.signal.aborted || isConnectionReset(error);
        if (!aborted) {
          throw error;
        }
      }
      signal.removeEventListener('abort', quit);

      await CommonUtil.queueMacroTask();

      info = await this.info();

      if (controller.signal.reason === 'TIMEOUT') {
        this.#log.debug('Failed due to timeout');
        return;
      }

      if (controller.signal.aborted || !info || (config.enforceIteration && info.iteration !== iteration)) {
        // If health check fails, or aborted
        this.#log.debug(`Stopping watch for events of type "${type}"`);
        return;
      } else {
        this.#log.debug(`Restarting watch for events of type "${type}"`);
      }
    }
  }

  /** Wait for one of N states to be achieved */
  async waitForState(states: CompilerStateType[], message?: string, signal?: AbortSignal): Promise<CompilerStateType> {
    const set = new Set(states);
    // Loop until
    this.#log.debug(`Waiting for states, ${states.join(', ')}`);
    let finalState: CompilerStateType = 'closed';
    for await (const event of this.fetchEvents('state', { signal, until: event => set.has(event.state) })) {
      finalState = event.state;
    }
    this.#log.debug(`Found state, one of ${states.join(', ')} `);
    if (message) {
      this.#log.info(message);
    }
    return finalState;
  }

  /**
   * Wait for compiler to reach a ready state ('watch-start' or 'compile-failed')
   */
  async waitForReadyState(
    config: {
      info?: CompilerServerInfo;
      message?: string;
      signal?: AbortSignal;
    } = {}
  ): Promise<CompilerServerInfo | undefined> {
    if (config.info && READY_STATES.includes(config.info.state)) {
      return config.info;
    }
    await this.waitForState(READY_STATES, config.message, config.signal);
    return this.info();
  }

  /**
   * Wait for compiler watch to settle, and return true if in clean 'watch-start' state
   */
  async waitForWatchReady(signal?: AbortSignal): Promise<boolean> {
    const info = await this.info();
    if (!info || !info.watching || info.state === 'closed') {
      return false;
    }

    return (await this.waitForReadyState({ info, signal }))?.state === 'watch-start';
  }
}
