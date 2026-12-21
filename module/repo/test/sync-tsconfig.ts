import assert from 'node:assert';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { Suite, Test } from '@travetto/test';

import { parsePnpmWorkspacePackages, syncTsconfigs } from '../bin/sync-tsconfig.ts';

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
  verifyParsePnpmWorkspaceBlockSequence() {
    const content = [
      '# Top-level comment',
      'packages:',
      "  - 'packages/*'",
      '  - "apps/*" # inline comment',
      '  # full-line comment inside packages',
      '',
      '  - module/* # unquoted with comment',
      "  - 'it''s/pkg'",
      '  - "quoted/\\"pkg\\""',
      "- '!packages/ignored'",
      '- tools/*',
      'publicHoistPattern:',
      "  - '*'"
    ].join('\n');

    assert.deepStrictEqual(parsePnpmWorkspacePackages(content), [
      'packages/*',
      'apps/*',
      'module/*',
      "it's/pkg",
      'quoted/"pkg"',
      '!packages/ignored',
      'tools/*'
    ]);
  }

  @Test()
  verifyParsePnpmWorkspaceFlowSequence() {
    const content = "packages: ['packages/*', \"apps/*\"] # inline\npublicHoistPattern:\n  - '*'\n";
    assert.deepStrictEqual(parsePnpmWorkspacePackages(content), ['packages/*', 'apps/*']);
  }

  @Test()
  verifyParsePnpmWorkspaceEmptyOrMissing() {
    assert.deepStrictEqual(parsePnpmWorkspacePackages(''), []);
    assert.deepStrictEqual(parsePnpmWorkspacePackages('publicHoistPattern:\n  - "*"\n'), []);
    assert.deepStrictEqual(parsePnpmWorkspacePackages('packages:\n'), []);
    assert.deepStrictEqual(parsePnpmWorkspacePackages('packages:\npublicHoistPattern:\n  - "*"\n'), []);
    assert.deepStrictEqual(parsePnpmWorkspacePackages('packages: []\n'), []);
  }

  @Test()
  async verifySyncTsconfigsWithPnpmWorkspaceOnly() {
    const fixtureRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'repo-pnpm-sync-tsconfig-'));
    try {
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

      const solutionTsconfig = JSON.parse(await fs.readFile(path.join(fixtureRoot, 'tsconfig.solution.json'), 'utf8')) as {
        files: string[];
        references: { path: string }[];
      };
      assert.deepStrictEqual(solutionTsconfig, {
        files: [],
        references: [{ path: 'apps/demo' }, { path: 'packages/app-lib' }, { path: 'packages/core' }]
      });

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
      assert.strictEqual(secondResult.total, 4);
      assert.strictEqual(secondResult.written.length, 0);
    } finally {
      await fs.rm(fixtureRoot, { recursive: true, force: true });
    }
  }
}
