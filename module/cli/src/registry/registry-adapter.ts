import type { ParseArgsOptionsConfig } from 'node:util';

import type { RegistryAdapter } from '@travetto/registry';
import { type Class, classConstruct } from '@travetto/runtime';
import { type SchemaFieldConfig, SchemaRegistryIndex } from '@travetto/schema';

import { CliParseUtil, ENV_PREFIX, isBoolFlag } from '../parse.ts';
import type { CliCommandConfig, CliCommandShape } from '../types.ts';

const CLI_FILE_REGEX = /\/cli[.](?<name>.{0,100}?)([.][jt]sx?)?$/;

const getName = (name: string): string => (name.match(CLI_FILE_REGEX)?.groups?.name ?? name).replaceAll('_', ':');
const stripDashes = (flag?: string): string | undefined => flag?.replace(/^-+/, '');

function combineClasses(base: CliCommandConfig, ...configs: Partial<CliCommandConfig>[]): CliCommandConfig {
  for (const config of configs) {
    base.runTarget = config.runTarget ?? base.runTarget;
    if (config.preMain) {
      base.preMain = [...(base.preMain ?? []), ...(config.preMain ?? [])];
    }
  }
  return base;
}

export class CliCommandRegistryAdapter implements RegistryAdapter<CliCommandConfig> {
  #cls: Class;
  #config: CliCommandConfig;

  constructor(cls: Class) {
    this.#cls = cls;
  }

  finalize(parent?: CliCommandConfig): void {
    this.#config.name ||= getName(SchemaRegistryIndex.resolveImport(this.#cls));
    // Add help command
    const schema = SchemaRegistryIndex.getConfig(this.#cls);
    const used = new Set(
      Object.values(schema.fields)
        .flatMap(field => field.aliases ?? [])
        .filter(alias => !alias.startsWith(ENV_PREFIX))
        .map(stripDashes)
    );
    const assigned = new Map<string, string>();
    const options: ParseArgsOptionsConfig = {};
    const optionToField = new Map<string, SchemaFieldConfig>();
    const registerAlias = (aliases: string[], alias: string, fieldName: string): void => {
      const existing = assigned.get(alias);
      if (existing !== undefined && existing !== fieldName) {
        throw new Error(
          `Conflicting CLI flag '${alias}' on ${this.#config.name}: already assigned to '${existing}', cannot assign to '${fieldName}'`
        );
      }
      assigned.set(alias, fieldName);
      aliases.push(alias);
    };

    for (const field of Object.values(schema.fields)) {
      const fieldName = field.name;
      const { long: longAliases, short: shortAliases, raw: rawAliases, env: envAliases } = CliParseUtil.parseAliases(field.aliases ?? []);

      for (const rawShort of shortAliases) {
        const candidate = stripDashes(rawShort);
        if (candidate && candidate.length > 1) {
          throw new Error(
            `Invalid short flag '-${candidate}' on ${this.#config.name} (${fieldName}): short flags must be a single character`
          );
        }
      }

      let short = stripDashes(shortAliases?.[0]) ?? rawAliases.find(alias => alias.length <= 2);
      if (short !== undefined && short.length > 1) {
        throw new Error(`Invalid short flag '-${short}' on ${this.#config.name} (${fieldName}): short flags must be a single character`);
      }

      const long = stripDashes(longAliases?.[0]) ?? rawAliases.find(alias => alias.length >= 3) ?? fieldName;
      const aliases: string[] = (field.aliases = [...envAliases]);

      if (short === undefined) {
        const candidate = fieldName.at(0);
        if (candidate && !used.has(candidate)) {
          short = candidate;
          registerAlias(aliases, `-${short}`, fieldName);
          used.add(short);
        }
      } else {
        registerAlias(aliases, `-${short}`, fieldName);
      }

      registerAlias(aliases, `--${long}`, fieldName);

      if (field.type === Boolean) {
        registerAlias(aliases, `--no-${long}`, fieldName);
      }

      const isBoolean = isBoolFlag(field);
      const longNames = longAliases
        .filter(alias => !(isBoolean && alias.startsWith('--no-')))
        .map(alias => stripDashes(alias)!)
        .filter(alias => !!alias);
      if (!longNames.includes(long)) {
        longNames.unshift(long);
      }

      const shortOption = short && short.length === 1 ? short : undefined;
      longNames.forEach((optionName, index) => {
        options[optionName] = {
          type: isBoolean ? 'boolean' : 'string',
          ...(field.array ? { multiple: true } : {}),
          ...(index === 0 && shortOption ? { short: shortOption } : {})
        };
        optionToField.set(optionName, field);
      });
    }

    this.#config.parseConfig = { options, optionToField };

    if (parent) {
      this.#config.preMain = [...this.#config.preMain, ...(parent?.preMain ?? [])];
    }

    // Sort
    this.#config.preMain = this.#config.preMain.toSorted((left, right) => left.priority - right.priority);
  }

  get(): CliCommandConfig {
    return this.#config;
  }

  /**
   * Registers a cli command
   */
  register(...configs: Partial<CliCommandConfig>[]): CliCommandConfig {
    this.#config ??= { cls: this.#cls, name: '', preMain: [], runTarget: false };
    if (!this.#config.name && SchemaRegistryIndex.has(this.#cls)) {
      const schema = SchemaRegistryIndex.getConfig(this.#cls);
      if (schema.module && schema.relativePath) {
        this.#config.name = getName(SchemaRegistryIndex.resolveImport(this.#cls));
      }
    }
    return combineClasses(this.#config, ...configs);
  }

  /**
   * Get instance of the command
   */
  getInstance(): CliCommandShape {
    return classConstruct(this.#cls);
  }
}
