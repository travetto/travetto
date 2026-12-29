import { type RegistrationMethods, Registry, type RegistryIndex, RegistryIndexStore } from '@travetto/registry';
import { type Class, castKey, castTo, classConstruct, getParentClass, RuntimeError } from '@travetto/runtime';

import { type SchemaDiscriminatedInfo, SchemaRegistryAdapter } from './registry-adapter.ts';
import type { SchemaClassConfig, SchemaFieldConfig } from './types.ts';

/**
 * Schema registry index for managing schema configurations across classes
 */
export class SchemaRegistryIndex implements RegistryIndex {
  static #instance = Registry.registerIndex(SchemaRegistryIndex);

  static getForRegister(cls: Class, allowFinalized = false): SchemaRegistryAdapter {
    return this.#instance.store.getForRegister(cls, allowFinalized);
  }

  static getConfig(cls: Class): SchemaClassConfig {
    return this.#instance.store.get(cls).get();
  }

  static getDiscriminatedConfig<T>(cls: Class<T>): SchemaDiscriminatedInfo | undefined {
    return this.#instance.store.get(cls).getDiscriminatedConfig();
  }

  static getNestedFieldConfig(cls: Class, field: string | string[]): SchemaFieldConfig | undefined {
    return this.#instance.getNestedFieldConfig(cls, field);
  }

  static has(cls?: Class | Function): cls is Class {
    return !!cls && this.#instance.store.has(castTo(cls));
  }

  static getDiscriminatedTypes(cls: Class): string[] | undefined {
    return this.#instance.getDiscriminatedTypes(cls);
  }

  static resolveInstanceType<T>(cls: Class<T>, item: T): Class {
    return this.#instance.resolveInstanceType(cls, item);
  }

  static visitFields<T>(cls: Class<T>, onField: (field: SchemaFieldConfig, path: SchemaFieldConfig[]) => void): void {
    this.#instance.visitFields(cls, onField);
  }

  static getDiscriminatedClasses(cls: Class): Class[] {
    return this.#instance.getDiscriminatedClasses(cls);
  }

  static getBaseClass(cls: Class): Class {
    return this.#instance.getBaseClass(cls);
  }

  static get(cls: Class): Omit<SchemaRegistryAdapter, RegistrationMethods> {
    return this.#instance.store.get(cls);
  }

  static resolveImport(cls: Class): string {
    const { module, relativePath } = this.#instance.store.get(cls).get();
    return `${module}/${relativePath}`;
  }

  static toClassId(cls: Class | Function): string {
    return this.#instance.getClassId(cls);
  }

  static getOptional(cls: Class): Omit<SchemaRegistryAdapter, RegistrationMethods> | undefined {
    return this.#instance.store.getOptional(cls);
  }

  static getClasses(): Class[] {
    return this.#instance.store.getClasses();
  }

  store = new RegistryIndexStore(SchemaRegistryAdapter);
  #baseSchema = new Map<Class, Class>();
  #byDiscriminatedTypes = new Map<Class, Map<string, Class>>();
  #fieldConfigs = new Map<Class, Map<string, SchemaFieldConfig | undefined>>();

  /** @private */ constructor(source: unknown) {
    Registry.validateConstructor(source);
  }

