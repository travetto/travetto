import { TestConsumer } from '../decorator.ts';
import type { TestConsumerShape } from '../types.ts';

/**
 * Does nothing consumer
 */
@TestConsumer('noop')
export class NoopConsumer implements TestConsumerShape {
  onEvent(): void {}
}
