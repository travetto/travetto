import assert from 'node:assert/strict';

import { Config, EnvVar } from '@travetto/config';
import { DependencyRegistryIndex } from '@travetto/di';
import { Registry } from '@travetto/runtime';
import { BeforeAll, Suite, Test } from '@travetto/test';

@Config('env.expand')
class ExpandConfig {
  @EnvVar('EXPAND_LITERAL')
  literal?: string;

  @EnvVar('EXPAND_BARE', { expand: true })
  bare?: string;

  @EnvVar('EXPAND_BRACED', { expand: true })
  braced?: string;

  @EnvVar('EXPAND_MISSING', { expand: true })
  missing = 'fallback';
}

@Suite()
export class EnvExpandConfigTest {
  @BeforeAll()
  async init() {
    Object.assign(process.env, {
      EXPAND_TARGET: '127.0.0.1:8080',
      EXPAND_HOST: '127.0.0.1',
      EXPAND_LITERAL: '$EXPAND_TARGET',
      EXPAND_BARE: '$EXPAND_TARGET',
      EXPAND_BRACED: '${EXPAND_HOST}:9090',
      EXPAND_MISSING: '$EXPAND_DOES_NOT_EXIST'
    });
    await Registry.init();
  }

  @Test()
  async verifyExpand() {
    const config = await DependencyRegistryIndex.getInstance(ExpandConfig);
    assert.strictEqual(config.literal, '$EXPAND_TARGET');
    assert.strictEqual(config.bare, '127.0.0.1:8080');
    assert.strictEqual(config.braced, '127.0.0.1:9090');
    assert.strictEqual(config.missing, 'fallback');
  }
}
