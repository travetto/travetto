import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { CliModuleUtil } from '@travetto/cli';
import type { IndexedModule, Package } from '@travetto/manifest';
import { Suite, Test } from '@travetto/test';

import { PackageManager } from '../support/bin/package-manager.ts';

async function writePackage(directory: string, pkg: Partial<Package>): Promise<void> {
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
}

async function readPackage(directory: string): Promise<Package> {
  return JSON.parse(await fs.readFile(path.join(directory, 'package.json'), 'utf8')) as Package;
}

@Suite()
class RepoVersionTests {
  @Test()
  async verifySynchronizeVersionsPreservesProtocols() {
    const fixtureRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'repo-version-sync-'));
    const originalFindModules = CliModuleUtil.findModules;
    try {
      const coreDirectory = path.join(fixtureRoot, 'core');
      const consumerDirectory = path.join(fixtureRoot, 'consumer');

      await writePackage(coreDirectory, { name: '@fixture/core', version: '2.0.0' });
      await writePackage(consumerDirectory, {
        name: '@fixture/consumer',
        version: '1.0.0',
        dependencies: {
          '@fixture/core': 'workspace:^',
          '@fixture/file-dep': 'file:../file-dep',
          '@fixture/star-dep': '*',
          '@fixture/semver-dep': '^1.0.0'
        },
        devDependencies: {
          '@fixture/core': 'workspace:*'
        },
        peerDependencies: {
          '@fixture/core': 'workspace:~'
        },
        optionalDependencies: {
          '@fixture/core': 'workspace:^1.0.0'
        }
      });
      await writePackage(path.join(fixtureRoot, 'file-dep'), { name: '@fixture/file-dep', version: '3.0.0' });
      await writePackage(path.join(fixtureRoot, 'star-dep'), { name: '@fixture/star-dep', version: '4.0.0' });
      await writePackage(path.join(fixtureRoot, 'semver-dep'), { name: '@fixture/semver-dep', version: '1.5.0' });

      CliModuleUtil.findModules = async () =>
        ['core', 'consumer', 'file-dep', 'star-dep', 'semver-dep'].map(
          name => ({ sourcePath: path.join(fixtureRoot, name) }) as IndexedModule
        );

      const versions = await PackageManager.synchronizeVersions();
      assert.strictEqual(versions['@fixture/core'], '^2.0.0');
      assert.strictEqual(versions['@fixture/semver-dep'], '^1.5.0');

      const consumerPackage = await readPackage(consumerDirectory);
      assert.strictEqual(consumerPackage.dependencies?.['@fixture/core'], 'workspace:^');
      assert.strictEqual(consumerPackage.dependencies?.['@fixture/file-dep'], 'file:../file-dep');
      assert.strictEqual(consumerPackage.dependencies?.['@fixture/star-dep'], '*');
      assert.strictEqual(consumerPackage.dependencies?.['@fixture/semver-dep'], '^1.5.0');
      assert.strictEqual(consumerPackage.devDependencies?.['@fixture/core'], 'workspace:*');
      assert.strictEqual(consumerPackage.peerDependencies?.['@fixture/core'], 'workspace:~');
      assert.strictEqual(consumerPackage.optionalDependencies?.['@fixture/core'], 'workspace:^1.0.0');
    } finally {
      CliModuleUtil.findModules = originalFindModules;
      await fs.rm(fixtureRoot, { recursive: true, force: true });
    }
  }
}
