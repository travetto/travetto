import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { Suite, Test } from '@travetto/test';

import { syncTsconfigs } from '../bin/sync-tsconfig.ts';

async function writeJson(filePath: string, payload: Record<string, unknown>): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

@Suite()
class RepoSyncTsconfigTests {
  @Test()
  async verifySyncTsconfigsWithPnpmWorkspaceOnly() {
    const fixtureRoot = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'repo-pnpm-sync-tsconfig-')));
    const originalModule = process.env.TRV_MODULE;
    try {
      delete process.env.TRV_MODULE;
      await writeJson(path.join(fixtureRoot, 'package.json'), {
        name: 'pnpm-mono-fixture',
        private: true,
        type: 'module'
      });

      await writeJson(path.join(fixtureRoot, 'node_modules/@travetto/transformer/package.json'), {
        name: '@travetto/transformer'
      });

      await fs.writeFile(
        path.join(fixtureRoot, 'pnpm-workspace.yaml'),
        ['packages:', "  - 'packages/*'", '  - apps/*', "  - '!packages/ignored'"].join('\n') + '\n',
        'utf8'
      );

      await writeJson(path.join(fixtureRoot, 'packages/core/package.json'), {
        name: '@fixture/core'
      });

      await writeJson(path.join(fixtureRoot, 'packages/app-lib/package.json'), {
        name: '@fixture/app-lib',
        dependencies: {
          '@fixture/core': 'workspace:^'
        }
      });

      await writeJson(path.join(fixtureRoot, 'packages/ignored/package.json'), {
        name: '@fixture/ignored'
      });

      await writeJson(path.join(fixtureRoot, 'apps/demo/package.json'), {
        name: '@fixture/demo',
        private: true,
        dependencies: {
          '@fixture/app-lib': 'workspace:^'
        }
      });

      const demoDirectory = path.join(fixtureRoot, 'apps/demo');
      const firstResult = await syncTsconfigs(demoDirectory);

      assert.strictEqual(firstResult.total, 4);
      assert.strictEqual(firstResult.written.length, 4);

      const solutionTsconfig = JSON.parse(await fs.readFile(path.join(fixtureRoot, 'tsconfig.json'), 'utf8')) as {
        extends: string;
        compilerOptions?: { noEmit?: boolean };
        files: string[];
        references: { path: string }[];
      };
      assert.deepStrictEqual(solutionTsconfig, {
        extends: './node_modules/@travetto/transformer/tsconfig.trv.json',
        compilerOptions: { noEmit: true, outDir: 'dist' },
        files: [],
        references: [{ path: './apps/demo' }, { path: './packages/app-lib' }, { path: './packages/core' }]
      });

      assert.strictEqual(await exists(path.join(fixtureRoot, 'tsconfig.root.json')), false);

      const appLibTsconfig = JSON.parse(await fs.readFile(path.join(fixtureRoot, 'packages/app-lib/tsconfig.json'), 'utf8')) as {
        extends: string;
        compilerOptions?: { composite?: boolean };
        references?: { path: string }[];
      };
      assert.strictEqual(appLibTsconfig.extends, '../../node_modules/@travetto/transformer/tsconfig.trv.json');
      assert.strictEqual(appLibTsconfig.compilerOptions?.composite, true);
      assert.deepStrictEqual(appLibTsconfig.references, [{ path: '../core' }]);

      const demoTsconfig = JSON.parse(await fs.readFile(path.join(fixtureRoot, 'apps/demo/tsconfig.json'), 'utf8')) as {
        extends: string;
        references?: { path: string }[];
      };
      assert.deepStrictEqual(demoTsconfig.references, [{ path: '../../packages/app-lib' }]);

      assert.strictEqual(await exists(path.join(fixtureRoot, 'packages/ignored/tsconfig.json')), false);

      const secondResult = await syncTsconfigs(demoDirectory);
      assert.strictEqual(secondResult.total, 4);
      assert.strictEqual(secondResult.written.length, 0);

      await fs.mkdir(path.join(fixtureRoot, 'support'), { recursive: true });
      await fs.writeFile(path.join(fixtureRoot, 'support/helper.ts'), "import '@fixture/core';\n", 'utf8');
      const thirdResult = await syncTsconfigs(demoDirectory);
      assert.strictEqual(thirdResult.total, 5);
      assert.deepStrictEqual(thirdResult.written, ['tsconfig.root.json', 'tsconfig.json']);

      const rootProjectTsconfig = JSON.parse(await fs.readFile(path.join(fixtureRoot, 'tsconfig.root.json'), 'utf8')) as {
        extends: string;
        compilerOptions?: { composite?: boolean };
        references?: { path: string }[];
      };
      assert.strictEqual(rootProjectTsconfig.extends, './node_modules/@travetto/transformer/tsconfig.trv.json');
      assert.strictEqual(rootProjectTsconfig.compilerOptions?.composite, true);
      assert.deepStrictEqual(rootProjectTsconfig.references, [{ path: './packages/core' }]);
    } finally {
      if (originalModule === undefined) {
        delete process.env.TRV_MODULE;
      } else {
        process.env.TRV_MODULE = originalModule;
      }
      await fs.rm(fixtureRoot, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyCycleAwareDevSplit() {
    const fixtureRoot = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'repo-cycle-sync-tsconfig-')));
    const originalModule = process.env.TRV_MODULE;
    try {
      delete process.env.TRV_MODULE;
      await writeJson(path.join(fixtureRoot, 'package.json'), {
        name: 'cycle-mono-fixture',
        private: true,
        type: 'module'
      });
      await writeJson(path.join(fixtureRoot, 'node_modules/@travetto/transformer/package.json'), {
        name: '@travetto/transformer'
      });
      await fs.writeFile(path.join(fixtureRoot, 'pnpm-workspace.yaml'), ['packages:', "  - 'packages/*'"].join('\n') + '\n', 'utf8');

      // Core package with a test importing @fixture/test-helper (which depends on @fixture/core -> cycle)
      await writeJson(path.join(fixtureRoot, 'packages/core/package.json'), {
        name: '@fixture/core',
        devDependencies: {
          '@fixture/test-helper': 'workspace:^'
        }
      });
      await fs.mkdir(path.join(fixtureRoot, 'packages/core/test'), { recursive: true });
      await fs.writeFile(path.join(fixtureRoot, 'packages/core/test/sample.ts'), "import '@fixture/test-helper';\n", 'utf8');

      // Test helper depends on @fixture/core
      await writeJson(path.join(fixtureRoot, 'packages/test-helper/package.json'), {
        name: '@fixture/test-helper',
        dependencies: {
          '@fixture/core': 'workspace:^'
        }
      });

      // Standalone package with a test importing @fixture/core (no cycle -> single tsconfig.json)
      await writeJson(path.join(fixtureRoot, 'packages/leaf-lib/package.json'), {
        name: '@fixture/leaf-lib',
        devDependencies: {
          '@fixture/core': 'workspace:^'
        }
      });
      await fs.mkdir(path.join(fixtureRoot, 'packages/leaf-lib/test'), { recursive: true });
      await fs.writeFile(path.join(fixtureRoot, 'packages/leaf-lib/test/sample.ts'), "import '@fixture/core';\n", 'utf8');

      await syncTsconfigs(fixtureRoot);

      // Cyclic package splits out tsconfig.dev.json
      assert.strictEqual(await exists(path.join(fixtureRoot, 'packages/core/tsconfig.dev.json')), true);
      const coreTsconfig = JSON.parse(await fs.readFile(path.join(fixtureRoot, 'packages/core/tsconfig.json'), 'utf8')) as {
        references?: { path: string }[];
      };
      assert.strictEqual(coreTsconfig.references, undefined);

      // Non-cyclic package keeps a single tsconfig.json with dev reference merged
      assert.strictEqual(await exists(path.join(fixtureRoot, 'packages/leaf-lib/tsconfig.dev.json')), false);
      const leafTsconfig = JSON.parse(await fs.readFile(path.join(fixtureRoot, 'packages/leaf-lib/tsconfig.json'), 'utf8')) as {
        include?: string[];
        references?: { path: string }[];
      };
      assert.strictEqual(leafTsconfig.include?.includes('test/**/*.ts'), true);
      assert.deepStrictEqual(leafTsconfig.references, [{ path: '../core' }]);
    } finally {
      if (originalModule === undefined) {
        delete process.env.TRV_MODULE;
      } else {
        process.env.TRV_MODULE = originalModule;
      }
      await fs.rm(fixtureRoot, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyNonMonorepoBootstrap() {
    const fixtureRoot = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'transformer-single-sync-tsconfig-')));
    const originalModule = process.env.TRV_MODULE;
    try {
      delete process.env.TRV_MODULE;
      await writeJson(path.join(fixtureRoot, 'package.json'), {
        name: 'single-app-fixture',
        type: 'module'
      });

      const firstResult = await syncTsconfigs(fixtureRoot);
      assert.strictEqual(firstResult.total, 1);
      assert.deepStrictEqual(firstResult.written, ['tsconfig.json']);

      const generated = JSON.parse(await fs.readFile(path.join(fixtureRoot, 'tsconfig.json'), 'utf8')) as {
        extends: string;
      };
      assert.deepStrictEqual(generated, {
        extends: '@travetto/transformer/tsconfig.trv.json',
        compilerOptions: { outDir: 'dist' }
      });

      await writeJson(path.join(fixtureRoot, 'tsconfig.json'), {
        extends: '@travetto/transformer/tsconfig.trv.json',
        compilerOptions: { strict: false }
      });

      const secondResult = await syncTsconfigs(fixtureRoot);
      assert.strictEqual(secondResult.total, 1);
      assert.deepStrictEqual(secondResult.written, ['tsconfig.json']);

      const preserved = JSON.parse(await fs.readFile(path.join(fixtureRoot, 'tsconfig.json'), 'utf8')) as {
        compilerOptions?: { strict?: boolean; outDir?: string };
      };
      assert.strictEqual(preserved.compilerOptions?.strict, false);
      assert.strictEqual(preserved.compilerOptions?.outDir, 'dist');
    } finally {
      if (originalModule === undefined) {
        delete process.env.TRV_MODULE;
      } else {
        process.env.TRV_MODULE = originalModule;
      }
      await fs.rm(fixtureRoot, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyPrivateSharedModuleReference() {
    const fixtureRoot = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'transformer-private-ref-sync-tsconfig-')));
    const originalModule = process.env.TRV_MODULE;
    try {
      delete process.env.TRV_MODULE;
      await writeJson(path.join(fixtureRoot, 'package.json'), {
        name: 'private-shared-fixture',
        private: true,
        type: 'module'
      });
      await writeJson(path.join(fixtureRoot, 'node_modules/@travetto/transformer/package.json'), {
        name: '@travetto/transformer'
      });
      await fs.writeFile(
        path.join(fixtureRoot, 'pnpm-workspace.yaml'),
        ['packages:', "  - 'packages/*'", "  - 'apps/*'"].join('\n') + '\n',
        'utf8'
      );

      await writeJson(path.join(fixtureRoot, 'packages/shared/package.json'), {
        name: '@fixture/shared',
        private: true
      });
      await writeJson(path.join(fixtureRoot, 'apps/api/package.json'), {
        name: '@fixture/api',
        private: true,
        dependencies: {
          '@fixture/shared': 'workspace:^'
        }
      });

      await syncTsconfigs(fixtureRoot);

      const sharedTsconfig = JSON.parse(await fs.readFile(path.join(fixtureRoot, 'packages/shared/tsconfig.json'), 'utf8')) as {
        compilerOptions?: { composite?: boolean };
        references?: { path: string }[];
      };
      assert.strictEqual(sharedTsconfig.compilerOptions?.composite, true);
      assert.strictEqual(sharedTsconfig.references, undefined);

      const apiTsconfig = JSON.parse(await fs.readFile(path.join(fixtureRoot, 'apps/api/tsconfig.json'), 'utf8')) as {
        compilerOptions?: { composite?: boolean };
        references?: { path: string }[];
      };
      assert.strictEqual(apiTsconfig.compilerOptions?.composite, undefined);
      assert.deepStrictEqual(apiTsconfig.references, [{ path: '../../packages/shared' }]);
    } finally {
      if (originalModule === undefined) {
        delete process.env.TRV_MODULE;
      } else {
        process.env.TRV_MODULE = originalModule;
      }
      await fs.rm(fixtureRoot, { recursive: true, force: true });
    }
  }
}