  /**
   * Register discriminated types for a class
   */
  #registerDiscriminatedTypes(cls: Class): void {
    // Mark as subtype
    const config = this.getClassConfig(cls);
    if (!config.discriminatedType) {
      return;
    }
    const base = this.getBaseClass(cls);
    this.#byDiscriminatedTypes.getOrInsert(base, new Map()).set(config.discriminatedType, cls);
  }

  beforeChangeSetComplete(): void {
    // Rebuild indices after every "process" batch
    this.#byDiscriminatedTypes.clear();
    this.#fieldConfigs.clear();
    for (const cls of this.store.getClasses()) {
      this.#registerDiscriminatedTypes(cls);
    }
  }

  getClassId(cls: Class | Function): string {
    return this.store.getOptional(castTo(cls))?.getClassId() ?? cls.name;
  }

  /**
   * Resolve a dotted field path to the specific leaf SchemaFieldConfig
   * @param cls The root class
   * @param field The field path (either dotted string or array of segments)
   */
  getNestedFieldConfig(cls: Class, field: string | string[]): SchemaFieldConfig | undefined {
    if (!this.store.has(cls)) {
      return undefined;
    }
    const pathKey = Array.isArray(field) ? field.join('.') : field;
    return this.#fieldConfigs.getOrInsert(cls, new Map()).getOrInsertComputed(pathKey, () => {
      const segments = Array.isArray(field) ? field : field.split('.');
      let currentClass: Class | undefined = cls;
      let fieldConfiguration: SchemaFieldConfig | undefined;

      for (const segment of segments) {
        if (!currentClass || !this.store.has(currentClass)) {
          return undefined;
        }
        fieldConfiguration = this.getClassConfig(currentClass).fields[segment];
        currentClass = SchemaRegistryIndex.has(fieldConfiguration?.type) ? fieldConfiguration.type : undefined;
      }

      return fieldConfiguration;
    });
  }

  getClassConfig(cls: Class): SchemaClassConfig {
    return this.store.get(cls).get();
  }

  /**
   * Find base schema class for a given class
   */
  getBaseClass(cls: Class): Class {
    return this.#baseSchema.getOrInsertComputed(cls, () => {
      let config = this.getClassConfig(cls);
      let parent: Class | undefined = cls;
      while (parent && config.discriminatedType && !config.discriminatedBase) {
        parent = getParentClass(parent);
        if (parent) {
          config = this.store.getOptional(parent)?.get() ?? config;
        }
      }
      return config.class;
    });
  }

  /**
   * Find the resolved type for a given instance
   * @param cls Class for instance
   * @param item Actual instance
   */
  resolveInstanceType<T>(cls: Class<T>, item: T): Class {
    if (!this.store.has(cls)) {
      throw new RuntimeError(`Unknown type: ${cls.name}`);
    }
    const { discriminatedField, discriminatedType, class: targetClass } = this.store.get(cls).get();
    if (!discriminatedField) {
      return targetClass;
    } else {
      const base = this.getBaseClass(targetClass);
      const map = this.#byDiscriminatedTypes.get(base);
      const type = castTo<string>(item[castKey<T>(discriminatedField)]) ?? discriminatedType;
      if (!type) {
        throw new RuntimeError(`Unable to resolve discriminated type for class ${base.name} without a type`);
      }
      if (!map?.has(type)) {
        throw new RuntimeError(`Unable to resolve discriminated type '${type}' for class ${base.name}`);
      }
      const requested = map.get(type)!;
      if (!(classConstruct(requested) instanceof targetClass)) {
        throw new RuntimeError(
          `Resolved discriminated type '${type}' for class ${base.name} is not an instance of requested type ${targetClass.name}`
        );
      }
      return requested;
    }
  }

  /**
   * Visit fields recursively
   */
  visitFields<T>(
    cls: Class<T>,
    onField: (field: SchemaFieldConfig, path: SchemaFieldConfig[]) => void,
    _path: SchemaFieldConfig[] = [],
    root = cls
  ): void {
    const fields = SchemaRegistryIndex.has(cls) ? Object.values(this.getClassConfig(cls).fields) : [];
    for (const field of fields) {
      if (SchemaRegistryIndex.has(field.type)) {
        this.visitFields(field.type, onField, [..._path, field], root);
      } else {
        onField(field, _path);
      }
    }
  }

  /**
   * Return all subtypes by discriminator for a given class
   * @param cls The base class to resolve from
   */
  getDiscriminatedClasses(cls: Class): Class[] {
    return [...(this.#byDiscriminatedTypes.get(cls)?.values() ?? [])];
  }

  /**
   * Get all discriminated types for a given class
   */
  getDiscriminatedTypes(cls: Class): string[] | undefined {
    const map = this.#byDiscriminatedTypes.get(cls);
    if (map) {
      return [...map.keys()];
    }
    return undefined;
  }
}
