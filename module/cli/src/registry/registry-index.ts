import { Registry, type RegistryAdapter, type RegistryIndex, RegistryIndexStore } from '@travetto/registry';
import { type Any, type Class, getConstructor, getParentClass, isManagedClass, Runtime, RuntimeIndex } from '@travetto/runtime';
import { type SchemaClassConfig, SchemaRegistryIndex } from '@travetto/schema';

import type { CliCommandConfig, CliCommandShape, PreMainHandler } from '../types.ts';
import { CliCommandRegistryAdapter } from './registry-adapter.ts';

const CLI_FILE_REGEX = /\/cli[.](?<name>.{0,100}?)([.][jt]sx?)?$/;
const getName = (field: string): string => (field.match(CLI_FILE_REGEX)?.groups?.name ?? field).replaceAll('_', ':');

type CliCommandLoadResult = { command: string; config: CliCommandConfig; instance: CliCommandShape; schema: SchemaClassConfig };

export const UNKNOWN_COMMAND = Symbol();

export class CliCommandRegistryIndex implements RegistryIndex {
  static #instance = Registry.registerIndex(this);

  static getForRegister(cls: Class): RegistryAdapter<CliCommandConfig> {
    return this.#instance.store.getForRegister(cls);
  }

  static get(cls: Class): CliCommandConfig {
    if (!this.#instance.store.finalized(cls)) {
      Registry.process([cls]);
    }
    return this.#instance.store.get(cls).get();
  }

  static load(names?: string[]): Promise<CliCommandLoadResult[]> {
    return this.#instance.load(names);
  }

  static registerPreMain<T = Any>(cls: Class, priority: number, handler: PreMainHandler<T>['handler']): void {
    CliCommandRegistryIndex.getForRegister(cls).register({ preMain: [{ handler, priority }] });
  }

  #fileMapping: Map<string, string>;
  #instanceMapping: Map<string, CliCommandShape> = new Map();

  store = new RegistryIndexStore(CliCommandRegistryAdapter);

  /** @private */ constructor(source: unknown) {
    Registry.validateConstructor(source);
  }

  /**
   * Get list of all commands available
   */
  get #commandMapping(): Map<string, string> {
    if (!this.#fileMapping) {
      const all = new Map<string, string>();
      const isMonoRoot = Runtime.workspace.mono && !Runtime.main.folder;
      for (const entry of RuntimeIndex.find({
        module: module =>
          (!Runtime.production || module.production) && (!isMonoRoot || !module.internal || module.name === Runtime.main.name),
        folder: folder => folder === 'support',
        file: file => file.role === 'std' && CLI_FILE_REGEX.test(file.moduleFile)
      })) {
        all.set(getName(entry.moduleFile), entry.import);
      }
      this.#fileMapping = all;
    }
    return this.#fileMapping;
  }

  /**
   * Import command into an instance
   */
  async #getInstance(name: string): Promise<CliCommandShape> {
    if (!this.hasCommand(name)) {
      throw UNKNOWN_COMMAND;
    }

    if (this.#instanceMapping.has(name)) {
      return this.#instanceMapping.get(name)!;
    }

    const found = this.#commandMapping.get(name)!;
    const exported = Object.values(await Runtime.importFrom<Record<string, Class>>(found)).filter(isManagedClass);
    const filtered = exported.reduce<Class[]>((classes, cls) => {
      const parent = getParentClass(cls);
      if (parent && !classes.includes(parent)) {
        classes.push(parent);
      }
      classes.push(cls);
      return classes;
    }, []);

    const uninitialized = filtered.filter(cls => !this.store.finalized(cls));

    // Initialize any uninitialized commands
    if (uninitialized.length) {
      // Ensure processed
      Registry.process(uninitialized);
    }

    for (const cls of exported) {
      const config = this.store.getOptional(cls);
      if (!config) {
        continue;
      }
      const result = config.getInstance();
      this.#instanceMapping.set(name, result);
      return result;
    }
    throw UNKNOWN_COMMAND;
  }

  hasCommand(name: string): boolean {
    return this.#commandMapping.has(name);
  }

  async load(names?: string[]): Promise<CliCommandLoadResult[]> {
    const keys = names ?? [...this.#commandMapping.keys()];

    const list = await Promise.all(
      keys.map(async key => {
        const instance = await this.#getInstance(key);
        const config = this.store.get(getConstructor(instance)).get();
        const schema = SchemaRegistryIndex.getConfig(getConstructor(instance));
        return { command: key, instance, config, schema };
      })
    );

    return list.sort((a, b) => a.command.localeCompare(b.command));
  }
}
