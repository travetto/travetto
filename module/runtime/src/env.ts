import type { ManifestModuleRole } from '@travetto/manifest';

import type { LogInput } from './console.ts';
import type { TimeSpan } from './time.ts';
import { castKey, castTo } from './types.ts';

const IS_TRUE = /^(true|yes|on|1)$/i;
const IS_FALSE = /^(false|no|off|0)$/i;

export type Role = Exclude<ManifestModuleRole, 'compile'>;

export interface EnvData {
  /**
   * The node environment we are running in
   * @default development
   */
  NODE_ENV: 'development' | 'production';
  /**
   * Outputs all console.debug messages, defaults to off
   */
  DEBUG: boolean | string;
  /**
   * The role we are running as, allows access to additional files from the manifest during runtime.
   */
  TRV_ROLE: Role;
  /**
   * The folders to use for resource lookup
   */
  TRV_RESOURCES: string[];
  /**
   * Resource path overrides
   * @private
   */
  TRV_RESOURCE_OVERRIDES: Record<string, string>;
  /**
   * The max time to wait for shutdown to finish after initial SIGINT,
   * @default 2s
   */
  TRV_SHUTDOWN_WAIT: TimeSpan | number;
  /**
   * The desired runtime module
   */
  TRV_MODULE: string;
  /**
   * The location of the manifest file
   * @default undefined
   */
  TRV_MANIFEST: string;
  /**
   * Minimum log level across runtime console, @travetto/log, and terminal progress output
   * @default info
   */
  TRV_LOG_LEVEL: LogInput;
  /**
   * Determines whether or not to augment console log information
   * @default false
   */
  TRV_LOG_PLAIN: boolean;
  /**
   * Determines if we should log time when logging,
   * @default ms
   */
  TRV_LOG_TIME: false | 'ms' | 's';
  /**
   * Configuration profiles
   */
  TRV_PROFILES: string[];
  /**
   * Automatically run `trvc -b` before executing `trv` (defaults to `true` in CI and for `pack`, `pack:*`, `lint`, `lint:*`, and `test`; set `false` to opt out). Set to `false` for child processes after building.
   * @default false
   */
  TRV_AUTO_BUILD: boolean;
}

export class EnvProp<T> {
  readonly key: string;
  constructor(key: string) {
    this.key = key;
  }

  /** Set value according to type */
  set(value: T | undefined | null): void {
    if (value === undefined || value === null) {
      delete process.env[this.key];
    } else {
      process.env[this.key] = Array.isArray(value) ? `${value.join(',')}` : `${value}`;
    }
  }

  /** Remove value */
  clear(): void {
    this.set(null);
  }

  /** Export value */
  export(value?: T | undefined | null): Record<string, string> {
    let out: string;
    // biome-ignore lint/complexity/noArguments: We want to use arguments here to detect if nothing was truly passed
    if (arguments.length === 0) {
      // If nothing passed in
      out = `${this.value}`;
    } else if (value === undefined || value === null) {
      out = '';
    } else if (Array.isArray(value)) {
      out = value.join(',');
    } else if (typeof value === 'object') {
      out = Object.entries(value)
        .map(([key, keyValue]) => `${key}=${keyValue}`)
        .join(',');
    } else {
      out = `${value}`;
    }
    return { [this.key]: out };
  }

  /** Read value as string */
  get value(): string | undefined {
    return process.env[this.key] || undefined;
  }

  /** Read value as list */
  get list(): string[] | undefined {
    const value = this.value;
    return value === undefined || value === ''
      ? undefined
      : value
          .split(/[, ]+/g)
          .map(item => item.trim())
          .filter(item => !!item);
  }

  /** Read value as object */
  get object(): Record<string, string> | undefined {
    const items = this.list;
    return items ? Object.fromEntries(items.map(item => item.split(/[:=]/g))) : undefined;
  }

  /** Add values to list */
  add(...items: string[]): void {
    process.env[this.key] = [...new Set([...(this.list ?? []), ...items])].join(',');
  }

  /** Read value as int  */
  get int(): number | undefined {
    const parsed = parseInt(this.value ?? '', 10);
    return Number.isNaN(parsed) ? undefined : parsed;
  }

  /** Read value as boolean */
  get bool(): boolean | undefined {
    const value = this.value;
    return value === undefined || value === '' ? undefined : IS_TRUE.test(value);
  }

  /** Determine if the underlying value is truthy */
  get isTrue(): boolean {
    return IS_TRUE.test(this.value ?? '');
  }

  /** Determine if the underlying value is falsy */
  get isFalse(): boolean {
    return IS_FALSE.test(this.value ?? '');
  }

  /** Determine if the underlying value is set */
  get isSet(): boolean {
    const value = this.value;
    return value !== undefined && value !== '';
  }
}

type EnvDataCombinedType = {
  [K in keyof EnvData]: Pick<
    EnvProp<EnvData[K]>,
    | 'key'
    | 'export'
    | 'value'
    | 'set'
    | 'clear'
    | 'isSet'
    | (EnvData[K] extends unknown[] ? 'list' | 'add' : never)
    | (Extract<EnvData[K], object> extends never ? never : 'object')
    | (Extract<EnvData[K], number> extends never ? never : 'int')
    | (Extract<EnvData[K], boolean> extends never ? never : 'bool' | 'isTrue' | 'isFalse')
  >;
};

function delegate<T extends object>(base: T): EnvDataCombinedType & T {
  return new Proxy(castTo(base), {
    get(target, property): unknown {
      return typeof property !== 'string'
        ? undefined
        : property in base
          ? base[castKey(property)]
          : (target[castKey<typeof target>(property)] ??= castTo(new EnvProp(property)));
    }
  });
}

/** Basic utils for reading known environment variables */
export const Env = delegate({});
