import util from 'node:util';

import debug from 'debug';

import { RuntimeIndex } from './manifest-index.ts';

export type LogLevel = 'info' | 'warn' | 'debug' | 'error';
export type LogInput = LogLevel | 'none';

/**
 * @concrete
 */
export interface ConsoleEvent {
  /** Time of event */
  timestamp: Date;
  /** The level of the console event */
  level: LogLevel;
  /** The line number the console event was triggered from */
  line: number;
  /** The module name for the source file */
  module: string;
  /** The module path  for the source file*/
  modulePath: string;
  /** The computed scope for the console. statement.  */
  scope?: string;
  /** Arguments passed to the console call*/
  args: unknown[];
}

/**
 * @concrete
 */
export interface ConsoleListener {
  log(event: ConsoleEvent): void;
}

const DEBUG_HANDLE = { formatArgs: debug.formatArgs, log: debug.log };
const LOG_LEVEL_PRIORITY = { debug: 1, info: 2, warn: 3, error: 4, none: 5 } as const;

function parseLogLevel(value: string): LogInput {
  return value in LOG_LEVEL_PRIORITY ? (value as LogInput) : 'info';
}

/**
 * Provides a general abstraction against the console.* methods to allow for easier capture and redirection.
 *
 * The transpiler will replace all console.* calls in the typescript files for the framework and those provided by the user.
 * Any console.log statements elsewhere will not be affected.
 *
 * @alias ConsoleManager
 */
class $ConsoleManager implements ConsoleListener {
  /**
   * The current listener
   */
  #listener: ConsoleListener;

  /**
   * Allowed debug modules when DEBUG=... is set
   */
  #debugModules?: Set<string>;

  /**
   * Minimum active log level
   */
  #level: LogInput;

  constructor(listener: ConsoleListener) {
    this.#level = parseLogLevel((process.env.TRV_LOG_LEVEL ?? 'info').toLowerCase());
    this.set(listener);
    this.enhanceDebug(true);
    util.inspect.defaultOptions.depth = Math.max(util.inspect.defaultOptions.depth ?? 0, 4);
  }

  get level(): LogInput {
    return this.#level;
  }

  set level(value: LogInput) {
    this.#level = value;
  }

  /**
   * Check whether a console event should be forwarded under the active level and debug module filter
   */
  #shouldLog(event: ConsoleEvent): boolean {
    if (event.level === 'debug') {
      if (this.#level === 'debug') {
        return !this.#debugModules || this.#debugModules.has(event.module);
      }
      return this.#level === 'info' && !!this.#debugModules?.has(event.module);
    }
    return LOG_LEVEL_PRIORITY[event.level] >= LOG_LEVEL_PRIORITY[this.#level];
  }

  /**
   * Enable/disable enhanced debugging
   */
  enhanceDebug(active: boolean): void {
    if (active) {
      debug.formatArgs = function (args: string[]): void {
        args.unshift(this.namespace);
        args.push(debug.humanize(this.diff));
      };
      debug.log = (modulePath, ...args: string[]): void =>
        this.log({
          level: 'debug',
          module: '@npm:debug',
          modulePath,
          args: [util.format(...args)],
          line: 0,
          timestamp: new Date()
        });
    } else {
      debug.formatArgs = DEBUG_HANDLE.formatArgs;
      debug.log = DEBUG_HANDLE.log;
    }
  }

  /**
   * Set logging debug level
   */
  debug(value: false | string): void {
    if (value !== false) {
      const active = RuntimeIndex.getModuleList('workspace', value);
      active.add('@npm:debug');
      this.#debugModules = active;
    } else {
      this.#debugModules = undefined;
    }
  }

  /**
   * Handle direct call in lieu of the console.* commands
   */
  log(event: ConsoleEvent & { import?: [string, string] }): void {
    const result = {
      ...event,
      timestamp: new Date(),
      module: event.module ?? event.import?.[0],
      modulePath: event.modulePath ?? event.import?.[1]
    };

    if (this.#shouldLog(result)) {
      this.#listener.log(result);
    }
  }

  /**
   * Set a new console listener
   */
  set(cons: ConsoleListener): void {
    this.#listener = cons;
  }

  /**
   * Get the listener
   */
  get(): ConsoleListener {
    return this.#listener;
  }
}

export const ConsoleManager = new $ConsoleManager({
  log(event): void {
    console![event.level](...event.args);
  }
});
export const log = ConsoleManager.log.bind(ConsoleManager);
