import type { Class } from '@travetto/runtime';

import { TestConsumerRegistryIndex } from './registry-index.ts';
import type { TestConsumerShape } from './types.ts';

/**
 * Registers a class as a valid test consumer
 * @kind decorator
 */
export function TestConsumer(type: string): (cls: Class<TestConsumerShape>) => void {
  return function (cls: Class<TestConsumerShape>): void {
    TestConsumerRegistryIndex.getForRegister(cls).register({ type });
  };
}
