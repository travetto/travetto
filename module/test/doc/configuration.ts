import assert from 'node:assert/strict';

import { ShouldThrow, SkipIf, SkipUnless, Suite, Test, Timeout } from '@travetto/test';

@Suite()
class ConfiguredSuite {
  supportsFeature = false;

  @Test()
  @SkipIf(() => true)
  async skippedDirectly() {
    assert.ok(false);
  }

  @Test()
  @SkipUnless((instance: ConfiguredSuite) => instance.supportsFeature)
  async skippedViaPredicate() {
    assert.ok(true);
  }

  @Test()
  @Timeout(1000)
  async timedOperation() {
    assert.strictEqual(1, 1);
  }

  @Test()
  @ShouldThrow(Error)
  async mustThrow() {
    throw new Error('Expected failure');
  }
}
