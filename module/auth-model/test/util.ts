import assert from 'node:assert/strict';

import { AuthModelUtil } from '@travetto/auth-model';
import { Suite, Test } from '@travetto/test';

@Suite()
export class UtilTest {
  @Test()
  async testHash() {
    const hash = AuthModelUtil.generateHash('hello', 'test', 100, 20);
    assert.strictEqual((await hash).length, 20);
  }

  @Test()
  async testPassword() {
    const { hash, salt } = await AuthModelUtil.generatePassword('hello', 32);
    assert.strictEqual(salt.length, 32);
    assert.notStrictEqual(hash, 'hello');
  }
}
