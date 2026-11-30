import { setMaxListeners } from 'node:events';
import http from 'node:http';

import { getManifestContext, type ManifestContext } from '@travetto/manifest';

import { CommonUtil } from '../common.ts';
import { EventUtil } from '../event.ts';
import { Log } from '../log.ts';
import {
  type CompilerEvent,
  type CompilerEventType,
  type CompilerLogEvent,
  type CompilerProgressEvent,
  type CompilerServerInfo,
  type CompilerStateEvent,
  READY_STATES
} from '../types.ts';
import { CompilerUtil } from '../util.ts';
import { CompilerClient } from './client.ts';

const log = Log.scoped('server');
const IDLE_TIMEOUT_MILLISECONDS = 1000 * 60 * 2; // 2 minutes

/**
 * Compiler Server Class
 */
export class CompilerServer {
  #ctx: ManifestContext;
  #server: http.Server;
  #listenersAll = new Set<http.ServerResponse>();
  #listeners: Partial<Record<CompilerEventType, Record<string, http.ServerResponse>>> = {};
  #shutdown = new AbortController();
  #idleTimeoutId?: NodeJS.Timeout;
  #idleTimeoutMilliseconds: number;
  info: CompilerServerInfo;
  #client: CompilerClient;
  #url: string;

  constructor(ctx: ManifestContext, watching: boolean, idleTimeoutMilliseconds = IDLE_TIMEOUT_MILLISECONDS) {
    this.#ctx = ctx;
    this.#idleTimeoutMilliseconds = idleTimeoutMilliseconds;
    this.#client = new CompilerClient(ctx, Log.scoped('server.client'));
    this.#url = this.#client.url;

    this.info = {
      state: 'startup',
      iteration: Date.now(),
      watching,
      serverProcessId: process.pid,
      compilerProcessId: -1,
      path: ctx.workspace.path,
      url: this.#url,
      messages: {}
    };

    this.#server = http
      .createServer(
        {
          keepAlive: true,
          requestTimeout: 1000 * 60 * 60,
          keepAliveTimeout: 1000 * 60 * 60
        },
        (request, response) => this.#onRequest(request, response)
      )
      .on('close', () => log.debug('Server close event'));

    setMaxListeners(1000, this.signal);

    if (watching) {
      this.#startIdleTimeout();
    }
  }

  get signal(): AbortSignal {
    return this.#shutdown.signal;
  }

  get watching(): boolean {
    return this.info.watching;
  }

  isResetEvent(event: CompilerEvent): event is CompilerEvent & { type: 'state' } {
    return event.type === 'state' && event.payload.state === 'reset';
  }

