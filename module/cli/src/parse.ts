import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs as parseNodeArgs, type ParseArgsOptionsConfig } from 'node:util';

import { Runtime } from '@travetto/runtime';
import { type SchemaClassConfig, type SchemaFieldConfig, type SchemaInputConfig, ValidationResultError } from '@travetto/schema';

import { HELP_FLAG, type ParsedState } from './types.ts';

type ParsedInput = ParsedState['all'][number];

const RAW_SEPARATOR = '--';
const VALID_FLAG = /^-{1,2}[a-z]/i;
const CONFIG_PREFIX = '+=';
const SPACE = new Set([32, 7, 13, 10]);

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

  static readToken(text: string, start = 0): { next: number; value?: string } {
    const collected: number[] = [];
    let i = start;
    let done = false;
    let quote: number | undefined;
    let escaped = false;
    for (; i < text.length; i += 1) {
      const ch = text.charCodeAt(i);
      const space = SPACE.has(ch);
      if (escaped) {
        escaped = false;
        collected.push(ch);
      } else if (done && !space) {
        break;
      } else if (!quote && space) {
        done = true;
      } else {
        switch (ch) {
          case 92:
            /* Backslash */ escaped = true;
            break;
          case 39: /* Single quote */
          case 34 /* Double quote */:
            if (quote === ch) {
              // End quote
              quote = undefined;
            } else if (!quote) {
              quote = ch;
            } else {
              collected.push(ch);
            }
            break;
          default:
            collected.push(ch);
        }
      }
    }
    return { next: i, value: collected.length ? String.fromCharCode(...collected) : undefined };
  }

  /**
   * Get a user-specified module if present
   */
  static getSpecifiedModule(schema: SchemaClassConfig, args: string[]): string | undefined {
    const separatorIndex = args.includes(RAW_SEPARATOR) ? args.indexOf(RAW_SEPARATOR) : args.length;
    const input = Object.values(schema.fields).find(config => config.specifiers?.includes('module'));
    const envKey = input?.aliases?.filter(alias => alias.startsWith(ENV_PREFIX)).map(alias => alias.replace(ENV_PREFIX, ''))[0] ?? '';
    const flags = new Set(input?.aliases ?? []);
    const check = (key?: string, value?: string): string | undefined => (flags.has(key!) ? value : undefined);
    return args.reduce(
      (name, value, i, values) => (i < separatorIndex ? (check(values[i - 1], value) ?? check(...value.split('='))) : undefined) ?? name,
      process.env[envKey]
    );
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

    if (!(await fs.stat(file, { throwIfNoEntry: false }))) {
      throw new Error(`Missing flag file: ${key}, unable to proceed`);
    }

    const data = await fs.readFile(file, 'utf8');
    const args: string[] = [];
    let token: { next: number; value?: string } = { next: 0 };
    while (token.next < data.length) {
      token = this.readToken(data, token.next);
      if (token.value !== undefined) {
        args.push(token.value);
      }
    }
    return args;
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
      args.map(
        async (arg, i) =>
          await (arg.startsWith(CONFIG_PREFIX) && (i < separatorIndex || separatorIndex < 0) ? this.readFlagFile(arg, module) : arg)
      )
    ).then(expanded => expanded.flat());
  }

  /**
   * Parse inputs to command
   */
  static async parse(schema: SchemaClassConfig, inputs: string[]): Promise<ParsedState> {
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

    const output: ParsedInput[] = [];

    // Load env vars to front
    for (const field of Object.values(schema.fields)) {
      for (const envName of (field.aliases ?? []).filter(alias => alias.startsWith(ENV_PREFIX))) {
        const simple = envName.replace(ENV_PREFIX, '');
        if (simple in process.env) {
          const value: string = process.env[simple]!;
          if (field.array) {
            output.push(
              ...value.split(/\s*,\s*/g).map(item => ({ type: 'flag', fieldName: field.name, input: envName, value: item }) as const)
            );
          } else {
            output.push({ type: 'flag', fieldName: field.name, input: envName, value });
          }
        }
      }
    }

    const { tokens } = parseNodeArgs({
      args: inputs,
      options,
      strict: false,
      allowPositionals: true,
      allowNegative: true,
      tokens: true
    });

    let argumentIndex = 0;

    for (const token of tokens) {
      if (token.kind === 'option-terminator') {
        output.push(...inputs.slice(token.index + 1).map(input => ({ type: 'unknown', input }) as const));
        break;
      } else if (token.kind === 'option') {
        const field = optionToField.get(token.name);
        if (!field) {
          output.push({ type: 'unknown', input: token.inlineValue ? inputs[token.index] : token.rawName });
        } else if (isBoolFlag(field)) {
          if (token.inlineValue || token.value !== undefined) {
            throw new ValidationResultError([
              { source: 'flag', kind: 'type', path: field.name, message: `${token.rawName} is a boolean flag and does not accept a value` }
            ]);
          }
          output.push({
            type: 'flag',
            fieldName: field.name,
            input: token.rawName,
            array: field.array,
            value: !token.rawName.startsWith('--no-')
          });
        } else {
          if (token.value === undefined) {
            throw new ValidationResultError([
              { source: 'flag', kind: 'missing', path: field.name, message: `${token.rawName} requires a value` }
            ]);
          }
          output.push({
            type: 'flag',
            fieldName: field.name,
            input: token.rawName,
            array: field.array,
            value: token.value
          });
        }
      } else if (token.kind === 'positional') {
        const parameter = schema.methods.main?.parameters[argumentIndex];
        output.push({ type: 'arg', array: parameter?.array ?? false, input: token.value, index: argumentIndex });
        // Move argumentIndex along if not in a var arg situation
        if (!parameter?.array) {
          argumentIndex += 1;
        }
      }
    }

    // Store for later, if needed
    return {
      inputs,
      all: output,
      unknown: output.filter(input => input.type === 'unknown').map(input => input.input),
      flags: output.filter(input => input.type === 'flag')
    };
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
