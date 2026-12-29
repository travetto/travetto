import path from 'node:path';

import { ManifestModuleUtil } from '@travetto/manifest';
import type { RegistryAdapter } from '@travetto/registry';
import { type Class, classConstruct, type UnknownRecord } from '@travetto/runtime';
import { SchemaRegistryIndex } from '@travetto/schema';

import type { TestConsumerConfig, TestConsumerShape } from './types.ts';

/**
 * Test Results Handler Registry
 */
export class TestConsumerRegistryAdapter implements RegistryAdapter<TestConsumerConfig> {
  config: TestConsumerConfig;
  #cls: Class<TestConsumerShape>;

  constructor(cls: Class<TestConsumerShape>) {
    this.#cls = cls;
  }

  register(...data: Partial<TestConsumerConfig>[]): TestConsumerConfig {
    this.config ??= {
      cls: this.#cls,
      type: ''
    };
    Object.assign(this.config, ...data);
    return this.config;
  }

  finalize(): void {
    if (!this.config.type) {
      const schema = SchemaRegistryIndex.getConfig(this.#cls);
      const modulePath = schema.relativePath ? ManifestModuleUtil.withoutSourceExtension(schema.relativePath) : '';
      this.config.type = schema.module?.includes('@travetto')
        ? path.basename(modulePath)
        : SchemaRegistryIndex.resolveImport(this.#cls);
    }
  }

  get(): TestConsumerConfig {
    return this.config;
  }

  async instance(options?: UnknownRecord): Promise<TestConsumerShape> {
    const inst = classConstruct(this.#cls);
    await inst.setOptions?.(options);
    return inst;
  }
}
