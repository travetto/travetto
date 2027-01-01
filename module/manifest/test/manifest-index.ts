import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';

import {
  getManifestContext,
  type ManifestContext,
  ManifestIndex,
  ManifestExtensionUtil, ManifestModuleUtil,
  type ManifestRoot,
  ManifestUtil,
  type PackageModule,
  PackageModuleVisitor,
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
      outputFolder: 'dist',
      toolFolder: '.trv/tool'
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
        outputFolder: 'module/owner/dist',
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
        outputFolder: 'module/main/dist',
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
        outputFolder: 'module/tool/dist',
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
      outputFolder: path.join(sourceFolder, 'dist'),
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
        build: { outputFolder: 'dist', toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' }
      };

      // Verify pre-compiled dist/ scan
      const compiledModule = await ManifestModuleUtil.describeModule(
        context,
        makePackageModule('@ext/compiled', 'node_modules/@ext/compiled')
      );
      assert.deepStrictEqual(compiledModule.files.$index, [['index.js', 'js']]);
      assert.deepStrictEqual(compiledModule.files.src, [['src/service.js', 'js']]);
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

  @Test()
  async verifyInPlaceOutputPathMapping() {
    const temporaryDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'manifest-inplace-test-')))
    );
    const writeJson = async (file: string, content: Record<string, unknown>): Promise<void> => {
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      await fs.promises.writeFile(file, JSON.stringify(content, undefined, 2), 'utf8');
    };

    try {
      const workspacePath = path.join(temporaryDirectory, 'ws');
      const appSourcePath = path.join(workspacePath, 'module', 'app');
      const externalSourcePath = path.join(workspacePath, 'node_modules', '@ext', 'compiled');

      const inPlaceManifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'test-workspace', path: workspacePath, mono: true, manager: 'npm' },
        build: { outputFolder: 'dist', toolFolder: '.trv/tool' },
        main: { name: '@test/app', folder: 'module/app', version: '1.0.0' },
        modules: {
          '@test/app': {
            main: true,
            name: '@test/app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: 'module/app',
            outputFolder: 'module/app/dist',
            roles: ['std', 'test', 'doc', 'compile'],
            parents: [],
            files: {
              $index: [['index.ts', 'ts']],
              $package: [['package.json', 'package-json']],
              src: [
                ['src/service.ts', 'ts'],
                ['src/global.d.ts', 'typings']
              ],
              support: [['support/cli.run.ts', 'ts']],
              bin: [
                ['bin/tool.ts', 'ts'],
                ['bin/cli.js', 'js']
              ],
              test: [['test/service.ts', 'ts', 'test']],
              doc: [
                ['doc/example.ts', 'ts', 'doc'],
                ['DOC.tsx', 'ts', 'doc']
              ],
              resources: [['resources/config.yml', 'unknown']],
              'support/fixtures': [['support/fixtures/data.json', 'fixture']],
              'test/fixtures': [['test/fixtures/sample.txt', 'fixture', 'test']]
            }
          },
          '@test/root': {
            name: '@test/root',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: '',
            outputFolder: 'dist',
            roles: ['std'],
            parents: [],
            files: {
              src: [['src/entry.ts', 'ts']]
            }
          },
          '@ext/compiled': {
            name: '@ext/compiled',
            version: '1.0.0',
            workspace: false,
            production: true,
            sourceFolder: 'node_modules/@ext/compiled',
            outputFolder: 'node_modules/@ext/compiled/dist',
            roles: ['std'],
            parents: ['@test/app'],
            files: {
              src: [['src/service.js', 'js']]
            }
          }
        }
      };

      const index = new ManifestIndex(inPlaceManifest);
      const appModule = index.getModule('@test/app')!;
      const rootModule = index.getModule('@test/root')!;
      const externalModule = index.getModule('@ext/compiled')!;

      assert.strictEqual(appModule.outputPath, path.join(appSourcePath, 'dist'));
      assert.strictEqual(rootModule.outputPath, path.join(workspacePath, 'dist'));
      assert.strictEqual(externalModule.outputPath, path.join(externalSourcePath, 'dist'));

      // Publishable outputs map to dist/
      assert.strictEqual(index.getFromImport('@test/app/index.ts')?.outputFilePath, path.join(appSourcePath, 'dist/index.js'));
      assert.strictEqual(index.getFromImport('@test/app/src/service.ts')?.outputFilePath, path.join(appSourcePath, 'dist/src/service.js'));
      assert.strictEqual(
        index.getFromImport('@test/app/support/cli.run.ts')?.outputFilePath,
        path.join(appSourcePath, 'dist/support/cli.run.js')
      );
      assert.strictEqual(index.getFromImport('@test/app/bin/tool.ts')?.outputFilePath, path.join(appSourcePath, 'dist/bin/tool.js'));
      assert.strictEqual(index.getFromImport('@test/root/src/entry.ts')?.outputFilePath, path.join(workspacePath, 'dist/src/entry.js'));
      assert.strictEqual(
        index.getFromImport('@ext/compiled/src/service.js')?.outputFilePath,
        path.join(externalSourcePath, 'dist/src/service.js')
      );

      // Test/doc outputs also map to dist/
      assert.strictEqual(
        index.getFromImport('@test/app/test/service.ts')?.outputFilePath,
        path.join(appSourcePath, 'dist/test/service.js')
      );
      assert.strictEqual(index.getFromImport('@test/app/doc/example.ts')?.outputFilePath, path.join(appSourcePath, 'dist/doc/example.js'));
      assert.strictEqual(index.getFromImport('@test/app/DOC.tsx')?.outputFilePath, path.join(appSourcePath, 'dist/DOC.js'));

      // Plain-JS bin and non-compiled assets stay at sourcePath; typings map to dist/
      assert.strictEqual(index.getFromImport('@test/app/bin/cli.js')?.outputFilePath, path.join(appSourcePath, 'bin/cli.js'));
      assert.strictEqual(
        index.getFromImport('@test/app/src/global.d.ts')?.outputFilePath,
        path.join(appSourcePath, 'dist/src/global.d.ts')
      );
      assert.strictEqual(index.getFromImport('@test/app/package.json')?.outputFilePath, path.join(appSourcePath, 'package.json'));
      assert.strictEqual(
        index.getFromImport('@test/app/resources/config.yml')?.outputFilePath,
        path.join(appSourcePath, 'resources/config.yml')
      );
      assert.strictEqual(
        index.getFromImport('@test/app/support/fixtures/data.json')?.outputFilePath,
        path.join(appSourcePath, 'support/fixtures/data.json')
      );
      assert.strictEqual(
        index.getFromImport('@test/app/test/fixtures/sample.txt')?.outputFilePath,
        path.join(appSourcePath, 'test/fixtures/sample.txt')
      );

      // Reverse lookup via outputFile works for src and test outputs in dist/
      assert.strictEqual(index.getEntry(path.join(appSourcePath, 'dist/src/service.js'))?.import, '@test/app/src/service.ts');
      assert.strictEqual(index.getEntry(path.join(appSourcePath, 'dist/test/service.js'))?.import, '@test/app/test/service.ts');

      // PackageModuleVisitor assigns in-place outputFolder
      await writeJson(path.join(workspacePath, 'package.json'), {
        name: 'test-workspace',
        version: '1.0.0',
        type: 'module',
        workspaces: ['module/*']
      });
      await writeJson(path.join(appSourcePath, 'package.json'), {
        name: '@test/app',
        version: '1.0.0',
        type: 'module',
        travetto: {}
      });
      const visitedModules = [
        ...(await new PackageModuleVisitor(
          {
            workspace: { name: 'test-workspace', path: workspacePath, mono: true, manager: 'npm' },
            build: { outputFolder: 'dist', toolFolder: '.trv/tool' },
            main: { name: '@test/app', folder: 'module/app', version: '1.0.0' }
          },
          { '@test/app': appSourcePath }
        ).visit())
      ];
      assert.strictEqual(visitedModules.find(module => module.name === '@test/app')?.outputFolder, 'module/app/dist');

      const visitedRoot = [
        ...(await new PackageModuleVisitor(
          {
            workspace: { name: 'test-workspace', path: workspacePath, mono: false, manager: 'npm' },
            build: { outputFolder: 'dist', toolFolder: '.trv/tool' },
            main: { name: 'test-workspace', folder: '', version: '1.0.0' }
          },
          {}
        ).visit())
      ];
      assert.strictEqual(visitedRoot.find(module => module.name === 'test-workspace')?.outputFolder, 'dist');
    } finally {
      ManifestModuleUtil.clearScanCache();
      PackageUtil.clearCache();
      await fs.promises.rm(temporaryDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyDaemonlessEnsureManifest() {
    const temporaryDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ensure-manifest-test-')))
    );
    try {
      await fs.promises.mkdir(path.join(temporaryDirectory, 'src'), { recursive: true });
      await fs.promises.writeFile(
        path.join(temporaryDirectory, 'package.json'),
        JSON.stringify({ name: 'test-app', version: '1.0.0', type: 'module' }),
        'utf8'
      );
      await fs.promises.writeFile(path.join(temporaryDirectory, 'src', 'alpha.ts'), 'export const alpha = 1;\n', 'utf8');

      const context: ManifestContext = {
        workspace: { name: 'test-app', path: temporaryDirectory, mono: false, manager: 'npm' },
        build: { outputFolder: 'dist', toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' }
      };

      const initial = await ManifestUtil.ensureManifest(context);
      assert.strictEqual(fs.existsSync(ManifestUtil.getManifestLocation(context, context.main.name)), true);
      assert.strictEqual(fs.existsSync(path.join(temporaryDirectory, '.trv', 'external-modules.json')), true);
      assert.strictEqual(
        initial.modules['test-app'].files.src?.some(([file]) => file === 'src/alpha.ts'),
        true
      );

      const second = await ManifestUtil.ensureManifest(context);
      assert.strictEqual(second.generated, initial.generated);

      await fs.promises.writeFile(path.join(temporaryDirectory, 'src', 'beta.ts'), 'export const beta = 2;\n', 'utf8');
      const updated = await ManifestUtil.ensureManifest(context);
      assert.notStrictEqual(updated.generated, initial.generated);
      assert.strictEqual(
        updated.modules['test-app'].files.src?.some(([file]) => file === 'src/beta.ts'),
        true
      );
    } finally {
      ManifestModuleUtil.clearScanCache();
      PackageUtil.clearCache();
      await fs.promises.rm(temporaryDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyCustomOutputFolderFlowsToWorkspaceModulesOnly() {
    const temporaryDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'manifest-custom-out-test-')))
    );
    const writeFile = async (file: string, content: string): Promise<void> => {
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      await fs.promises.writeFile(file, content, 'utf8');
    };

    try {
      const workspacePath = path.join(temporaryDirectory, 'ws');
      const appSourcePath = path.join(workspacePath, 'module', 'app');
      const externalSourcePath = path.join(workspacePath, 'node_modules', '@ext', 'compiled');

      await writeFile(
        path.join(workspacePath, 'package.json'),
        JSON.stringify({
          name: 'custom-out-workspace',
          version: '1.0.0',
          type: 'module',
          workspaces: ['module/*'],
          travetto: { build: { outputFolder: 'build-out' } }
        })
      );
      await writeFile(
        path.join(appSourcePath, 'package.json'),
        JSON.stringify({
          name: '@test/app',
          version: '1.0.0',
          type: 'module',
          dependencies: { '@ext/compiled': '1.0.0' },
          travetto: {}
        })
      );
      await writeFile(path.join(appSourcePath, 'src', 'service.ts'), 'export const service = 1;\n');
      await writeFile(
        path.join(externalSourcePath, 'package.json'),
        JSON.stringify({
          name: '@ext/compiled',
          version: '1.0.0',
          type: 'module',
          travetto: {}
        })
      );
      await writeFile(path.join(externalSourcePath, 'dist', 'src', 'helper.js'), 'export const helper = 1;\n');

      const context: ManifestContext = {
        workspace: { name: 'custom-out-workspace', path: workspacePath, mono: true, manager: 'npm' },
        build: { outputFolder: 'build-out', toolFolder: '.trv/tool' },
        main: { name: '@test/app', folder: 'module/app', version: '1.0.0' }
      };

      const manifest = await ManifestUtil.buildManifest(context);
      const index = new ManifestIndex(manifest);
      const appModule = index.getModule('@test/app')!;
      const externalModule = index.getModule('@ext/compiled')!;

      assert.strictEqual(appModule.outputFolder, 'module/app/build-out');
      assert.strictEqual(appModule.outputPath, path.join(appSourcePath, 'build-out'));
      assert.strictEqual(
        index.getFromImport('@test/app/src/service.ts')?.outputFilePath,
        path.join(appSourcePath, 'build-out', 'src', 'service.js')
      );

      assert.strictEqual(externalModule.outputFolder, 'node_modules/@ext/compiled/dist');
      assert.strictEqual(externalModule.outputPath, path.join(externalSourcePath, 'dist'));
      assert.strictEqual(
        index.getFromImport('@ext/compiled/src/helper.js')?.outputFilePath,
        path.join(externalSourcePath, 'dist', 'src', 'helper.js')
      );
    } finally {
      ManifestModuleUtil.clearScanCache();
      PackageUtil.clearCache();
      await fs.promises.rm(temporaryDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyEnsureManifestPreservesCustomOutputFolder() {
    const temporaryDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'manifest-preserve-out-test-')))
    );
    const originalWorkingDirectory = process.cwd();
    const originalModule = process.env.TRV_MODULE;
    try {
      delete process.env.TRV_MODULE;
      const packageJsonPath = path.join(temporaryDirectory, 'package.json');
      await fs.promises.mkdir(path.join(temporaryDirectory, 'src'), { recursive: true });
      await fs.promises.writeFile(packageJsonPath, JSON.stringify({ name: 'test-app', version: '1.0.0', type: 'module' }), 'utf8');
      await fs.promises.writeFile(path.join(temporaryDirectory, 'src', 'alpha.ts'), 'export const alpha = 1;\n', 'utf8');

      process.chdir(temporaryDirectory);

      // Seed on-disk manifest with a custom build.outputFolder
      const seededContext: ManifestContext = {
        ...getManifestContext(temporaryDirectory),
        build: { outputFolder: 'build-out', toolFolder: '.trv/tool' }
      };
      const seeded = await ManifestUtil.buildManifest(seededContext);
      await ManifestUtil.writeManifest(seeded);
      assert.strictEqual(seeded.build.outputFolder, 'build-out');
      assert.strictEqual(seeded.modules['test-app'].outputFolder, 'build-out');

      // Cached fast path preserves custom build.outputFolder
      const cached = await ManifestUtil.ensureManifest();
      assert.strictEqual(cached.generated, seeded.generated);
      assert.strictEqual(cached.build.outputFolder, 'build-out');
      assert.strictEqual(cached.modules['test-app'].outputFolder, 'build-out');

      // Full rebuild triggered by package.json mtime preserves custom build.outputFolder
      const packageBumpTime = new Date(Date.now() + 5000);
      await fs.promises.utimes(packageJsonPath, packageBumpTime, packageBumpTime);

      const rebuilt = await ManifestUtil.ensureManifest();
      assert.notStrictEqual(rebuilt.generated, seeded.generated);
      assert.strictEqual(rebuilt.build.outputFolder, 'build-out');
      assert.strictEqual(rebuilt.modules['test-app'].outputFolder, 'build-out');

      const manifestLocation = ManifestUtil.getManifestLocation(rebuilt, rebuilt.main.name);
      const persisted = ManifestUtil.readManifestSync(manifestLocation);
      assert.strictEqual(persisted.build.outputFolder, 'build-out');
      assert.strictEqual(persisted.modules['test-app'].outputFolder, 'build-out');

      // Explicit context overrides cached custom build.outputFolder
      const explicitContext = getManifestContext(temporaryDirectory);
      assert.strictEqual(explicitContext.build.outputFolder, 'dist');
      const overridden = await ManifestUtil.ensureManifest(explicitContext);
      assert.strictEqual(overridden.build.outputFolder, 'dist');
      assert.strictEqual(overridden.modules['test-app'].outputFolder, 'dist');
    } finally {
      process.chdir(originalWorkingDirectory);
      if (originalModule === undefined) {
        delete process.env.TRV_MODULE;
      } else {
        process.env.TRV_MODULE = originalModule;
      }
      ManifestModuleUtil.clearScanCache();
      PackageUtil.clearCache();
      await fs.promises.rm(temporaryDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyEnsureManifestPreservesWorkspaceRootOutputFolderForSubmodule() {
    const temporaryDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'manifest-preserve-root-out-test-')))
    );
    const originalWorkingDirectory = process.cwd();
    const originalModule = process.env.TRV_MODULE;
    const writeFile = async (file: string, content: string): Promise<void> => {
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      await fs.promises.writeFile(file, content, 'utf8');
    };
    try {
      delete process.env.TRV_MODULE;
      const workspacePath = path.join(temporaryDirectory, 'ws');
      const submodulePath = path.join(workspacePath, 'module', 'app');

      await writeFile(
        path.join(workspacePath, 'package.json'),
        JSON.stringify({
          name: 'preserve-root-out-workspace',
          version: '1.0.0',
          type: 'module',
          workspaces: ['module/*']
        })
      );
      await writeFile(
        path.join(submodulePath, 'package.json'),
        JSON.stringify({
          name: '@test/app',
          version: '1.0.0',
          type: 'module',
          travetto: {}
        })
      );
      await writeFile(path.join(submodulePath, 'src', 'service.ts'), 'export const service = 1;\n');

      // Seed only the workspace root .trv/manifest.json with custom build.outputFolder
      const rootContext: ManifestContext = {
        workspace: { name: 'preserve-root-out-workspace', path: workspacePath, mono: true, manager: 'npm' },
        build: { outputFolder: 'build-out', toolFolder: '.trv/tool' },
        main: { name: 'preserve-root-out-workspace', folder: '', version: '0.0.0' }
      };
      const rootManifest = await ManifestUtil.buildManifest(rootContext);
      await ManifestUtil.writeManifest(rootManifest);

      const submoduleManifestLocation = ManifestUtil.getManifestLocation(rootContext, '@test/app');
      assert.strictEqual(fs.existsSync(submoduleManifestLocation), false);

      process.chdir(submodulePath);

      const ensured = await ManifestUtil.ensureManifest();
      assert.strictEqual(ensured.main.name, '@test/app');
      assert.strictEqual(ensured.build.outputFolder, 'build-out');
      assert.strictEqual(ensured.modules['@test/app'].outputFolder, 'module/app/build-out');
    } finally {
      process.chdir(originalWorkingDirectory);
      if (originalModule === undefined) {
        delete process.env.TRV_MODULE;
      } else {
        process.env.TRV_MODULE = originalModule;
      }
      ManifestModuleUtil.clearScanCache();
      PackageUtil.clearCache();
      await fs.promises.rm(temporaryDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  verifyToPosix() {
    assert.strictEqual(path.toPosix('C:\\user\\home\\sample.2.docx'), 'C:/user/home/sample.2.docx');
    assert.strictEqual(path.toPosix('C:/user/home/sample.2.docx'), 'C:/user/home/sample.2.docx');
    assert.strictEqual(path.toPosix('/user/home/sample.2.docx'), '/user/home/sample.2.docx');
  }

  @Test()
  verifyIsValidModuleFile() {
    assert.strictEqual(ManifestModuleUtil.isValidModuleFile('src/sample.ts'), true);
    assert.strictEqual(ManifestModuleUtil.isValidModuleFile('support/sample.ts'), true);
    assert.strictEqual(ManifestModuleUtil.isValidModuleFile('index.ts'), true);
    assert.strictEqual(ManifestModuleUtil.isValidModuleFile('__index__.ts'), false);
    assert.strictEqual(ManifestModuleUtil.isValidModuleFile('test/sample.ts', false), false);
    assert.strictEqual(ManifestModuleUtil.isValidModuleFile('test/sample.ts', true), true);
    assert.strictEqual(ManifestModuleUtil.isValidModuleFile('scripts/sample.ts', true), false);
    assert.strictEqual(ManifestModuleUtil.isValidModuleFile('nested-package/support/sample.ts', true), false);
  }

  @Test()
  async verifyLookupTrieNestedPackageIsolation() {
    const tempDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'trie-test-'));
    try {
      const cliDirectory = path.join(tempDirectory, 'module', 'cli');
      const nestedDirectory = path.join(cliDirectory, 'nested-package', 'support');
      await fs.promises.mkdir(nestedDirectory, { recursive: true });
      await fs.promises.writeFile(path.join(cliDirectory, 'package.json'), '{}');
      await fs.promises.writeFile(path.join(nestedDirectory, 'package.json'), '{}');

      const lookup = ManifestUtil.lookupTrie(
        [{ name: '@travetto/cli', sourceFolder: 'module/cli' }],
        item => item.sourceFolder.split('/'),
        sub => !fs.existsSync(path.resolve(tempDirectory, ...sub, 'package.json'))
      );

      assert.strictEqual(lookup(['module', 'cli', 'src', 'main.ts'])?.name, '@travetto/cli');
      assert.strictEqual(lookup(['module', 'cli', 'nested-package', 'support', 'cli.basic.ts']), undefined);
    } finally {
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyLockfileWorkspaceBoundary() {
    const tempDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ctx-test-'));
    try {
      const monoRoot = path.resolve(tempDirectory, 'mono');
      const standaloneDirectory = path.resolve(monoRoot, 'related', 'standalone');
      const nestedDirectory = path.resolve(monoRoot, 'module', 'member');

      await fs.promises.mkdir(path.join(standaloneDirectory, 'src'), { recursive: true });
      await fs.promises.mkdir(path.join(nestedDirectory, 'src'), { recursive: true });

      await fs.promises.writeFile(
        path.join(monoRoot, 'package.json'),
        JSON.stringify({ name: 'mono-root', type: 'module', workspaces: ['module/*'] })
      );
      await fs.promises.writeFile(
        path.join(standaloneDirectory, 'package.json'),
        JSON.stringify({ name: 'standalone-pkg', type: 'module' })
      );
      await fs.promises.writeFile(path.join(standaloneDirectory, 'package-lock.json'), '{}');
      await fs.promises.writeFile(path.join(nestedDirectory, 'package.json'), JSON.stringify({ name: 'member-pkg', type: 'module' }));

      const standaloneContext = getManifestContext(path.join(standaloneDirectory, 'src'));
      assert.strictEqual(standaloneContext.workspace.mono, false);
      assert.strictEqual(standaloneContext.workspace.path, standaloneDirectory);
      assert.strictEqual(standaloneContext.workspace.name, 'standalone-pkg');

      const memberContext = getManifestContext(path.join(nestedDirectory, 'src'));
      assert.strictEqual(memberContext.workspace.mono, true);
      assert.strictEqual(memberContext.workspace.path, monoRoot);
      assert.strictEqual(memberContext.main.name, 'member-pkg');
    } finally {
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyPnpmWorkspacePackagesDetection() {
    const tempDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'pnpm-ctx-test-'));
    try {
      const standaloneDirectory = path.resolve(tempDirectory, 'standalone');
      const monoDirectory = path.resolve(tempDirectory, 'mono');

      await fs.promises.mkdir(standaloneDirectory, { recursive: true });
      await fs.promises.mkdir(monoDirectory, { recursive: true });

      await fs.promises.writeFile(
        path.join(standaloneDirectory, 'package.json'),
        JSON.stringify({ name: 'standalone-pnpm', type: 'module' })
      );
      await fs.promises.writeFile(path.join(standaloneDirectory, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
      await fs.promises.writeFile(path.join(standaloneDirectory, 'pnpm-workspace.yaml'), 'onlyBuiltDependencies:\n  - esbuild\n');

      await fs.promises.writeFile(path.join(monoDirectory, 'package.json'), JSON.stringify({ name: 'mono-pnpm', type: 'module' }));
      await fs.promises.writeFile(path.join(monoDirectory, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
      await fs.promises.writeFile(path.join(monoDirectory, 'pnpm-workspace.yaml'), 'packages:\n  - "module/*"\n');

      const standaloneContext = getManifestContext(standaloneDirectory);
      assert.strictEqual(standaloneContext.workspace.mono, false);
      assert.strictEqual(standaloneContext.workspace.manager, 'pnpm');

      const monoContext = getManifestContext(monoDirectory);
      assert.strictEqual(monoContext.workspace.mono, true);
      assert.strictEqual(monoContext.workspace.manager, 'pnpm');
    } finally {
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  verifyModuleAndCommonJsExtensionHelpers() {
    assert.strictEqual(ManifestModuleUtil.getFileType('src/alpha.mts'), 'ts');
    assert.strictEqual(ManifestModuleUtil.getFileType('src/beta.cts'), 'ts');
    assert.strictEqual(ManifestExtensionUtil.withExtension('src/alpha.ts', 'output'), 'src/alpha.js');
    assert.strictEqual(ManifestExtensionUtil.withExtension('src/alpha.mts', 'output'), 'src/alpha.mjs');
    assert.strictEqual(ManifestExtensionUtil.withExtension('src/beta.cts', 'output'), 'src/beta.cjs');
    assert.strictEqual(ManifestExtensionUtil.withExtension('src/alpha.ts', 'outputMap'), 'src/alpha.js.map');
    assert.strictEqual(ManifestExtensionUtil.withExtension('src/alpha.mts', 'typesMap'), 'src/alpha.d.mts.map');
    assert.strictEqual(ManifestExtensionUtil.getExtensionMetadata('src/alpha.ts')?.typesExt, '.d.ts');
    assert.strictEqual(ManifestExtensionUtil.getExtensionMetadata('src/alpha.mts')?.typesExt, '.d.mts');
    assert.strictEqual(ManifestExtensionUtil.getExtensionMetadata('src/alpha.mjs')?.typesExt, '.d.mts');
    assert.strictEqual(ManifestExtensionUtil.getExtensionMetadata('src/beta.cts')?.typesExt, '.d.cts');
    assert.strictEqual(ManifestExtensionUtil.getExtensionMetadata('src/beta.cjs')?.typesExt, '.d.cts');
    assert.strictEqual(ManifestExtensionUtil.withoutOutputExtension('src/alpha.mjs'), 'src/alpha');
    assert.strictEqual(ManifestExtensionUtil.withoutOutputExtension('src/beta.cjs'), 'src/beta');
    assert.strictEqual(ManifestModuleUtil.getFolderKey('index.mts'), '$index');
    assert.strictEqual(ManifestModuleUtil.getFolderKey('index.cts'), '$index');
    assert.strictEqual(ManifestModuleUtil.getFolderKey('index.mjs'), '$index');
    assert.strictEqual(ManifestModuleUtil.getFolderKey('index.cjs'), '$index');
  }
}
