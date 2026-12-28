import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { assert, Suite, Test } from '@travetto/test';

import { syncTsconfigs } from '../support/bin/sync-tsconfig.ts';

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

      assert.strictEqual(firstResult.total, 5);
      assert.hasSize(firstResult.written, 5);

      const solutionTsconfig = JSON.parse(await fs.readFile(path.join(fixtureRoot, 'tsconfig.json'), 'utf8')) as {
        extends: string;
        files: string[];
        references: { path: string }[];
      };
      assert.deepStrictEqual(solutionTsconfig, {
        extends: './node_modules/@travetto/transformer/tsconfig.trv.json',
        files: [],
        references: [{ path: 'apps/demo' }, { path: 'packages/app-lib' }, { path: 'packages/core' }, { path: 'tsconfig.root.json' }]
      });

      const rootProjectTsconfig = JSON.parse(await fs.readFile(path.join(fixtureRoot, 'tsconfig.root.json'), 'utf8')) as {
        extends: string;
        references?: { path: string }[];
      };
      assert.strictEqual(rootProjectTsconfig.extends, './node_modules/@travetto/transformer/tsconfig.trv-package.json');
      assert.strictEqual(rootProjectTsconfig.references, undefined);

      const appLibTsconfig = JSON.parse(await fs.readFile(path.join(fixtureRoot, 'packages/app-lib/tsconfig.json'), 'utf8')) as {
        extends: string;
        references?: { path: string }[];
      };
      assert.deepStrictEqual(appLibTsconfig.references, [{ path: '../core' }]);

      const demoTsconfig = JSON.parse(await fs.readFile(path.join(fixtureRoot, 'apps/demo/tsconfig.json'), 'utf8')) as {
        extends: string;
        references?: { path: string }[];
      };
      assert.deepStrictEqual(demoTsconfig.references, [{ path: '../../packages/app-lib' }]);

      assert.strictEqual(await exists(path.join(fixtureRoot, 'packages/ignored/tsconfig.json')), false);

      const secondResult = await syncTsconfigs(demoDirectory);
      assert.strictEqual(secondResult.total, 5);
      assert.hasSize(secondResult.written, 0);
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
