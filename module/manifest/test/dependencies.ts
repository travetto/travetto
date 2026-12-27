import fs from 'node:fs';
import os from 'node:os';
import nativePath from 'node:path';

import { getManifestContext, PackageModuleVisitor, PackageUtil, path } from '@travetto/manifest';
import { assert, Suite, Test } from '@travetto/test';
async function writePackageJson(directory: string, content: Record<string, unknown>): Promise<void> {
  await fs.promises.mkdir(directory, { recursive: true });
  await fs.promises.writeFile(nativePath.join(directory, 'package.json'), JSON.stringify(content, undefined, 2));
}

@Suite()
class PackageDependencyTests {
  @Test()
  async verifyNestedVersionConflictThrows() {
    const temporaryDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(nativePath.join(os.tmpdir(), 'manifest-dup-nested-')))
    );
    try {
      const rootDirectory = nativePath.join(temporaryDirectory, 'app');
      const firstParentDirectory = nativePath.join(rootDirectory, 'node_modules', '@test', 'dep-a');
      const secondParentDirectory = nativePath.join(rootDirectory, 'node_modules', '@test', 'dep-b');
      const firstSharedDirectory = nativePath.join(firstParentDirectory, 'node_modules', '@test', 'shared');
      const secondSharedDirectory = nativePath.join(secondParentDirectory, 'node_modules', '@test', 'shared');

      await fs.promises.mkdir(rootDirectory, { recursive: true });
      await fs.promises.writeFile(nativePath.join(rootDirectory, 'package-lock.json'), '{}');

      await writePackageJson(rootDirectory, {
        name: 'root-app',
        version: '1.0.0',
        type: 'module',
        dependencies: { '@test/dep-a': '^1.0.0', '@test/dep-b': '^1.0.0' }
      });
      await writePackageJson(firstParentDirectory, {
        name: '@test/dep-a',
        version: '1.0.0',
        type: 'module',
        travetto: {},
        dependencies: { '@test/shared': '^1.0.0' }
      });
      await writePackageJson(secondParentDirectory, {
        name: '@test/dep-b',
        version: '1.0.0',
        type: 'module',
        travetto: {},
        dependencies: { '@test/shared': '^2.0.0' }
      });
      await writePackageJson(firstSharedDirectory, {
        name: '@test/shared',
        version: '1.0.0',
        type: 'module',
        travetto: {}
      });
      await writePackageJson(secondSharedDirectory, {
        name: '@test/shared',
        version: '2.0.0',
        type: 'module',
        travetto: {}
      });

      const context = getManifestContext(rootDirectory);
      await assert.rejects(
        () => new PackageModuleVisitor(context, {}).visit(),
        (error: unknown) => {
          assert.instanceOf(error, Error);
          assert.match(error.message, /Duplicate package detected: @test\/shared/);
          assert.match(error.message, /1\.0\.0 at node_modules\/@test\/dep-a\/node_modules\/@test\/shared/);
          assert.match(error.message, /2\.0\.0 at node_modules\/@test\/dep-b\/node_modules\/@test\/shared/);
          return true;
        }
      );
    } finally {
      PackageUtil.clearCache();
      await fs.promises.rm(temporaryDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyWorkspaceVsInstalledCopyThrows() {
    const temporaryDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(nativePath.join(os.tmpdir(), 'manifest-dup-workspace-')))
    );
    try {
      const rootDirectory = nativePath.join(temporaryDirectory, 'ws');
      const workspaceSharedDirectory = nativePath.join(rootDirectory, 'packages', 'shared');
      const consumerDirectory = nativePath.join(rootDirectory, 'packages', 'consumer');
      const installedSharedDirectory = nativePath.join(consumerDirectory, 'node_modules', '@test', 'shared');

      await fs.promises.mkdir(rootDirectory, { recursive: true });
      await fs.promises.writeFile(nativePath.join(rootDirectory, 'package-lock.json'), '{}');

      await writePackageJson(rootDirectory, {
        name: 'workspace-root',
        version: '1.0.0',
        type: 'module',
        workspaces: ['packages/*']
      });
      await writePackageJson(workspaceSharedDirectory, {
        name: '@test/shared',
        version: '1.0.0',
        type: 'module',
        travetto: { workspaceInclude: true }
      });
      await writePackageJson(consumerDirectory, {
        name: '@test/consumer',
        version: '1.0.0',
        type: 'module',
        travetto: { workspaceInclude: true },
        dependencies: { '@test/shared': '^0.9.0' }
      });
      await writePackageJson(installedSharedDirectory, {
        name: '@test/shared',
        version: '0.9.0',
        type: 'module',
        travetto: {}
      });

      const context = getManifestContext(rootDirectory);
      await assert.rejects(
        () => new PackageModuleVisitor(context, { '@test/shared': workspaceSharedDirectory, '@test/consumer': consumerDirectory }).visit(),
        (error: unknown) => {
          assert.instanceOf(error, Error);
          assert.match(error.message, /Duplicate package detected: @test\/shared/);
          assert.match(error.message, /1\.0\.0 at packages\/shared/);
          assert.match(error.message, /0\.9\.0 at packages\/consumer\/node_modules\/@test\/shared/);
          return true;
        }
      );
    } finally {
      PackageUtil.clearCache();
      await fs.promises.rm(temporaryDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifySymlinkedIdenticalTargetDeduplicatesCleanly() {
    const temporaryDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(nativePath.join(os.tmpdir(), 'manifest-dup-symlink-')))
    );
    try {
      const rootDirectory = nativePath.join(temporaryDirectory, 'ws');
      const appDirectory = nativePath.join(rootDirectory, 'module', 'app');
      const dependencyDirectory = nativePath.join(rootDirectory, 'module', 'dep');
      const sharedDirectory = nativePath.join(rootDirectory, 'module', 'shared');

      await fs.promises.mkdir(rootDirectory, { recursive: true });
      await fs.promises.writeFile(nativePath.join(rootDirectory, 'package-lock.json'), '{}');

      await writePackageJson(rootDirectory, {
        name: 'workspace-root',
        version: '1.0.0',
        type: 'module',
        private: true,
        workspaces: ['module/*']
      });
      await writePackageJson(appDirectory, {
        name: '@test/app',
        version: '1.0.0',
        type: 'module',
        travetto: {},
        dependencies: { '@test/dep': '^1.0.0', '@test/shared': '^1.0.0' }
      });
      await writePackageJson(dependencyDirectory, {
        name: '@test/dep',
        version: '1.0.0',
        type: 'module',
        travetto: {},
        dependencies: { '@test/shared': '^1.0.0' }
      });
      await writePackageJson(sharedDirectory, {
        name: '@test/shared',
        version: '1.0.0',
        type: 'module',
        travetto: {}
      });

      const appSharedLink = nativePath.join(appDirectory, 'node_modules', '@test', 'shared');
      const appDependencyLink = nativePath.join(appDirectory, 'node_modules', '@test', 'dep');
      const dependencySharedLink = nativePath.join(dependencyDirectory, 'node_modules', '@test', 'shared');
      await fs.promises.mkdir(nativePath.dirname(appSharedLink), { recursive: true });
      await fs.promises.mkdir(nativePath.dirname(dependencySharedLink), { recursive: true });
      await fs.promises.symlink(sharedDirectory, appSharedLink, 'dir');
      await fs.promises.symlink(dependencyDirectory, appDependencyLink, 'dir');
      await fs.promises.symlink(sharedDirectory, dependencySharedLink, 'dir');

      const context = getManifestContext(appDirectory);
      const modules = [
        ...(await new PackageModuleVisitor(context, {
          '@test/app': appDirectory,
          '@test/dep': dependencyDirectory,
          '@test/shared': sharedDirectory
        }).visit())
      ];

      assert.deepStrictEqual(
        modules.map(module => module.name),
        ['@test/app', '@test/dep', '@test/shared']
      );
      const sharedModule = modules.find(module => module.name === '@test/shared');
      assert.strictEqual(sharedModule?.sourceFolder, 'module/shared');
      assert.strictEqual(sharedModule?.workspace, true);
    } finally {
      PackageUtil.clearCache();
      await fs.promises.rm(temporaryDirectory, { recursive: true, force: true });
    }
  }
}
