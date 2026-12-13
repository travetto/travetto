import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';

import { ManifestIndex, type ManifestRoot, PackageUtil, path } from '@travetto/manifest';
import { Suite, Test } from '@travetto/test';

function buildTestManifest(workspacePath: string): ManifestRoot {
  return {
    generated: Date.now(),
    workspace: {
      name: 'test-workspace',
      path: workspacePath,
      mono: true,
      manager: 'pnpm'
    },
    build: {
      compilerUrl: 'http://localhost:20000',
      outputFolder: '.trv/output',
      toolFolder: '.trv/tool',
      typesFolder: '.trv/types'
    },
    main: {
      name: '@test/main',
      folder: 'module/main',
      version: '1.0.0'
    },
    modules: {
      '@test/owner': {
        name: '@test/owner',
        version: '1.0.0',
        workspace: true,
        production: true,
        sourceFolder: 'module/owner',
        outputFolder: 'node_modules/@test/owner',
        roles: [],
        parents: [],
        files: {}
      },
      '@test/main': {
        name: '@test/main',
        version: '1.0.0',
        main: true,
        workspace: true,
        production: true,
        sourceFolder: 'module/main',
        outputFolder: 'node_modules/@test/main',
        roles: [],
        parents: [],
        files: {}
      },
      '@test/tool': {
        name: '@test/tool',
        version: '1.0.0',
        workspace: true,
        production: false,
        sourceFolder: 'module/tool',
        outputFolder: 'node_modules/@test/tool',
        roles: [],
        parents: [],
        files: {}
      }
    }
  };
}

@Suite()
class ManifestIndexCommandTests {
  @Test()
  async verifyResolvePackageCommandUsesPackageResolution() {
    const temporaryDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'manifest-cmd-test-')))
    );
    try {
      const workspacePath = path.join(temporaryDirectory, 'ws');
      const ownerPath = path.join(workspacePath, 'module', 'owner');
      const toolPath = path.join(workspacePath, 'module', 'tool');
      const stringDependencyPath = path.join(ownerPath, 'node_modules', 'string-bin-pkg');
      const storePackagePath = path.join(workspacePath, 'node_modules', '.pnpm', 'ox-tool@1.0.0', 'node_modules', 'ox-tool');
      const linkedDependencyPath = path.join(ownerPath, 'node_modules', 'ox-tool');

      await fs.promises.mkdir(ownerPath, { recursive: true });
      await fs.promises.mkdir(toolPath, { recursive: true });
      await fs.promises.mkdir(path.join(stringDependencyPath, 'bin'), { recursive: true });
      await fs.promises.mkdir(path.join(storePackagePath, 'dist'), { recursive: true });
      await fs.promises.mkdir(path.join(storePackagePath, 'bin'), { recursive: true });

      await fs.promises.writeFile(
        path.join(toolPath, 'package.json'),
        JSON.stringify({ name: '@test/tool', version: '1.0.0', bin: { 'tool-cli': 'bin/tool-cli.js' } })
      );
      await fs.promises.writeFile(
        path.join(stringDependencyPath, 'package.json'),
        JSON.stringify({ name: 'string-bin-pkg', version: '1.0.0', bin: 'bin/string-cli.js' })
      );
      await fs.promises.writeFile(
        path.join(storePackagePath, 'package.json'),
        JSON.stringify({
          name: 'ox-tool',
          version: '1.0.0',
          type: 'module',
          exports: { '.': './dist/index.js' },
          bin: { 'ox-tool': 'bin/ox-tool.js', 'ox-extra': 'bin/ox-extra.js' }
        })
      );
      await fs.promises.writeFile(path.join(storePackagePath, 'dist', 'index.js'), 'export default 1;\n');
      await fs.promises.symlink(storePackagePath, linkedDependencyPath, 'dir');

      const index = new ManifestIndex(buildTestManifest(workspacePath));
      const ownerModule = index.getModule('@test/owner');
      assert(ownerModule);

      // Resolves from manifest module directly (explicit and default command)
      assert.strictEqual(index.resolvePackageCommand('@test/tool', 'tool-cli'), path.join(toolPath, 'bin', 'tool-cli.js'));
      assert.strictEqual(index.resolvePackageCommand('@test/tool'), path.join(toolPath, 'bin', 'tool-cli.js'));

      // Resolves unhoisted dependency via owner module (string bin + .pnpm-stored map bin)
      assert.strictEqual(
        index.resolvePackageCommand('string-bin-pkg', undefined, ownerModule),
        path.join(stringDependencyPath, 'bin', 'string-cli.js')
      );
      assert.strictEqual(
        index.resolvePackageCommand('ox-tool', 'ox-extra', '@test/owner'),
        path.join(storePackagePath, 'bin', 'ox-extra.js')
      );

      // Throws when command does not exist in package bin
      assert.throws(
        () => index.resolvePackageCommand('@test/tool', 'missing-cmd'),
        /Command "missing-cmd" not found in package "@test\/tool"/
      );
    } finally {
      PackageUtil.clearCache();
      await fs.promises.rm(temporaryDirectory, { recursive: true, force: true });
    }
  }
}
