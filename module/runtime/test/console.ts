import assert from 'node:assert/strict';

import { type ConsoleEvent, ConsoleManager } from '@travetto/runtime';
import { Suite, Test } from '@travetto/test';

@Suite()
export class ConsoleManagerTest {
  @Test()
  async testConsole() {
    const logs: ConsoleEvent[] = [];
    const og = ConsoleManager.get();
    ConsoleManager.set({
      log: ev => logs.push(ev)
    });
    console.log('a', 'b', 'c');
    assert.strictEqual(logs.length, 1);
    assert.deepStrictEqual(logs[0].args, ['a', 'b', 'c']);
    ConsoleManager.set(og);
  }

  @Test()
  async testLogLevelFiltering() {
    const logs: ConsoleEvent[] = [];
    const originalListener = ConsoleManager.get();
    const originalLevel = ConsoleManager.level;
    ConsoleManager.set({ log: event => logs.push(event) });
    try {
      ConsoleManager.level = 'warn';
      console.debug('d');
      console.info('i');
      console.warn('w');
      console.error('e');
      assert.deepStrictEqual(
        logs.map(entry => entry.level),
        ['warn', 'error']
      );

      logs.length = 0;
      ConsoleManager.level = 'none';
      console.error('e');
      console.warn('w');
      console.info('i');
      console.debug('d');
      assert.strictEqual(logs.length, 0);

      logs.length = 0;
      ConsoleManager.level = 'error';
      console.warn('w');
      console.error('e');
      assert.deepStrictEqual(
        logs.map(entry => entry.level),
        ['error']
      );

      // Module-scoped DEBUG=... adds debug output for matching modules unless level is 'none'
      logs.length = 0;
      ConsoleManager.debug('@travetto/runtime');
      ConsoleManager.level = 'none';
      console.debug('d-blocked');
      assert.strictEqual(logs.length, 0);

      ConsoleManager.level = 'error';
      console.debug('d-allowed-at-error');
      console.warn('w-blocked');
      console.error('e-allowed');
      assert.deepStrictEqual(
        logs.map(entry => entry.level),
        ['debug', 'error']
      );

      logs.length = 0;
      ConsoleManager.level = 'info';
      console.debug('d-allowed-at-info');
      assert.deepStrictEqual(
        logs.map(entry => entry.level),
        ['debug']
      );

      // With DEBUG unset, level 'debug' enables debug for all modules
      logs.length = 0;
      ConsoleManager.debug(false);
      ConsoleManager.level = 'debug';
      console.debug('d-all');
      assert.deepStrictEqual(
        logs.map(entry => entry.level),
        ['debug']
      );
    } finally {
      ConsoleManager.debug(false);
      ConsoleManager.level = originalLevel;
      ConsoleManager.set(originalListener);
    }
  }
}