  async #tryListen(attempt = 0): Promise<'ok' | 'running'> {
    const output = await new Promise<'ok' | 'running' | 'starting' | 'not-running'>((resolve, reject) => {
      const onListening = (): void => {
        this.#server.off('listening', onListening).off('error', onError);
        resolve('ok');
      };
      const onError = async (error: Error): Promise<void> => {
        this.#server.off('listening', onListening).off('error', onError);
        if ('code' in error && error.code === 'EADDRINUSE') {
          const info = await this.#client.info();
          if (!info) {
            resolve('not-running');
          } else if (!info.watching && this.watching) {
            resolve('starting');
          } else {
            resolve('running');
          }
        } else {
          log.warn('Failed in running server', [error]);
          reject(error);
        }
      };

      this.#server.once('listening', onListening).once('error', onError);

      const url = new URL(this.#url);
      CommonUtil.queueMacroTask().then(() => this.#server.listen(+url.port, url.hostname)); // Run async
    });

    if (output === 'starting' || output === 'not-running') {
      if (attempt >= 5) {
        throw new Error('Unable to verify compilation server');
      }
      log.info('Waiting for build to finish, before retrying');
      if (output === 'starting') {
        await this.#client.waitForState(['closed'], 'Server closed', this.signal);
      } else {
        await CommonUtil.blockingTimeout(50);
      }
      return this.#tryListen(attempt + 1);
    }

    return output;
  }

  #startIdleTimeout(restart = false): void {
    if (restart) {
      this.#clearIdleTimeout();
    }
    if (!this.watching || this.#listenersAll.size > 0 || this.#idleTimeoutId || !READY_STATES.includes(this.info.state)) {
      return;
    }
    log.info('No active listeners, starting idle shutdown timer', `${this.#idleTimeoutMilliseconds / 1000}s`);
    this.#idleTimeoutId = setTimeout(() => {
      this.#idleTimeoutId = undefined;
      log.info('Idle shutdown timer expired with no listeners, closing server');
      void this.close();
    }, this.#idleTimeoutMilliseconds).unref();
  }

  #clearIdleTimeout(): void {
    if (this.#idleTimeoutId) {
      clearTimeout(this.#idleTimeoutId);
      this.#idleTimeoutId = undefined;
    }
  }

  #addListener(type: CompilerEventType, response: http.ServerResponse): void {
    this.#clearIdleTimeout();
    response.writeHead(200);
    const id = `id_${Date.now()}_${Math.random()}`.replace('.', '1');
    (this.#listeners[type] ??= {})[id] = response;
    this.#listenersAll.add(response);
    if (type === 'state' || type === 'all') {
      // Send on initial connect
      this.#emitEvent({ type: 'state', payload: { state: this.info.state } }, id);
    } else {
      response.write('\n'); // Send at least one byte on listen
    }

    response.on('close', () => {
      delete this.#listeners[type]?.[id];
      this.#listenersAll.delete(response);
      if (this.#listenersAll.size === 0) {
        this.#startIdleTimeout();
      }
    });
  }

  #emitEvent(event: CompilerEvent, to?: string): void {
    if (this.#listeners.all) {
      const eventText = JSON.stringify(event);
      for (const [id, item] of Object.entries(this.#listeners.all)) {
        if (item.closed || (to && id !== to)) {
          continue;
        }
        item.write(eventText);
        item.write('\n');
      }
    }
    if (this.#listeners[event.type]) {
      const eventText = JSON.stringify(event.payload);
      for (const [id, item] of Object.entries(this.#listeners[event.type]!)) {
        if (item.closed || (to && id !== to)) {
          continue;
        }
        item.write(eventText);
        item.write('\n');
      }
    }
  }

  async #disconnectActive(): Promise<void> {
    log.info('Server disconnect requested');
    this.info.iteration = Date.now();
    await CommonUtil.blockingTimeout(20);
    for (const listener of this.#listenersAll) {
      try {
        listener.end();
      } catch {}
    }
    this.#listeners = {}; // Ensure its empty
    this.#listenersAll.clear();
  }

  async #clean(): Promise<{ clean: boolean }> {
    this.info.messages = {};
    if (this.watching) {
      // Transition synchronously before fs.watch delivers the reset event so subsequent commands wait for rebuild
      this.info.state = 'reset';
    }
    await CompilerUtil.clearCaches(this.#ctx, true);
    return { clean: true };
  }

  /**
   * Request handler
   */
  async #onRequest(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    response.setHeader('Content-Type', 'application/json');

    const [, action, subAction] = new URL(`${this.#url}${request.url}`).pathname.split('/');

    let out: unknown;
    let close = false;
    switch (action) {
      case 'event': {
        if (EventUtil.isCompilerEventType(subAction)) {
          this.#addListener(subAction, response);
        }
        return;
      }
      case 'clean':
        out = await this.#clean();
        break;
      case 'stop':
        out = { closing: true };
        close = true;
        break;
      default:
        this.#startIdleTimeout(true);
        out = this.info ?? {};
        break;
    }
    response.end(JSON.stringify(out));
    if (close) {
      await this.close();
    }
  }

  #clearErrorsForFile(file?: string): void {
    if (!file || !this.info.messages) {
      return;
    }
    for (const phase of ['error', 'failure'] as const) {
      if (this.info.messages[phase]) {
        this.info.messages[phase] = this.info.messages[phase].filter(item => item.file !== file);
        if (this.info.messages[phase].length === 0) {
          delete this.info.messages[phase];
        }
      }
    }
  }

  async #handleResetEvent(event: CompilerEvent): Promise<void> {
    if (this.isResetEvent(event)) {
      if (!event.payload.soft) {
        log.info('Reset event received, wiping compiler caches and output');
        this.info.messages = {};
        this.#ctx = getManifestContext();
        await this.#disconnectActive();
      }
      const previousProcessId = this.info.compilerProcessId;
      this.info.compilerProcessId = 0;
      await CompilerUtil.killProcesses([previousProcessId]);
      await CompilerUtil.clearCaches(this.#ctx, !event.payload.soft);
    }
  }

  // Track the lifecycle vents of the compiler, ensuring proper reset of state on restart
  async #onStateEvent(event: CompilerStateEvent): Promise<void> {
    this.info.state = event.state;
    log.info(`State changed: ${this.info.state}`);

    switch (event.state) {
      case 'init':
      case 'compile-start': {
        delete this.info.messages?.error;
        if (EventUtil.hasProcessId(event) && this.info.compilerProcessId !== event.extra.processId) {
          await CompilerUtil.killProcesses([this.info.compilerProcessId]);
          this.info.compilerProcessId = event.extra.processId;
        }
        break;
      }
      case 'watch-start':
        this.info.messages = {};
        break;
    }

    this.#startIdleTimeout(true);
  }

  // Handle log events, ensuring we are properly storing errors
  async #onLogEvent(event: CompilerLogEvent): Promise<void> {
    const messages = (this.info.messages ??= {});
    switch (event.phase) {
      case 'failure': {
        if (event.file) {
          this.#clearErrorsForFile(event.file);
        }
        messages[event.phase] = [event];
        break;
      }
      case 'reset':
        messages[event.phase] = [event];
        break;
      case 'error':
        (messages.error ??= []).push(event);
        break;
    }
    log.render(event);
  }

  /**
   * Process events
   */
  async processEvents(input: (signal: AbortSignal) => AsyncIterable<CompilerEvent>): Promise<void> {
    for await (const event of CommonUtil.restartableEvents(input, this.signal, this.isResetEvent, event => this.#handleResetEvent(event))) {
      this.#startIdleTimeout(true);
      switch (event.type) {
        case 'progress':
          await Log.onProgressEvent(event.payload);
          break;
        case 'change':
          this.#clearErrorsForFile(event.payload.file);
          break;
        case 'state':
          await this.#onStateEvent(event.payload);
          break;
        case 'log':
          await this.#onLogEvent(event.payload);
          break;
      }

      this.#emitEvent(event);
    }

    // Terminate, after letting all remaining events emit
    await this.close();

    log.debug('Finished processing events');
  }

  /**
   * Close server
   */
  async close(): Promise<void> {
    log.info('Closing down server');

    this.#clearIdleTimeout();

    // If we are in a place where progress exists
    if (this.info.state === 'compile-start') {
      const cancel: CompilerProgressEvent = { complete: true, idx: 0, total: 0, failures: 0, message: 'Complete', operation: 'compile' };
      await Log.onProgressEvent(cancel);
      this.#emitEvent({ type: 'progress', payload: cancel });
    }

    const closeListeners = (): void => {
      for (const listener of this.#listenersAll) {
        try {
          listener.end();
          listener.socket?.destroy();
        } catch {}
      }
      this.#listeners = {};
      this.#listenersAll.clear();
    };

    try {
      await new Promise((resolve, reject) => {
        CommonUtil.nonBlockingTimeout(2000).then(reject); // Wait 2s max
        this.#server.close(resolve);
        this.#emitEvent({ type: 'state', payload: { state: 'closed' } });
        CommonUtil.queueMacroTask().then(() => {
          closeListeners();
          this.#server.closeAllConnections();
          this.#shutdown.abort();
        });
      });
    } catch {
      // Timeout or other error
      // Force shutdown
      closeListeners();
      this.#server.closeAllConnections();
      await CompilerUtil.killProcesses([this.info.compilerProcessId]);
    }

    log.info('Closed down server');
  }

  /**
   * Start the server listening
   */
  async listen(): Promise<CompilerServer | undefined> {
    const running = (await this.#tryListen()) === 'ok';
    log.info(running ? 'Starting server' : 'Server already running under a different process', this.#url);
    return running ? this : undefined;
  }
}
