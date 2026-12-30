import { DependencyRegistryIndex } from '@travetto/di';
import { type Class, type ClassInstance, getConstructor } from '@travetto/runtime';
import { SchemaRegistryIndex } from '@travetto/schema';

import { ConfigOverrideUtil, type EnvVarOptions } from './override.ts';
import { ConfigBaseType, ConfigurationService } from './service.ts';

export type { EnvVarOptions };

/**
 * Indicates that the given class should be populated with the configured fields, on instantiation
 * @augments `@travetto/schema:Schema`
 * @kind decorator
 */
export function Config(namespace: string) {
  return <T extends Class>(cls: T): T => {
    // Declare as part of global config
    SchemaRegistryIndex.getForRegister(cls).register({ interfaces: [ConfigBaseType] });

    ConfigOverrideUtil.setOverrideConfig(cls, namespace);

    DependencyRegistryIndex.registerClass(cls);
    DependencyRegistryIndex.registerPostConstruct(cls, {
      priority: 0,
      async operation(this: ClassInstance): Promise<void> {
        const config = await DependencyRegistryIndex.getInstance(ConfigurationService);
        await config.bindTo(cls, this, namespace);
      }
    });
    return cls;
  };
}

/**
 * Allows for binding specific fields to environment variables as a top-level override
 * @kind decorator
 */
export function EnvVar(name: string, options?: EnvVarOptions): (instance: ClassInstance, property: string) => void;
export function EnvVar(name: string, ...others: string[]): (instance: ClassInstance, property: string) => void;
export function EnvVar(name: string, ...args: [EnvVarOptions?] | string[]) {
  const [first] = args;
  const isOptions = typeof first === 'object' && first !== null;
  const names = isOptions ? [name] : [name, ...(args as string[])];
  const options = isOptions ? first : undefined;
  return (instance: ClassInstance, property: string): void => {
    ConfigOverrideUtil.setOverrideConfigField(getConstructor(instance), property, names, options);
  };
}
