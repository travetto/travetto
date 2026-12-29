import type { RegistryAdapter } from '@travetto/registry';
import { type Class, classConstruct, type UnknownRecord } from '@travetto/runtime';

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
    // Do nothing for now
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
