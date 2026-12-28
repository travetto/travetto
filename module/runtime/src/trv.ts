import type { ManifestModuleRole } from '@travetto/manifest';

import type { LogInput } from './console.ts';
import type { TimeSpan } from './time.ts';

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
