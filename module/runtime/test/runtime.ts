import { Runtime, RuntimeIndex } from '@travetto/runtime';
import { assert, Suite, Test } from '@travetto/test';

@Suite()
class RuntimeIndexTests {
  @Test()
  testFind() {
    const files = RuntimeIndex.find({ folder: f => f === 'test' });
    assert.anySatisfy(files, x => x.outputFilePath.endsWith('test/runtime.js'));
  }

  @Test()
  async testModuleExpression() {
    const found = RuntimeIndex.getModuleList('workspace');
    assert.greaterThanOrEqual(found.size, 1);
    assert.includes(found, '@travetto/runtime');

    let found2 = RuntimeIndex.getModuleList('all');
    assert.greaterThan(found2.size, 1);
    assert.includes(found2, '@travetto/runtime');
    assert.includes(found2, '@travetto/manifest');

    found2 = RuntimeIndex.getModuleList('workspace', '*');
    assert.greaterThan(found2.size, 1);
    assert.includes(found2, '@travetto/runtime');
    assert.includes(found2, '@travetto/manifest');

    found2 = RuntimeIndex.getModuleList('workspace', '@travetto/*');
    assert.greaterThan(found2.size, 1);
    assert.includes(found2, '@travetto/runtime');
    assert.includes(found2, '@travetto/manifest');

    let found3 = RuntimeIndex.getModuleList('workspace', '-@travetto/runtime');
    assert.hasSize(found3, found.size - 1);
    assert.doesNotInclude(found3, '@travetto/runtime');

    found3 = RuntimeIndex.getModuleList('workspace', '*,-@travetto/runtime');
    assert.hasSize(found3, found2.size - 1);
    assert.doesNotInclude(found3, '@travetto/runtime');
    assert.includes(found3, '@travetto/manifest');

    found3 = RuntimeIndex.getModuleList('workspace', '*,-@travetto/*');
    assert.notOk(found3.size);
    assert.doesNotInclude(found3, '@travetto/runtime');
    assert.doesNotInclude(found3, '@travetto/manifest');
  }

  @Test()
  async testImportFromWorkspaceRootSupport() {
    if (Runtime.workspace.mono) {
      const loaded = await Runtime.importFrom<{ hook?: unknown }>('@travetto/mono-repo/support/doc.angular.ts');
      assert.typeOf(loaded.hook, 'function');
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
    assert.exists(registered);
    assert.startsWith(registered, 'file://');
    assert.ok(registered.endsWith('/src/manifest-index.js') || registered.endsWith('/src/manifest-index.ts'));
  }

  @Test()
  async testDuplicateModuleImportThrows() {
    const globalRegistry = globalThis as Record<symbol, string | undefined>;
    const previous = globalRegistry[RUNTIME_INDEX_SYMBOL];
    assert.exists(previous);
    const duplicateUrl = `${previous}?duplicate=1`;

    try {
      await assert.rejects(
        () => import(duplicateUrl),
        (error: unknown) => {
          assert.instanceOf(error, Error);
          assert.includes(error.message, previous);
          assert.includes(error.message, duplicateUrl);
          return true;
        }
      );
    } finally {
      globalRegistry[RUNTIME_INDEX_SYMBOL] = previous;
    }
  }
}
