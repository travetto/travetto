import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';

import {
  type ManifestContext,
  ManifestIndex,
  ManifestModuleUtil,
  type ManifestRoot,
  ManifestUtil,
  type PackageModule,
  PackageUtil,
  path
} from '@travetto/manifest';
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

  @Test()
  async verifyStructuralManifestAndLocation() {
    const temporaryDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'manifest-struct-test-')))
    );
    try {
      assert.deepStrictEqual(ManifestModuleUtil.transformFile('src/service.ts'), ['src/service.ts', 'ts']);
      assert.deepStrictEqual(ManifestModuleUtil.transformFile('test/service.ts'), ['test/service.ts', 'ts', 'test']);
      assert.deepStrictEqual(ManifestModuleUtil.transformFile('DOC.tsx'), ['DOC.tsx', 'ts', 'doc']);

      const singleManifest: ManifestRoot = {
        ...buildTestManifest(temporaryDirectory),
        workspace: { name: '@test/main', path: temporaryDirectory, mono: false, manager: 'npm' }
      };
      assert.strictEqual(
        ManifestUtil.getManifestLocation(singleManifest, '@test/main'),
        path.join(temporaryDirectory, '.trv', 'manifest.json')
      );

      const monoManifest = buildTestManifest(temporaryDirectory);
      monoManifest.modules['@test/owner'].files = {
        src: [ManifestModuleUtil.transformFile('src/service.ts')],
        test: [ManifestModuleUtil.transformFile('test/service.ts')],
        doc: [ManifestModuleUtil.transformFile('DOC.tsx')]
      };
      monoManifest.modules['@test/main'].files = {
        src: [ManifestModuleUtil.transformFile('src/main.ts')]
      };

      assert.strictEqual(ManifestUtil.getManifestLocation(monoManifest), path.join(temporaryDirectory, '.trv', 'manifest.json'));
      assert.strictEqual(
        ManifestUtil.getManifestLocation(monoManifest, 'test-workspace'),
        path.join(temporaryDirectory, '.trv', 'manifest.json')
      );
      assert.strictEqual(
        ManifestUtil.getManifestLocation(monoManifest, '@test/owner'),
        path.join(temporaryDirectory, '.trv', 'manifests', '@test/owner.json')
      );

      const index = new ManifestIndex(monoManifest);
      assert.strictEqual(index.getFromImport('@test/owner/src/service.ts')?.role, 'std');
      assert.strictEqual(index.getFromImport('@test/owner/test/service.ts')?.role, 'test');
      assert.strictEqual(index.getFromImport('@test/owner/DOC.tsx')?.role, 'doc');

      // Update manifest structurally and verify writeManifest / readManifestSync / reinitForModule
      ManifestUtil.updateManifest(monoManifest, '@test/main', 'test/added.ts', 'create');
      ManifestUtil.updateManifest(monoManifest, '@test/main', 'src/extra.ts', 'create');
      assert.deepStrictEqual(monoManifest.modules['@test/main'].files.test, [['test/added.ts', 'ts', 'test']]);
      assert.deepStrictEqual(monoManifest.modules['@test/main'].files.src, [
        ['src/main.ts', 'ts'],
        ['src/extra.ts', 'ts']
      ]);
      ManifestUtil.updateManifest(monoManifest, '@test/main', 'src/extra.ts', 'delete');
      assert.deepStrictEqual(monoManifest.modules['@test/main'].files.src, [['src/main.ts', 'ts']]);

      await ManifestUtil.writeManifest(monoManifest);
      const ownerManifest: ManifestRoot = {
        ...monoManifest,
        main: { name: '@test/owner', folder: 'module/owner', version: '1.0.0' }
      };
      await ManifestUtil.writeManifest(ownerManifest);

      const readBack = ManifestUtil.readManifestSync(ManifestUtil.getManifestLocation(monoManifest, '@test/main'));
      assert.strictEqual(readBack.main.name, '@test/main');

      index.reinitForModule('@test/owner');
      assert.strictEqual(index.manifest.main.name, '@test/owner');
    } finally {
      PackageUtil.clearCache();
      await fs.promises.rm(temporaryDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyExternalDistScanningAndFindSourceOnly() {
    const temporaryDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'manifest-ext-dist-test-')))
    );
    const writeText = async (file: string, content = ''): Promise<void> => {
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      await fs.promises.writeFile(file, content, 'utf8');
    };
    const makePackageModule = (name: string, sourceFolder: string, workspace = false): PackageModule => ({
      name,
      version: '1.0.0',
      main: false,
      workspace,
      production: true,
      sourceFolder,
      outputFolder: `node_modules/${name}`,
      state: {
        travetto: {},
        dependencies: new Set(),
        parentSet: new Set(),
        childSet: new Set(),
        roleSet: new Set(['std'])
      }
    });

    try {
      const workspacePath = path.join(temporaryDirectory, 'app');
      const compiledExternalPath = path.join(workspacePath, 'node_modules', '@ext', 'compiled');
      const legacyExternalPath = path.join(workspacePath, 'node_modules', '@ext', 'legacy');
      const plainJsExternalPath = path.join(workspacePath, 'node_modules', '@ext', 'plain-js');
      const workspaceSourcePath = path.join(workspacePath, 'src');

      await writeText(path.join(workspacePath, 'package.json'), JSON.stringify({ name: 'test-app', version: '1.0.0' }));
      await writeText(path.join(workspaceSourcePath, 'app.ts'), 'export const app = 1;\n');

      // 1. Pre-compiled external package with dist/ and top-level assets (no src/)
      await writeText(path.join(compiledExternalPath, 'package.json'), JSON.stringify({ name: '@ext/compiled', version: '1.0.0' }));
      await writeText(path.join(compiledExternalPath, 'dist/index.js'), "export * from './src/service.js';\n");
      await writeText(path.join(compiledExternalPath, 'dist/index.js.map'), '{}');
      await writeText(path.join(compiledExternalPath, 'dist/index.d.ts'), 'export {};\n');
      await writeText(path.join(compiledExternalPath, 'dist/index.d.ts.map'), '{}');
      await writeText(path.join(compiledExternalPath, 'dist/src/service.js'), 'export const service = 1;\n');
      await writeText(path.join(compiledExternalPath, 'dist/src/service.js.map'), '{}');
      await writeText(path.join(compiledExternalPath, 'dist/src/service.d.ts'), 'export declare const service = 1;\n');
      await writeText(path.join(compiledExternalPath, 'dist/support/transformer.sample.js'), 'export const transformers = [];\n');
      await writeText(path.join(compiledExternalPath, 'dist/support/transformer.sample.d.ts'), 'export {};\n');
      await writeText(path.join(compiledExternalPath, 'dist/support/cli.sample.js'), 'export const cli = 1;\n');
      await writeText(path.join(compiledExternalPath, 'bin/sample-cli.js'), '#!/usr/bin/env node\n');
      await writeText(path.join(compiledExternalPath, 'resources/config.yml'), 'key: value\n');
      await writeText(path.join(compiledExternalPath, 'support/fixtures/data.json'), '{}');

      // 2. Legacy external Travetto package shipping raw .ts without dist/
      await writeText(path.join(legacyExternalPath, 'package.json'), JSON.stringify({ name: '@ext/legacy', version: '1.0.0' }));
      await writeText(path.join(legacyExternalPath, 'src/legacy.ts'), 'export const legacy = 1;\n');

      // 3. External pure-.js Travetto package without dist/
      await writeText(path.join(plainJsExternalPath, 'package.json'), JSON.stringify({ name: '@ext/plain-js', version: '1.0.0' }));
      await writeText(path.join(plainJsExternalPath, 'src/plain.js'), 'export const plain = 1;\n');

      const context: ManifestContext = {
        workspace: { name: 'test-app', path: workspacePath, mono: false, manager: 'npm' },
        build: { compilerUrl: 'http://localhost:20000', outputFolder: '.trv/output', toolFolder: '.trv/tool', typesFolder: '.trv/types' },
        main: { name: 'test-app', folder: '', version: '1.0.0' }
      };

      // Verify pre-compiled dist/ scan
      const compiledModule = await ManifestModuleUtil.describeModule(
        context,
        makePackageModule('@ext/compiled', 'node_modules/@ext/compiled')
      );
      assert.deepStrictEqual(compiledModule.files.$index, [['index.js', 'js']]);
      assert.deepStrictEqual(compiledModule.files.src, [['src/service.js', 'js']]);
      assert.deepStrictEqual(compiledModule.files.$transformer, [['support/transformer.sample.js', 'js', 'compile']]);
      assert.deepStrictEqual(compiledModule.files.support, [['support/cli.sample.js', 'js']]);
      assert.deepStrictEqual(compiledModule.files.bin, [['bin/sample-cli.js', 'js']]);
      assert.deepStrictEqual(compiledModule.files.resources, [['resources/config.yml', 'unknown']]);
      assert.deepStrictEqual(compiledModule.files['support/fixtures'], [['support/fixtures/data.json', 'fixture']]);
      assert.deepStrictEqual(compiledModule.files.$package, [['package.json', 'package-json']]);

      const allIndexedFiles = Object.values(compiledModule.files)
        .flat()
        .map(([file]) => file);
      assert.strictEqual(
        allIndexedFiles.some(file => file.endsWith('.map') || file.endsWith('.d.ts')),
        false
      );

      // Verify raw-.ts external Travetto package without dist/ throws actionable error
      await assert.rejects(
        () => ManifestModuleUtil.describeModule(context, makePackageModule('@ext/legacy', 'node_modules/@ext/legacy')),
        /@ext\/legacy@1\.0\.0.*precompiled "dist\/"/
      );

      // Verify pure-.js external package without dist/ succeeds
      const plainJsModule = await ManifestModuleUtil.describeModule(
        context,
        makePackageModule('@ext/plain-js', 'node_modules/@ext/plain-js')
      );
      assert.deepStrictEqual(plainJsModule.files.src, [['src/plain.js', 'js']]);

      // Verify ManifestIndex.find({ sourceOnly }) returns both 'ts' and 'js' entries
      const workspaceModule = await ManifestModuleUtil.describeModule(context, makePackageModule('test-app', '', true));
      const rootManifest: ManifestRoot = {
        ...context,
        generated: Date.now(),
        modules: {
          'test-app': { ...workspaceModule, main: true },
          '@ext/compiled': compiledModule
        }
      };
      const index = new ManifestIndex(rootManifest);

      const defaultSourceEntries = index.find({ folder: folder => folder === 'src' }).map(entry => entry.import);
      assert.deepStrictEqual(defaultSourceEntries, ['test-app/src/app.ts', '@ext/compiled/src/service.js']);

      const explicitSourceOnlyEntries = index.find({ folder: folder => folder === 'src', sourceOnly: true }).map(entry => entry.import);
      assert.deepStrictEqual(explicitSourceOnlyEntries, ['test-app/src/app.ts', '@ext/compiled/src/service.js']);

      const transformerEntries = index.find({ folder: folder => folder === '$transformer' }).map(entry => entry.import);
      assert.deepStrictEqual(transformerEntries, ['@ext/compiled/support/transformer.sample.js']);

      assert.deepStrictEqual(index.find({ folder: folder => folder === '$package' }), []);
      assert.deepStrictEqual(
        index.find({ folder: folder => folder === '$package', sourceOnly: false }).map(entry => entry.import),
        ['test-app/package.json', '@ext/compiled/package.json']
      );
    } finally {
      ManifestModuleUtil.clearScanCache();
      PackageUtil.clearCache();
      await fs.promises.rm(temporaryDirectory, { recursive: true, force: true });
    }
  }
}
