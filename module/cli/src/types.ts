import type { ParseArgsOptionsConfig } from 'node:util';

import type { Any, Class, UnknownRecord } from '@travetto/runtime';
import type { SchemaFieldConfig } from '@travetto/schema';

export const HELP_FLAG = '--help';

type OrProm<T> = T | Promise<T>;

export type ParsedState = {
  inputs: string[];
  values: UnknownRecord;
  positionals: string[];
  unknown: string[];
};

/**
 * CLI Command Contract
 * @concrete
 */
export interface CliCommandShape {
  /**
   * Action target of the command
   */
  main(...args: unknown[]): OrProm<undefined | void>;
  /**
   * Run before main runs
   */
  finalize?(help?: boolean): OrProm<void>;
  /**
   * Extra help
   */
  help?(): OrProm<string[]>;
}

export type PreMainHandler<T extends Any = Any> = { priority: number; handler: (cmd: T) => Any };

export interface CliParseConfig {
  options: ParseArgsOptionsConfig;
  optionToField: Map<string, SchemaFieldConfig>;
}

/**
 * CLI Command schema shape
 */
export interface CliCommandConfig {
  cls: Class<CliCommandShape>;
  name: string;
  runTarget?: boolean;
  preMain: PreMainHandler[];
  parseConfig?: CliParseConfig;
}
