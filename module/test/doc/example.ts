import assert from 'node:assert/strict';

import { Suite, Test } from '@travetto/test';

@Suite()
class SimpleTest {
  #complexService: {
    doLongOperation(): Promise<number>;
    getText(): string;
  };

  @Test()
  async test1() {
    const value = await this.#complexService.doLongOperation();
    assert.strictEqual(value, 5);
  }

  @Test()
  test2() {
    const text = this.#complexService.getText();
    assert.match(text, /abc/);
  }
}
