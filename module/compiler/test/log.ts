import assert from 'node:assert/strict';

import createDebug from 'debug';

import { Suite, Test } from '@travetto/test';

import { debug } from '../src/log.ts';

@Suite()
class CompilerLogTests {
  @Test()
  async verifyDebugNamespaceFiltering() {
    const previous = createDebug.disable();
    try {
      assert.strictEqual(debug.namespace, '@travetto/compiler');
      assert.strictEqual(debug.enabled, false);

      createDebug.enable('@travetto/web');
      assert.strictEqual(debug.enabled, false);

      createDebug.enable('@travetto/compiler');
      assert.strictEqual(debug.enabled, true);
    } finally {
      if (previous) {
        createDebug.enable(previous);
      } else {
        createDebug.disable();
      }
    }
  }
}
