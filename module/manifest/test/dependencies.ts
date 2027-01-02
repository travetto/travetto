import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';

import { getManifestContext, PackageModuleVisitor, PackageUtil, path } from '@travetto/manifest';
import { Suite, Test } from '@travetto/test';

async function writePackageJson(directory: string, content: Record<string, unknown>): Promise<void> {
  await fs.promises.mkdir(directory, { recursive: true });
  await fs.promises.writeFile(path.join(directory, 'package.json'), JSON.stringify(content, undefined, 2));
}

@Suite()
class PackageDependencyTests {
  @Test()
  async verifyNestedVersionConflictThrows() {
    const temporaryDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'manifest-dup-nested-')))
    );
    try {
      const rootDirectory = path.join(temporaryDirectory, 'app');
      const firstParentDirectory = path.join(rootDirectory, 'node_modules', '@test', 'dep-a');
      const secondParentDirectory = path.join(rootDirectory, 'node_modules', '@test', 'dep-b');
      const firstSharedDirectory = path.join(firstParentDirectory, 'node_modules', '@test', 'shared');
      const secondSharedDirectory = path.join(secondParentDirectory, 'node_modules', '@test', 'shared');

      await fs.promises.mkdir(rootDirectory, { recursive: true });
      await fs.promises.writeFile(path.join(rootDirectory, 'package-lock.json'), '{}');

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
          assert(error instanceof Error);
          assert(/Duplicate package detected: @test\/shared/.test(error.message));
          assert(/1\.0\.0 at node_modules\/@test\/dep-a\/node_modules\/@test\/shared/.test(error.message));
          assert(/2\.0\.0 at node_modules\/@test\/dep-b\/node_modules\/@test\/shared/.test(error.message));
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
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'manifest-dup-workspace-')))
    );
    try {
      const rootDirectory = path.join(temporaryDirectory, 'ws');
      const workspaceSharedDirectory = path.join(rootDirectory, 'packages', 'shared');
      const consumerDirectory = path.join(rootDirectory, 'packages', 'consumer');
      const installedSharedDirectory = path.join(consumerDirectory, 'node_modules', '@test', 'shared');

      await fs.promises.mkdir(rootDirectory, { recursive: true });
      await fs.promises.writeFile(path.join(rootDirectory, 'package-lock.json'), '{}');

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
          assert(error instanceof Error);
          assert(/Duplicate package detected: @test\/shared/.test(error.message));
          assert(/1\.0\.0 at packages\/shared/.test(error.message));
          assert(/0\.9\.0 at packages\/consumer\/node_modules\/@test\/shared/.test(error.message));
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
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'manifest-dup-symlink-')))
    );
    try {
      const rootDirectory = path.join(temporaryDirectory, 'ws');
      const appDirectory = path.join(rootDirectory, 'module', 'app');
      const dependencyDirectory = path.join(rootDirectory, 'module', 'dep');
      const sharedDirectory = path.join(rootDirectory, 'module', 'shared');

      await fs.promises.mkdir(rootDirectory, { recursive: true });
      await fs.promises.writeFile(path.join(rootDirectory, 'package-lock.json'), '{}');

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

      const appSharedLink = path.join(appDirectory, 'node_modules', '@test', 'shared');
      const appDependencyLink = path.join(appDirectory, 'node_modules', '@test', 'dep');
      const dependencySharedLink = path.join(dependencyDirectory, 'node_modules', '@test', 'shared');
      await fs.promises.mkdir(path.dirname(appSharedLink), { recursive: true });
      await fs.promises.mkdir(path.dirname(dependencySharedLink), { recursive: true });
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

  @Test()
  async verifyWorkspaceIncludeFalseExcludesPackage() {
    const temporaryDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'manifest-workspace-exclude-')))
    );
    try {
      const includedDirectory = path.join(temporaryDirectory, 'packages', 'included');
      const excludedDirectory = path.join(temporaryDirectory, 'packages', 'excluded');

      await fs.promises.writeFile(path.join(temporaryDirectory, 'pnpm-workspace.yaml'), 'packages:\n  - "packages/*"\n', 'utf8');
      await fs.promises.writeFile(path.join(temporaryDirectory, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n', 'utf8');
      await writePackageJson(temporaryDirectory, {
        name: 'workspace-root',
        version: '1.0.0',
        private: true,
        type: 'module'
      });
      await writePackageJson(includedDirectory, {
        name: '@test/included',
        version: '1.0.0',
        type: 'module'
      });
      await writePackageJson(excludedDirectory, {
        name: '@test/excluded',
        version: '1.0.0',
        type: 'module',
        travetto: { workspaceInclude: false }
      });

      const context = getManifestContext(temporaryDirectory);
      const workspaces = PackageUtil.queryWorkspaces(context);
      assert.deepStrictEqual(
        workspaces.map(entry => entry.name),
        ['@test/included']
      );
    } finally {
      PackageUtil.clearCache();
      await fs.promises.rm(temporaryDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyWorkspaceExportsRequiresPackageJson() {
    const temporaryDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'manifest-exports-check-')))
    );
    try {
      await writePackageJson(temporaryDirectory, {
        name: '@test/missing-pkg-export',
        version: '1.0.0',
        type: 'module',
        exports: { '.': './dist/index.js' }
      });

      const context = getManifestContext(temporaryDirectory);
      await assert.rejects(
        () => new PackageModuleVisitor(context, {}).visit(),
        /defines "exports" without exposing "\.\/package\.json": "\.\/package\.json"/
      );

      PackageUtil.clearCache();
      await writePackageJson(temporaryDirectory, {
        name: '@test/missing-pkg-export',
        version: '1.0.0',
        type: 'module',
        exports: { '.': './dist/index.js', './package.json': './package.json' }
      });

      const modules = [...(await new PackageModuleVisitor(context, {}).visit())];
      assert.strictEqual(modules.length, 1);
      assert.strictEqual(modules[0].name, '@test/missing-pkg-export');
    } finally {
      PackageUtil.clearCache();
      await fs.promises.rm(temporaryDirectory, { recursive: true, force: true });
    }
  }
}
