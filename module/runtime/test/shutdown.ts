import assert from 'node:assert/strict';
import timers from 'node:timers/promises';

import { ShutdownManager } from '@travetto/runtime';
import { Suite, Test } from '@travetto/test';

@Suite()
export class ShutdownManagerTest {
  @Test()
  verifyNativeAbortSignal() {
    assert.strictEqual(ShutdownManager.signal.addEventListener, AbortSignal.prototype.addEventListener);
    assert.strictEqual(ShutdownManager.signal.removeEventListener, AbortSignal.prototype.removeEventListener);
    const combined = AbortSignal.any([ShutdownManager.signal]);
    assert.strictEqual(combined.aborted, false);
  }

  @Test()
  async verifyOnShutdownAndSignal() {
    const events: string[] = [];
    const combined = AbortSignal.any([ShutdownManager.signal]);

    ShutdownManager.signal.addEventListener(
      'abort',
      () => {
        events.push('signal');
      },
      { once: true }
    );

    combined.addEventListener('abort', () => {
      events.push('combined');
    });

    const unregister = ShutdownManager.onShutdown(() => {
      events.push('unregistered');
    });
    unregister();

    ShutdownManager.onShutdown(async () => {
      await timers.setTimeout(20);
      events.push('async-handler');
    });

    await ShutdownManager.shutdown();

    assert.strictEqual(ShutdownManager.signal.aborted, true);
    assert.strictEqual(combined.aborted, true);
    assert(events.includes('signal'));
    assert(events.includes('combined'));
    assert(events.includes('async-handler'));
    assert(!events.includes('unregistered'));
  }
}
