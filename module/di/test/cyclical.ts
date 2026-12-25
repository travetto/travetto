import assert from 'node:assert/strict';

import { DependencyRegistryIndex } from '@travetto/di';
import { Registry } from '@travetto/registry';
import { ShouldThrow, Suite, Test } from '@travetto/test';

@Suite('cycle')
class CycleTest {
  @Test()
  @ShouldThrow('dependency')
  async tryCycle() {
    try {
      const A = await import('./cycle/a.ts');
      const B = await import('./cycle/b.ts');
      assert.notStrictEqual(B, undefined);
      await Registry.init();

      const { ABC } = await import('./cycle/a.ts');
      const result = await DependencyRegistryIndex.getInstance(ABC);
      console.log('Loaded dependency', { instance: result.constructor.name });
    } catch {
      throw new Error('Failed to load dependency');
    }
  }
}
