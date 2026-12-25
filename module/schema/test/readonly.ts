import assert from 'node:assert/strict';

import { Registry } from '@travetto/registry';
import { BeforeAll, Suite, Test } from '@travetto/test';

import { ReadonlyUser } from './models/readonly.ts';

@Suite('Readonly')
class ReadonlySuite {
  @BeforeAll()
  async init() {
    await Registry.init();
  }

  @Test('Validate bind')
  validateBind() {
    const person = ReadonlyUser.from({
      name: 'Test',
      profile: {
        age: 20
      }
    });

    assert.strictEqual(person.name, undefined);
    assert.strictEqual(person.profile, undefined);
  }
}
