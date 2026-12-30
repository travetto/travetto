import assert from 'node:assert/strict';

import { PassportUtil } from '@travetto/auth-web-passport';
import { JSONUtil } from '@travetto/runtime';
import { Suite, Test } from '@travetto/test';

@Suite()
class PassportUtilSuite {
  @Test()
  async verifyReadWrite() {
    assert.strictEqual(PassportUtil.decodeState(PassportUtil.encodeState({ name: 'bob' }))?.name, 'bob');
  }

  @Test()
  async verifyRead() {
    assert.strictEqual(PassportUtil.decodeState(JSONUtil.toBase64({ name: 'bob' }))?.name, 'bob');
  }

  @Test()
  async verifyWrite() {
    assert.strictEqual(PassportUtil.encodeState({ name: 'bob' }), JSONUtil.toBase64({ name: 'bob' }));
  }

  @Test()
  async verifyUpdate() {
    const added = PassportUtil.addToState({ name: 'george', age: 20 }, JSONUtil.toBase64({ name: 'bob' }));
    assert.strictEqual(PassportUtil.decodeState(added)?.name, 'george');
    assert.strictEqual(PassportUtil.decodeState(added)?.age, 20);
  }

  @Test()
  async verifyUpdateKey() {
    const added = PassportUtil.addToState({ age: 20 }, JSONUtil.toBase64({ name: 'bob' }), 'det');
    assert.strictEqual(PassportUtil.decodeState(added)?.name, 'bob');
    assert.strictEqual(PassportUtil.decodeState<{ det: { age: number } }>(added)?.det.age, 20);
  }

  @Test()
  async verifyUnsafeKeyIgnored() {
    const current = JSONUtil.toBase64({ name: 'bob' });
    for (const unsafeKey of ['__proto__', 'constructor', 'prototype']) {
      const updated = PassportUtil.addToState({ polluted: true }, current, unsafeKey);
      assert.deepStrictEqual(PassportUtil.decodeState(updated), { name: 'bob' });
      assert.strictEqual(({} as Record<string, unknown>).polluted, undefined);
    }
  }
}
