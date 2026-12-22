import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs as parseNodeArgs, type ParseArgsOptionsConfig } from 'node:util';

import { Runtime, type UnknownRecord } from '@travetto/runtime';
import { type SchemaClassConfig, type SchemaFieldConfig, type SchemaInputConfig, ValidationResultError } from '@travetto/schema';

import { HELP_FLAG, type ParsedState } from './types.ts';

const RAW_SEPARATOR = '--';
const VALID_FLAG = /^-{1,2}[a-z]/i;
const CONFIG_PREFIX = '+=';
const WHITESPACE = new Set([32, 9, 13, 10]);

export const ENV_PREFIX = 'env.';
export const isBoolFlag = (value?: SchemaInputConfig): boolean => value?.type === Boolean && !value.array;

export type AliasesParseResult = Record<'long' | 'short' | 'raw' | 'env', string[]>;

const STATE_SYMBOL = Symbol();

/**
 * Parsing support for the cli
 */
export class CliParseUtil {
  static toEnvField(key: string): string {
    return key.startsWith(ENV_PREFIX) ? key : `${ENV_PREFIX}${key}`;
  }

  /**
   * Tokenize shell-style flag file content into individual arguments
   */
  static tokenize(text: string): string[] {
    const tokens: string[] = [];
    let current = '';
    let quote: number | undefined;
    let escaped = false;
    let hasToken = false;

    for (let index = 0; index < text.length; index += 1) {
      const code = text.charCodeAt(index);
      if (escaped) {
        current += text[index];
        escaped = false;
        hasToken = true;
      } else if (code === 92 /* backslash */) {
        escaped = true;
        hasToken = true;
      } else if (quote === code) {
        quote = undefined;
      } else if (quote === undefined && (code === 39 /* single quote */ || code === 34 /* double quote */)) {
        quote = code;
        hasToken = true;
      } else if (quote === undefined && WHITESPACE.has(code)) {
        if (hasToken) {
          tokens.push(current);
          current = '';
          hasToken = false;
        }
      } else {
        current += text[index];
        hasToken = true;
      }
    }

    if (hasToken) {
      tokens.push(current);
    }
    return tokens;
  }

  /**
   * Get a user-specified module if present
   */
  static getSpecifiedModule(schema: SchemaClassConfig, args: string[]): string | undefined {
    const input = Object.values(schema.fields).find(config => config.specifiers?.includes('module'));
    if (!input) {
      return undefined;
    }
    const envKey = input.aliases?.find(alias => alias.startsWith(ENV_PREFIX))?.slice(ENV_PREFIX.length) ?? '';
    const { long: longAliases, short: shortAliases } = this.parseAliases(input.aliases ?? []);
    const short = shortAliases.map(alias => alias.replace(/^-+/, '')).find(alias => alias.length === 1);
    const longName = longAliases[0]?.replace(/^--/, '') ?? input.name;
    const separatorIndex = args.indexOf(RAW_SEPARATOR);
    const parseInputs = separatorIndex >= 0 ? args.slice(0, separatorIndex) : args;
    const { values } = parseNodeArgs({
      args: parseInputs,
      options: { [longName]: { type: 'string', ...(short ? { short } : {}) } },
      strict: false,
      allowPositionals: true
    });
    const value = values[longName];
    return typeof value === 'string' ? value : process.env[envKey];
  }

