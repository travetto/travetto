import { assert, Suite, Test } from '@travetto/test';

@Suite()
class SimpleTest {
  @Test()
  async testThrows() {
    assert.throws(() => {
      throw new Error();
    });

    assert.doesNotThrow(() => {
      // does nothing
    });
  }
}
