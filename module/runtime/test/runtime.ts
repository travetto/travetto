import assert from 'node:assert/strict';

import { Runtime, RuntimeIndex } from '@travetto/runtime';
import { Suite, Test } from '@travetto/test';

@Suite()
class RuntimeIndexTests {
  @Test()
  testFind() {
    const files = RuntimeIndex.find({ folder: f => f === 'test' });
    assert(files.some(x => x.outputFilePath.endsWith('test/runtime.js')));
  }

  @Test()
  async testModuleExpression() {
    const found = RuntimeIndex.getModuleList('workspace');
    assert(found.size >= 1);
    assert(found.has('@travetto/runtime'));

    let found2 = RuntimeIndex.getModuleList('all');
    assert(found2.size > 1);
    assert(found2.has('@travetto/runtime'));
    assert(found2.has('@travetto/manifest'));

    found2 = RuntimeIndex.getModuleList('workspace', '*');
    assert(found2.size > 1);
    assert(found2.has('@travetto/runtime'));
    assert(found2.has('@travetto/manifest'));

    found2 = RuntimeIndex.getModuleList('workspace', '@travetto/*');
    assert(found2.size > 1);
    assert(found2.has('@travetto/runtime'));
    assert(found2.has('@travetto/manifest'));

    let found3 = RuntimeIndex.getModuleList('workspace', '-@travetto/runtime');
    assert.strictEqual(found3.size, found.size - 1);
    assert(!found3.has('@travetto/runtime'));

    found3 = RuntimeIndex.getModuleList('workspace', '*,-@travetto/runtime');
    assert.strictEqual(found3.size, found2.size - 1);
    assert(!found3.has('@travetto/runtime'));
    assert(found3.has('@travetto/manifest'));

    found3 = RuntimeIndex.getModuleList('workspace', '*,-@travetto/*');
    assert(!found3.size);
    assert(!found3.has('@travetto/runtime'));
    assert(!found3.has('@travetto/manifest'));
  }

  @Test()
  async testImportFromWorkspaceRootSupport() {
    if (Runtime.workspace.mono) {
      const loaded = await Runtime.importFrom<{ hook?: unknown }>('@travetto/mono-repo/support/doc.angular.ts');
      assert(typeof loaded.hook === 'function');
    }
  }
}

const RUNTIME_INDEX_SYMBOL = Symbol.for('@travetto/runtime:index');

@Suite()
class RuntimeSingletonTests {
  @Test()
  testRegisteredSingleton() {
    const globalRegistry = globalThis as Record<symbol, string | undefined>;
    const registered = globalRegistry[RUNTIME_INDEX_SYMBOL];
    assert(registered);
    assert(registered.startsWith('file://'));
    assert.ok(registered.endsWith('/src/manifest-index.js') || registered.endsWith('/src/manifest-index.ts'));
  }

  @Test()
  async testDuplicateModuleImportThrows() {
    const globalRegistry = globalThis as Record<symbol, string | undefined>;
    const previous = globalRegistry[RUNTIME_INDEX_SYMBOL];
    assert(previous);
    const duplicateUrl = `${previous}?duplicate=1`;

    try {
      await assert.rejects(
        () => import(duplicateUrl),
        (error: unknown) => {
          assert(error instanceof Error);
          assert(error.message.includes(previous));
          assert(error.message.includes(duplicateUrl));
          return true;
        }
      );
    } finally {
      globalRegistry[RUNTIME_INDEX_SYMBOL] = previous;
    }
  }
}