  /**
   * Read configuration file given flag
   */
  static async readFlagFile(flag: string, module?: string): Promise<string[]> {
    const key = flag.replace(CONFIG_PREFIX, '');
    const overrides = { '@': module ?? Runtime.main.name };

    // We have a file
    const relativePath = (key.includes('/') ? key : `@#support/pack.${key}.flags`).replace(
      /^(@[^#]*)#(.*)$/,
      (_, imp, rest) => `${Runtime.modulePath(imp, overrides)}/${rest}`
    );

    const file = path.resolve(relativePath);
    let data: string;
    try {
      data = await fs.readFile(file, 'utf8');
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
        throw new Error(`Missing flag file: ${key}, unable to proceed`);
      }
      throw error;
    }
    return this.tokenize(data);
  }

  /**
   * Parse args to extract command from argv along with other params.  Will skip
   * argv[0] and argv[1] if equal to process.argv[0:2]
   */
  static getArgs(argv: string[]): { cmd?: string; args: string[]; help?: boolean } {
    let offset = 0;
    if (argv[0] === process.argv[0] && argv[1] === process.argv[1]) {
      offset = 2;
    }
    const out = argv.slice(offset);
    const max = out.includes(RAW_SEPARATOR) ? out.indexOf(RAW_SEPARATOR) : out.length;
    const valid = out.slice(0, max);
    const cmd = valid.length > 0 && !valid[0].startsWith('-') ? valid[0] : undefined;
    const help = valid.includes(HELP_FLAG);
    const args = out.slice(cmd ? 1 : 0);
    const result = { cmd, args, help };
    return result;
  }

  /**
   * Expand flag arguments into full argument list
   */
  static async expandArgs(schema: SchemaClassConfig, args: string[]): Promise<string[]> {
    const separatorIndex = args.includes(RAW_SEPARATOR) ? args.indexOf(RAW_SEPARATOR) : args.length;
    const module = this.getSpecifiedModule(schema, args);
    return Promise.all(
      args.map(async (arg, i) => (arg.startsWith(CONFIG_PREFIX) && i < separatorIndex ? this.readFlagFile(arg, module) : arg))
    ).then(expanded => expanded.flat());
  }

  /**
   * Build node:util parseArgs options and field lookup map from a command schema
   */
  static buildParseArgsConfig(schema: SchemaClassConfig): {
    options: ParseArgsOptionsConfig;
    optionToField: Map<string, SchemaFieldConfig>;
  } {
    const options: ParseArgsOptionsConfig = {};
    const optionToField = new Map<string, SchemaFieldConfig>();

    for (const field of Object.values(schema.fields)) {
      const { long: longAliases, short: shortAliases } = CliParseUtil.parseAliases(field.aliases ?? []);
      const isBoolean = isBoolFlag(field);
      const short = shortAliases.map(alias => alias.replace(/^-+/, '')).find(alias => alias.length === 1);
      const longNames = longAliases.filter(alias => !(isBoolean && alias.startsWith('--no-'))).map(alias => alias.replace(/^--/, ''));

      if (longNames.length === 0) {
        longNames.push(field.name);
      }

      longNames.forEach((optionName, index) => {
        options[optionName] = {
          type: isBoolean ? 'boolean' : 'string',
          ...(field.array ? { multiple: true } : {}),
          ...(index === 0 && short ? { short } : {})
        };
        optionToField.set(optionName, field);
      });
    }

    return { options, optionToField };
  }

  /**
   * Parse inputs to command
   */
  static async parse(schema: SchemaClassConfig, inputs: string[]): Promise<ParsedState> {
    const { options, optionToField } = this.buildParseArgsConfig(schema);

    const values: UnknownRecord = {};

    // Load env vars first so CLI flags override them
    for (const field of Object.values(schema.fields)) {
      for (const envName of (field.aliases ?? []).filter(alias => alias.startsWith(ENV_PREFIX))) {
        const simple = envName.replace(ENV_PREFIX, '');
        if (simple in process.env) {
          const value: string = process.env[simple]!;
          values[field.name] = field.array ? value.split(/\s*,\s*/g) : value;
        }
      }
    }

    const separatorIndex = inputs.indexOf(RAW_SEPARATOR);
    const parseInputs = separatorIndex >= 0 ? inputs.slice(0, separatorIndex) : inputs;
    const rawArgs = separatorIndex >= 0 ? inputs.slice(separatorIndex + 1) : [];

    const { values: parsedValues, positionals } = parseNodeArgs({
      args: parseInputs,
      options,
      strict: false,
      allowPositionals: true,
      allowNegative: true
    });

    const unknown: string[] = [];
    for (const [key, value] of Object.entries(parsedValues)) {
      const field = optionToField.get(key);
      if (!field) {
        const prefix = key.length === 1 ? '-' : '--';
        unknown.push(typeof value === 'string' ? `${prefix}${key}=${value}` : `${prefix}${key}`);
      } else if (isBoolFlag(field)) {
        if (typeof value !== 'boolean') {
          throw new ValidationResultError([
            { source: 'flag', kind: 'type', path: field.name, message: `--${key} is a boolean flag and does not accept a value` }
          ]);
        }
        values[field.name] = value;
      } else if (value === true || (Array.isArray(value) && value.some(item => typeof item !== 'string'))) {
        throw new ValidationResultError([{ source: 'flag', kind: 'missing', path: field.name, message: `--${key} requires a value` }]);
      } else if (value !== undefined) {
        values[field.name] = value;
      }
    }

    unknown.push(...rawArgs);

    return { inputs, values, positionals, unknown };
  }

  /**
   * Parse aliases into categories for registration
   */
  static parseAliases(aliases: string[]): AliasesParseResult {
    return aliases.reduce<AliasesParseResult>(
      (result, alias) => {
        if (VALID_FLAG.test(alias)) {
          if (alias.startsWith('--')) {
            result.long.push(alias);
          } else {
            result.short.push(alias);
          }
        } else if (alias.startsWith(ENV_PREFIX)) {
          result.env.push(alias);
        } else {
          result.raw.push(alias);
        }
        return result;
      },
      { long: [], short: [], raw: [], env: [] }
    );
  }

  /**
   * Build aliases for a schema config
   */
  static buildAliases(
    config: { full?: string; short?: string; envVars?: string[] },
    ...extraEnvVars: string[]
  ): Partial<SchemaFieldConfig> {
    const envVars = [...(config.envVars ?? []), ...extraEnvVars];
    return {
      aliases: [
        ...(config.full ? [config.full.startsWith('-') ? config.full : `--${config.full}`] : []),
        ...(config.short ? [config.short.startsWith('-') ? config.short : `-${config.short}`] : []),
        ...(envVars.length ? envVars.map(CliParseUtil.toEnvField) : [])
      ]
    };
  }

  /**
   * Get the state from an object
   */
  static getState<T extends object>(item: T): ParsedState | undefined {
    const local: T & { [STATE_SYMBOL]?: ParsedState } = item;
    return local[STATE_SYMBOL];
  }

  /**
   * Set the state
   */
  static setState<T extends object>(item: T, state: ParsedState): void {
    const local: T & { [STATE_SYMBOL]?: ParsedState } = item;
    local[STATE_SYMBOL] = state;
  }
}
