import assert from 'node:assert';
import fs from 'node:fs/promises';
import os from 'node:os';

import { type ManifestRoot, path } from '@travetto/manifest';
import { Suite, Test } from '@travetto/test';

import { WorkspaceLinkUtil } from '../src/workspace-links.ts';

@Suite()
class WorkspaceLinkTests {
  @Test()
  async verifyWorkspaceSymlinkSyncAndPruning() {
    const tempDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'workspace-links-test-'));
    try {
      const workspacePath = path.toPosix(tempDirectory);
      const outputDirectory = path.resolve(workspacePath, '.trv/output');
      const tscWorkspaceDirectory = path.resolve(workspacePath, '.trv/tsc-workspace');
      const typingsDirectory = path.resolve(workspacePath, '.trv/types');
      const outputLinkDirectory = WorkspaceLinkUtil.getOutputDirectory(tscWorkspaceDirectory);
      const typesLinkDirectory = WorkspaceLinkUtil.getTypesDirectory(tscWorkspaceDirectory);

      for (const root of [outputDirectory, typingsDirectory]) {
        await fs.mkdir(path.resolve(root, 'node_modules/@scope/mono'), { recursive: true });
        await fs.mkdir(path.resolve(root, 'node_modules/@scope/pkg-a'), { recursive: true });
        await fs.mkdir(path.resolve(root, 'node_modules/@scope/pkg-b'), { recursive: true });
        await fs.mkdir(path.resolve(root, 'node_modules/unscoped-pkg'), { recursive: true });
        await fs.mkdir(path.resolve(root, 'node_modules/@removed/only'), { recursive: true });
        await fs.mkdir(path.resolve(root, 'node_modules/@travetto/external'), { recursive: true });
      }

      // Simulate upgrading from an older build where .trv/tsc-workspace itself was a symlink
      await fs.symlink('output/node_modules/@scope/mono', tscWorkspaceDirectory);

      // Real files in root module and external dependency must never be pruned
      await fs.writeFile(path.resolve(outputDirectory, 'node_modules/@scope/mono/manifest.json'), '{}', 'utf8');
      await fs.writeFile(
        path.resolve(outputDirectory, 'node_modules/@travetto/external/index.js'),
        'export const external = true;',
        'utf8'
      );

      const createModule = (name: string, sourceFolder: string, workspace: boolean): ManifestRoot['modules'][string] => ({
        name,
        version: '1.0.0',
        workspace,
        production: true,
        sourceFolder,
        outputFolder: `node_modules/${name}`,
        roles: ['std'],
        parents: [],
        files: {}
      });

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: '@scope/mono', path: workspacePath, mono: true, manager: 'npm' },
        build: {
          compilerUrl: 'http://localhost:20000',
          outputFolder: '.trv/output',
          tscWorkspace: '.trv/tsc-workspace',
          toolFolder: '.trv/tool',
          typesFolder: '.trv/types'
        },
        main: { name: '@scope/mono', folder: '', version: '0.0.0' },
        modules: {
          '@scope/mono': createModule('@scope/mono', '', true),
          '@scope/pkg-a': createModule('@scope/pkg-a', 'module/pkg-a', true),
          '@scope/pkg-b': createModule('@scope/pkg-b', 'module/pkg-b', true),
          'unscoped-pkg': createModule('unscoped-pkg', 'module/unscoped', true),
          '@removed/only': createModule('@removed/only', 'related/only', true),
          '@travetto/external': createModule('@travetto/external', 'node_modules/@travetto/external', false)
        }
      };

      await WorkspaceLinkUtil.syncWorkspaceOutputs(manifest, outputDirectory, tscWorkspaceDirectory, typingsDirectory);
      // Idempotent second run
      await WorkspaceLinkUtil.syncWorkspaceOutputs(manifest, outputDirectory, tscWorkspaceDirectory, typingsDirectory);

      const tscRootStat = await fs.lstat(tscWorkspaceDirectory);
      assert.strictEqual(tscRootStat.isSymbolicLink(), false);
      assert.strictEqual(tscRootStat.isDirectory(), true);
      await assert.rejects(fs.lstat(path.resolve(outputDirectory, 'node_modules/@scope/mono/js')));

      for (const [linkRootDirectory, targetRoot, targetRel] of [
        [outputLinkDirectory, outputDirectory, '../output/node_modules/@scope/mono'],
        [typesLinkDirectory, typingsDirectory, '../types/node_modules/@scope/mono']
      ] as const) {
        const rootLinkStat = await fs.lstat(linkRootDirectory);
        assert.strictEqual(rootLinkStat.isSymbolicLink(), true);
        if (process.platform !== 'win32') {
          assert.strictEqual(path.toPosix(await fs.readlink(linkRootDirectory)), targetRel);
        }

        for (const [sourceFolder, packageName] of [
          ['module/pkg-a', '@scope/pkg-a'],
          ['module/pkg-b', '@scope/pkg-b'],
          ['module/unscoped', 'unscoped-pkg'],
          ['related/only', '@removed/only'],
          ['node_modules/@travetto/external', '@travetto/external']
        ]) {
          const linkPath = path.resolve(linkRootDirectory, sourceFolder);
          const stat = await fs.lstat(linkPath);
          assert.strictEqual(stat.isSymbolicLink(), true);
          assert.strictEqual(
            path.toPosix(await fs.realpath(linkPath)),
            path.toPosix(await fs.realpath(path.resolve(targetRoot, 'node_modules', packageName)))
          );
        }
      }

      // Writing through .trv/tsc-workspace/{js,types} lands directly in .trv/output and .trv/types
      await fs.writeFile(path.resolve(outputLinkDirectory, 'DOC.js'), 'export const doc = true;', 'utf8');
      await fs.writeFile(path.resolve(outputLinkDirectory, 'module/pkg-a/index.js'), 'export const a = 1;', 'utf8');
      await fs.writeFile(path.resolve(typesLinkDirectory, 'module/pkg-a/index.d.ts'), 'export declare const a: number;', 'utf8');
      assert.strictEqual(
        await fs.readFile(path.resolve(outputDirectory, 'node_modules/@scope/mono/DOC.js'), 'utf8'),
        'export const doc = true;'
      );
      assert.strictEqual(
        await fs.readFile(path.resolve(outputDirectory, 'node_modules/@scope/pkg-a/index.js'), 'utf8'),
        'export const a = 1;'
      );
      assert.strictEqual(
        await fs.readFile(path.resolve(typingsDirectory, 'node_modules/@scope/pkg-a/index.d.ts'), 'utf8'),
        'export declare const a: number;'
      );

      // Prune removed modules while preserving root files and real external directory
      delete manifest.modules['@scope/pkg-b'];
      delete manifest.modules['unscoped-pkg'];
      delete manifest.modules['@removed/only'];

      await WorkspaceLinkUtil.syncWorkspaceOutputs(manifest, outputDirectory, tscWorkspaceDirectory, typingsDirectory);

      for (const linkRootDirectory of [outputLinkDirectory, typesLinkDirectory]) {
        assert.strictEqual((await fs.lstat(path.resolve(linkRootDirectory, 'module/pkg-a'))).isSymbolicLink(), true);
        await assert.rejects(fs.lstat(path.resolve(linkRootDirectory, 'module/pkg-b')));
        await assert.rejects(fs.lstat(path.resolve(linkRootDirectory, 'module/unscoped')));
        await assert.rejects(fs.lstat(path.resolve(linkRootDirectory, 'related')));
      }

      const preservedExternalStat = await fs.lstat(path.resolve(outputDirectory, 'node_modules/@travetto/external'));
      assert.strictEqual(preservedExternalStat.isSymbolicLink(), false);
      assert.strictEqual(preservedExternalStat.isDirectory(), true);
      assert.strictEqual(
        await fs.readFile(path.resolve(outputDirectory, 'node_modules/@travetto/external/index.js'), 'utf8'),
        'export const external = true;'
      );
      assert.strictEqual(await fs.readFile(path.resolve(outputDirectory, 'node_modules/@scope/mono/manifest.json'), 'utf8'), '{}');
    } finally {
      await fs.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifySinglePackageRootNoCircularSymlink() {
    const tempDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'single-package-links-test-'));
    try {
      const workspacePath = path.toPosix(tempDirectory);
      const outputDirectory = path.resolve(workspacePath, '.trv/output');
      const tscWorkspaceDirectory = path.resolve(workspacePath, '.trv/tsc-workspace');
      const typingsDirectory = path.resolve(workspacePath, '.trv/types');
      const outputLinkDirectory = WorkspaceLinkUtil.getOutputDirectory(tscWorkspaceDirectory);
      const typesLinkDirectory = WorkspaceLinkUtil.getTypesDirectory(tscWorkspaceDirectory);

      for (const root of [outputDirectory, typingsDirectory]) {
        await fs.mkdir(path.resolve(root, 'node_modules/my-app/src'), { recursive: true });
        await fs.mkdir(path.resolve(root, 'node_modules/@travetto/runtime'), { recursive: true });
      }
      await fs.writeFile(path.resolve(outputDirectory, 'node_modules/@travetto/runtime/marker.js'), 'export {};', 'utf8');

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'my-app', path: workspacePath, mono: false, manager: 'npm' },
        build: {
          compilerUrl: 'http://localhost:20000',
          outputFolder: '.trv/output',
          tscWorkspace: '.trv/tsc-workspace',
          toolFolder: '.trv/tool',
          typesFolder: '.trv/types'
        },
        main: { name: 'my-app', folder: '', version: '1.0.0' },
        modules: {
          'my-app': {
            main: true,
            name: 'my-app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: '',
            outputFolder: 'node_modules/my-app',
            roles: ['std'],
            parents: [],
            files: {
              src: [['src/main.ts', 'ts', 1000]]
            }
          },
          '@travetto/runtime': {
            name: '@travetto/runtime',
            version: '8.0.0',
            workspace: false,
            production: true,
            sourceFolder: 'node_modules/@travetto/runtime',
            outputFolder: 'node_modules/@travetto/runtime',
            roles: ['std'],
            parents: ['my-app'],
            files: {}
          }
        }
      };

      await WorkspaceLinkUtil.syncWorkspaceOutputs(manifest, outputDirectory, tscWorkspaceDirectory, typingsDirectory);

      const singleTscRootStat = await fs.lstat(tscWorkspaceDirectory);
      assert.strictEqual(singleTscRootStat.isSymbolicLink(), false);
      assert.strictEqual(singleTscRootStat.isDirectory(), true);

      for (const [linkRootDirectory, targetRoot, targetRel] of [
        [outputLinkDirectory, outputDirectory, '../output/node_modules/my-app'],
        [typesLinkDirectory, typingsDirectory, '../types/node_modules/my-app']
      ] as const) {
        assert.strictEqual((await fs.lstat(linkRootDirectory)).isSymbolicLink(), true);
        if (process.platform !== 'win32') {
          assert.strictEqual(path.toPosix(await fs.readlink(linkRootDirectory)), targetRel);
        }

        const externalLinkPath = path.resolve(linkRootDirectory, 'node_modules/@travetto/runtime');
        assert.strictEqual((await fs.lstat(externalLinkPath)).isSymbolicLink(), true);
        if (process.platform !== 'win32') {
          assert.strictEqual(path.toPosix(await fs.readlink(externalLinkPath)), '../../../@travetto/runtime');
        }
        assert.strictEqual(
          path.toPosix(await fs.realpath(externalLinkPath)),
          path.toPosix(await fs.realpath(path.resolve(targetRoot, 'node_modules/@travetto/runtime')))
        );

        // No circular my-app link inside node_modules/
        await assert.rejects(fs.lstat(path.resolve(targetRoot, 'node_modules/my-app/node_modules/my-app')));
      }

      // Writing through .trv/tsc-workspace/{js,types} lands in .trv/output and .trv/types
      await fs.writeFile(path.resolve(outputLinkDirectory, '__index__.js'), 'export const root = true;', 'utf8');
      await fs.writeFile(path.resolve(outputLinkDirectory, 'src/main.js'), 'export const main = true;', 'utf8');
      await fs.writeFile(path.resolve(typesLinkDirectory, 'src/main.d.ts'), 'export declare const main: boolean;', 'utf8');
      assert.strictEqual(
        await fs.readFile(path.resolve(outputDirectory, 'node_modules/my-app/__index__.js'), 'utf8'),
        'export const root = true;'
      );
      assert.strictEqual(
        await fs.readFile(path.resolve(outputDirectory, 'node_modules/my-app/src/main.js'), 'utf8'),
        'export const main = true;'
      );
      assert.strictEqual(
        await fs.readFile(path.resolve(typingsDirectory, 'node_modules/my-app/src/main.d.ts'), 'utf8'),
        'export declare const main: boolean;'
      );
      assert.strictEqual(
        await fs.readFile(path.resolve(outputDirectory, 'node_modules/@travetto/runtime/marker.js'), 'utf8'),
        'export {};'
      );
    } finally {
      await fs.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyExternalAndTraversalSourceFoldersAreSkipped() {
    const baseDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'external-links-guard-test-'));
    try {
      const workspacePath = path.toPosix(path.resolve(baseDirectory, 'workspace'));
      const externalDirectory = path.toPosix(path.resolve(baseDirectory, 'external-pkg'));
      const traversalTargetDirectory = path.toPosix(path.resolve(baseDirectory, 'escaped-pkg'));

      await fs.mkdir(workspacePath, { recursive: true });
      await fs.mkdir(externalDirectory, { recursive: true });
      await fs.mkdir(traversalTargetDirectory, { recursive: true });
      await fs.writeFile(path.resolve(externalDirectory, 'keep.txt'), 'external', 'utf8');
      await fs.writeFile(path.resolve(traversalTargetDirectory, 'keep.txt'), 'escaped', 'utf8');

      const outputDirectory = path.resolve(workspacePath, '.trv/output');
      const tscWorkspaceDirectory = path.resolve(workspacePath, '.trv/tsc-workspace');
      const typingsDirectory = path.resolve(workspacePath, '.trv/types');

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'app', path: workspacePath, mono: false, manager: 'npm' },
        build: {
          compilerUrl: 'http://localhost:20000',
          outputFolder: '.trv/output',
          tscWorkspace: '.trv/tsc-workspace',
          toolFolder: '.trv/tool',
          typesFolder: '.trv/types'
        },
        main: { name: 'app', folder: '', version: '1.0.0' },
        modules: {
          app: {
            main: true,
            name: 'app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: '',
            outputFolder: 'node_modules/app',
            roles: ['std'],
            parents: [],
            files: {}
          },
          '@ext/absolute': {
            name: '@ext/absolute',
            version: '1.0.0',
            workspace: false,
            production: true,
            sourceFolder: externalDirectory,
            outputFolder: 'node_modules/@ext/absolute',
            roles: ['std'],
            parents: ['app'],
            files: {}
          },
          '@ext/traversal': {
            name: '@ext/traversal',
            version: '1.0.0',
            workspace: false,
            production: true,
            sourceFolder: '../../../../escaped-pkg',
            outputFolder: 'node_modules/@ext/traversal',
            roles: ['std'],
            parents: ['app'],
            files: {}
          }
        }
      };

      await WorkspaceLinkUtil.syncWorkspaceOutputs(manifest, outputDirectory, tscWorkspaceDirectory, typingsDirectory);

      // External and traversal directories must remain real directories with their original files intact
      assert.strictEqual((await fs.lstat(externalDirectory)).isSymbolicLink(), false);
      assert.strictEqual(await fs.readFile(path.resolve(externalDirectory, 'keep.txt'), 'utf8'), 'external');
      assert.strictEqual((await fs.lstat(traversalTargetDirectory)).isSymbolicLink(), false);
      assert.strictEqual(await fs.readFile(path.resolve(traversalTargetDirectory, 'keep.txt'), 'utf8'), 'escaped');
    } finally {
      await fs.rm(baseDirectory, { recursive: true, force: true });
    }
  }
}
