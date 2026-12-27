import fs from 'node:fs';
import os from 'node:os';

import { getManifestContext, PackageUtil, path } from '@travetto/manifest';
import { assert, Suite, Test } from '@travetto/test';

import { PackageModuleVisitor } from '../src/dependencies.ts';

@Suite()
class PackageResolutionTests {
  @Test()
  async verifyNestedDependencyResolutionFromParentRoot() {
    const temporaryDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'manifest-package-test-')))
    );
    try {
      const rootDirectory = path.join(temporaryDirectory, 'a');
      const dependencyDirectory = path.join(rootDirectory, 'node_modules', 'sample-dep');
      const scopedDependencyDirectory = path.join(rootDirectory, 'node_modules', '@scope', 'nested-dep');
      const hiddenExportsDirectory = path.join(rootDirectory, 'node_modules', 'hidden-exports-dep');

      await fs.promises.mkdir(dependencyDirectory, { recursive: true });
      await fs.promises.mkdir(scopedDependencyDirectory, { recursive: true });
      await fs.promises.mkdir(hiddenExportsDirectory, { recursive: true });

      await fs.promises.writeFile(path.join(rootDirectory, 'package.json'), JSON.stringify({ name: 'root-a', type: 'module' }));
      await fs.promises.writeFile(
        path.join(dependencyDirectory, 'package.json'),
        JSON.stringify({ name: 'sample-dep', version: '1.0.0', type: 'module', main: './index.js' })
      );
      await fs.promises.writeFile(path.join(dependencyDirectory, 'index.js'), 'export default 1;\n');
      await fs.promises.writeFile(
        path.join(scopedDependencyDirectory, 'package.json'),
        JSON.stringify({ name: '@scope/nested-dep', version: '1.0.0', type: 'module' })
      );
      await fs.promises.writeFile(
        path.join(hiddenExportsDirectory, 'package.json'),
        JSON.stringify({
          name: 'hidden-exports-dep',
          version: '1.0.0',
          type: 'module',
          exports: { './only': './only.js' }
        })
      );
      await fs.promises.writeFile(path.join(hiddenExportsDirectory, 'only.js'), 'export default 2;\n');

      const resolvedImport = path.toPosix(PackageUtil.resolveImport('sample-dep/package.json', rootDirectory));
      assert.strictEqual(resolvedImport, path.join(dependencyDirectory, 'package.json'));

      assert.strictEqual(PackageUtil.resolvePackagePath('sample-dep', rootDirectory), dependencyDirectory);
      assert.strictEqual(PackageUtil.resolvePackagePath('@scope/nested-dep', rootDirectory), scopedDependencyDirectory);
      assert.strictEqual(PackageUtil.resolvePackagePath('hidden-exports-dep', rootDirectory), hiddenExportsDirectory);
    } finally {
      PackageUtil.clearCache();
      await fs.promises.rm(temporaryDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyPackageModuleVisitorResolvesNestedDependencies() {
    const temporaryDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'manifest-visitor-test-')))
    );
    try {
      const rootDirectory = path.join(temporaryDirectory, 'a');
      const firstDependencyDirectory = path.join(rootDirectory, 'node_modules', '@test', 'dep-a');
      const secondDependencyDirectory = path.join(firstDependencyDirectory, 'node_modules', '@test', 'dep-b');

      await fs.promises.mkdir(secondDependencyDirectory, { recursive: true });
      await fs.promises.writeFile(path.join(rootDirectory, 'package-lock.json'), '{}');
      await fs.promises.writeFile(
        path.join(rootDirectory, 'package.json'),
        JSON.stringify({
          name: 'root-app',
          version: '1.0.0',
          type: 'module',
          dependencies: { '@test/dep-a': '1.0.0' }
        })
      );
      await fs.promises.writeFile(
        path.join(firstDependencyDirectory, 'package.json'),
        JSON.stringify({
          name: '@test/dep-a',
          version: '1.0.0',
          type: 'module',
          travetto: {},
          dependencies: { '@test/dep-b': '1.0.0' }
        })
      );
      await fs.promises.writeFile(
        path.join(secondDependencyDirectory, 'package.json'),
        JSON.stringify({
          name: '@test/dep-b',
          version: '1.0.0',
          type: 'module',
          travetto: {}
        })
      );

      const context = getManifestContext(rootDirectory);
      const modules = [...(await new PackageModuleVisitor(context, {}).visit())];
      const moduleNames = modules.map(item => item.name);

      assert.deepStrictEqual(moduleNames, ['@test/dep-a', '@test/dep-b', 'root-app']);
    } finally {
      PackageUtil.clearCache();
      await fs.promises.rm(temporaryDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyPnpmWorkspaceDetectionAndTrvModuleResolution() {
    const temporaryDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'manifest-pnpm-ctx-')))
    );
    const previousModule = process.env.TRV_MODULE;
    try {
      const workspaceRoot = path.join(temporaryDirectory, 'mono');
      const packageDirectory = path.join(workspaceRoot, 'packages', 'alpha');
      const otherDirectory = path.join(workspaceRoot, 'apps', 'web');

      await fs.promises.mkdir(path.join(packageDirectory, 'src'), { recursive: true });
      await fs.promises.mkdir(path.join(otherDirectory, 'src'), { recursive: true });

      await fs.promises.writeFile(
        path.join(workspaceRoot, 'package.json'),
        JSON.stringify({ name: 'pnpm-mono-root', type: 'module', private: true })
      );
      await fs.promises.writeFile(path.join(workspaceRoot, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n  - apps/web\n");
      await fs.promises.writeFile(path.join(workspaceRoot, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
      await fs.promises.writeFile(
        path.join(packageDirectory, 'package.json'),
        JSON.stringify({ name: '@scope/alpha', version: '1.0.0', type: 'module' })
      );
      await fs.promises.writeFile(
        path.join(otherDirectory, 'package.json'),
        JSON.stringify({ name: '@scope/web', version: '1.0.0', type: 'module' })
      );
      await fs.promises.mkdir(path.join(workspaceRoot, '.trv', 'output'), { recursive: true });
      await fs.promises.writeFile(
        path.join(workspaceRoot, '.trv', 'output', 'workspaces.json'),
        JSON.stringify([
          { name: '@scope/alpha', path: packageDirectory },
          { name: '@scope/web', path: otherDirectory }
        ])
      );

      delete process.env.TRV_MODULE;
      const memberContext = getManifestContext(path.join(packageDirectory, 'src'));
      assert.strictEqual(memberContext.workspace.mono, true);
      assert.strictEqual(memberContext.workspace.manager, 'pnpm');
      assert.strictEqual(memberContext.workspace.path, workspaceRoot);
      assert.strictEqual(memberContext.main.name, '@scope/alpha');
      assert.strictEqual(memberContext.main.folder, 'packages/alpha');

      // Resolve TRV_MODULE directly from workspace package paths without root node_modules
      process.env.TRV_MODULE = '@scope/web';
      const targetedContext = getManifestContext(workspaceRoot);
      assert.strictEqual(targetedContext.workspace.mono, true);
      assert.strictEqual(targetedContext.main.name, '@scope/web');
      assert.strictEqual(targetedContext.main.folder, 'apps/web');

      process.env.TRV_MODULE = 'pnpm-mono-root';
      const rootTargetContext = getManifestContext(packageDirectory);
      assert.strictEqual(rootTargetContext.main.name, 'pnpm-mono-root');
      assert.strictEqual(rootTargetContext.main.folder, '');
    } finally {
      if (previousModule === undefined) {
        delete process.env.TRV_MODULE;
      } else {
        process.env.TRV_MODULE = previousModule;
      }
      PackageUtil.clearCache();
      await fs.promises.rm(temporaryDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  verifyWarnsOnNonStandardEntryPoints() {
    const warnings: string[] = [];
    const originalWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.join(' '));
    };
    try {
      PackageModuleVisitor.warnNonStandardEntryPoints(
        {
          name: 'standard-pkg',
          version: '1.0.0',
          main: './dist/index.js',
          exports: {
            '.': { types: './dist/index.d.ts', default: './dist/index.js' },
            './client': './dist/src/client.js',
            './jsx-runtime': './dist/support/jsx-runtime.js',
            './tsconfig.json': './tsconfig.json',
            './package.json': './package.json'
          }
        },
        'dist'
      );
      assert.strictEqual(warnings.length, 0);

      PackageModuleVisitor.warnNonStandardEntryPoints(
        {
          name: 'custom-entry-pkg',
          version: '1.0.0',
          main: './dist/server.js',
          exports: {
            '.': './dist/server.js',
            './worker': './dist/lib/worker.js'
          }
        },
        'dist'
      );
      assert.strictEqual(warnings.length, 2);
      assert.ok(warnings[0].includes('custom-entry-pkg'));
      assert.ok(warnings[0].includes('./dist/server.js'));
      assert.ok(warnings[1].includes('./dist/lib/worker.js'));
    } finally {
      console.warn = originalWarn;
    }
  }
}
