import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';

import { getManifestContext, PackageUtil, path } from '@travetto/manifest';
import { Suite, Test } from '@travetto/test';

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
}
