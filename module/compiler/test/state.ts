import fs from 'node:fs';
import os from 'node:os';
import nativePath from 'node:path';

import * as tss from 'typescript/sync';

import { ManifestIndex, type ManifestRoot, ManifestUtil, path } from '@travetto/manifest';
import { assert, Suite, Test } from '@travetto/test';
import { TransformerManager } from '@travetto/transformer';

import { CompilerEmitUtil } from '../src/emit.ts';
import { CompilerProgram } from '../src/program.ts';
import { CompilerState } from '../src/state.ts';
import { CompilerUtil } from '../src/util.ts';

@Suite()
class CompilerStateTests {
  #createManifest(): ManifestRoot {
    return {
      generated: Date.now(),
      workspace: { name: 'test-app', path: '/test/app', mono: false, manager: 'npm' },
      build: { outputFolder: 'dist', toolFolder: '.trv/tool' },
      main: { name: 'test-app', folder: '', version: '1.0.0' },
      modules: {
        'test-app': {
          main: true,
          name: 'test-app',
          version: '1.0.0',
          workspace: true,
          production: true,
          sourceFolder: '',
          outputFolder: 'dist',
          roles: ['std'],
          parents: [],
          files: {
            src: [['src/alpha.ts', 'ts']],
            $package: [['package.json', 'package-json']]
          }
        }
      }
    };
  }

  @Test()
  async verifyRemoveSource() {
    const baseManifest = this.#createManifest();
    const state = await CompilerState.get(new ManifestIndex(baseManifest));
    try {
      const alphaSource = path.resolve('/test/app/src/alpha.ts');

      assert.exists(state.getBySource(alphaSource));
      assert.strictEqual(state.hasErrors(), false);
      assert.strictEqual(state.hasErrors(alphaSource), false);
      assert.strictEqual(state.failureCount, 0);

      const removed = await state.removeSource(alphaSource);
      assert.strictEqual(removed, true);
      assert.notOk(state.getBySource(alphaSource));
      assert.strictEqual(state.hasErrors(), false);
      assert.strictEqual(state.hasErrors(alphaSource), false);
      assert.strictEqual(state.failureCount, 0);

      const secondRemoval = await state.removeSource(alphaSource);
      assert.strictEqual(secondRemoval, false);

      const nonExistentRemoved = await state.removeSource(path.resolve('/test/app/src/beta.ts'));
      assert.strictEqual(nonExistentRemoved, false);
    } finally {
      state.dispose();
    }
  }

  @Test()
  async verifyFailedFilesAndHashReset() {
    const baseManifest = this.#createManifest();
    const state = await CompilerState.get(new ManifestIndex(baseManifest));
    try {
      const alphaSource = path.resolve('/test/app/src/alpha.ts');

      assert.deepStrictEqual(state.getFailedFiles(), []);

      state.resetSource(alphaSource);
      assert.deepStrictEqual(state.getFailedFiles(), []);
    } finally {
      state.dispose();
    }
  }

  @Test()
  async verifyRealpath() {
    const baseManifest = this.#createManifest();
    const state = await CompilerState.get(new ManifestIndex(baseManifest));
    try {
      const cwd = path.resolve('.');
      assert.strictEqual(state.realpath(cwd), cwd);

      const symlinkPath = path.resolve('node_modules/@travetto/compiler');
      if (fs.existsSync(symlinkPath)) {
        const real = state.realpath(symlinkPath);
        assert.strictEqual(real, path.resolve('module/compiler'));
      }
    } finally {
      state.dispose();
    }
  }

  @Test()
  async verifyInPlaceDistAndTestEmit() {
    const tempDirectory = path.toPosix(await fs.promises.realpath(await fs.promises.mkdtemp(nativePath.join(os.tmpdir(), 'inplace-emit-test-'))));
    let state: CompilerState | undefined;
    try {
      await fs.promises.mkdir(nativePath.join(tempDirectory, 'src'), { recursive: true });
      await fs.promises.mkdir(nativePath.join(tempDirectory, 'test'), { recursive: true });
      await fs.promises.mkdir(nativePath.join(tempDirectory, 'bin'), { recursive: true });

      const sourceFile = path.toPosix(nativePath.join(tempDirectory, 'src/alpha.ts'));
      const testFile = path.toPosix(nativePath.join(tempDirectory, 'test/alpha.ts'));
      const binFile = path.toPosix(nativePath.join(tempDirectory, 'bin/cli.js'));

      await fs.promises.writeFile(
        nativePath.join(tempDirectory, 'tsconfig.json'),
        JSON.stringify({ compilerOptions: { target: 'ES2022', declaration: true, allowImportingTsExtensions: true } }),
        'utf8'
      );
      await fs.promises.writeFile(sourceFile, 'export const alpha: number = 1;\n', 'utf8');
      await fs.promises.writeFile(testFile, "import { alpha } from '../src/alpha.ts';\nexport const testValue = alpha;\n", 'utf8');
      await fs.promises.writeFile(binFile, "console.log('cli');\n", 'utf8');

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'test-app', path: tempDirectory, mono: false, manager: 'npm' },
        build: { outputFolder: 'dist', toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' },
        modules: {
          'test-app': {
            main: true,
            name: 'test-app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: '',
            outputFolder: 'dist',
            roles: ['std', 'test'],
            parents: [],
            files: {
              src: [['src/alpha.ts', 'ts']],
              test: [['test/alpha.ts', 'ts', 'test']],
              bin: [['bin/cli.js', 'js']]
            }
          }
        }
      };

      state = await CompilerState.get(new ManifestIndex(manifest), false);
      for await (const result of state.compileAffectedFiles([sourceFile, testFile, binFile])) {
        assert.deepStrictEqual(result.diagnostics, []);
      }

      const distJs = await fs.promises.readFile(nativePath.join(tempDirectory, 'dist/src/alpha.js'), 'utf8');
      const distDts = await fs.promises.readFile(nativePath.join(tempDirectory, 'dist/src/alpha.d.ts'), 'utf8');
      const testJs = await fs.promises.readFile(nativePath.join(tempDirectory, 'dist/test/alpha.js'), 'utf8');

      assert.includes(distJs, 'export const alpha = 1;');
      assert.includes(distDts, 'export declare const alpha: number;');
      assert.includes(testJs, '../src/alpha.js');
      assert.strictEqual(await fs.promises.readFile(binFile, 'utf8'), "console.log('cli');\n");
    } finally {
      state?.dispose();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyWorkspaceScopedLazyDependencyTracking() {
    const tempDirectory = await fs.promises.mkdtemp(nativePath.join(os.tmpdir(), 'dep-tracking-test-'));
    let buildState: CompilerState | undefined;
    let watchState: CompilerState | undefined;
    try {
      const applicationSourceDirectory = nativePath.join(tempDirectory, 'src');
      const librarySourceDirectory = nativePath.join(tempDirectory, 'node_modules', 'ext-lib', 'src');
      await fs.promises.mkdir(applicationSourceDirectory, { recursive: true });
      await fs.promises.mkdir(librarySourceDirectory, { recursive: true });

      const leafFile = path.toPosix(nativePath.join(applicationSourceDirectory, 'leaf.ts'));
      const barrelFile = path.toPosix(nativePath.join(applicationSourceDirectory, 'barrel.ts'));
      const consumerFile = path.toPosix(nativePath.join(applicationSourceDirectory, 'consumer.ts'));
      const externalHelperFile = path.toPosix(nativePath.join(librarySourceDirectory, 'helper.ts'));
      const externalInternalFile = path.toPosix(nativePath.join(librarySourceDirectory, 'internal.ts'));

      await fs.promises.writeFile(
        nativePath.join(tempDirectory, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            target: 'ES2022',
            module: 'NodeNext',
            moduleResolution: 'NodeNext',
            declaration: true,
            strict: true,
            skipLibCheck: true
          }
        }),
        'utf8'
      );
      await fs.promises.writeFile(leafFile, 'export const count: number = 1;', 'utf8');
      await fs.promises.writeFile(barrelFile, "export * from './leaf.ts';", 'utf8');
      await fs.promises.writeFile(
        consumerFile,
        "import { count } from './barrel.ts';\nimport { ext } from '../node_modules/ext-lib/src/helper.ts';\nexport const total: number = count + ext;",
        'utf8'
      );
      await fs.promises.writeFile(externalInternalFile, 'export const internal = 1;', 'utf8');
      await fs.promises.writeFile(
        externalHelperFile,
        "import { internal } from './internal.ts';\nexport const ext: number = internal;",
        'utf8'
      );

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'test-app', path: path.toPosix(tempDirectory), mono: false, manager: 'npm' },
        build: { outputFolder: 'dist', toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' },
        modules: {
          'test-app': {
            main: true,
            name: 'test-app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: '',
            outputFolder: 'dist',
            roles: ['std'],
            parents: [],
            files: {
              src: [
                ['src/leaf.ts', 'ts'],
                ['src/barrel.ts', 'ts'],
                ['src/consumer.ts', 'ts']
              ]
            }
          },
          'ext-lib': {
            name: 'ext-lib',
            version: '1.0.0',
            workspace: false,
            production: true,
            sourceFolder: 'node_modules/ext-lib',
            outputFolder: 'node_modules/ext-lib/dist',
            roles: ['std'],
            parents: [],
            files: {
              src: [
                ['src/helper.ts', 'ts'],
                ['src/internal.ts', 'ts']
              ]
            }
          }
        }
      };

      // Non-watch builds skip dependency tracking completely
      buildState = await CompilerState.get(new ManifestIndex(manifest), false);
      for await (const _ of buildState.compileAffectedFiles([leafFile, barrelFile, consumerFile])) {
        // Compile
      }
      assert.deepStrictEqual(buildState.getImporters(leafFile), []);
      assert.deepStrictEqual(buildState.getImporters(barrelFile), []);

      // Watch mode warms program without eagerly scanning all uncompiled files
      watchState = await CompilerState.get(new ManifestIndex(manifest), true);
      await watchState.getProgram();
      assert.deepStrictEqual(watchState.getImporters(leafFile), []);
      assert.deepStrictEqual(watchState.getImporters(barrelFile), []);

      // Background / first watch event populates workspace dependencies and skips non-workspace modules
      const firstPromise = watchState.ensureDependencies();
      assert.strictEqual(watchState.ensureDependencies(), firstPromise);
      await firstPromise;
      assert.deepStrictEqual(watchState.getImporters(leafFile), [barrelFile]);
      assert.deepStrictEqual(watchState.getImporters(barrelFile), [consumerFile]);
      assert.deepStrictEqual(watchState.getImporters(externalInternalFile), []);
      assert.deepStrictEqual(watchState.getImporters(externalHelperFile), []);

      // Barrel re-export propagates breaking declaration changes to consumer
      await fs.promises.writeFile(leafFile, "export const count: string = 'invalid';", 'utf8');
      watchState.resetSource(leafFile);
      const compiled: { sourceFilePath: string; diagnostics: number }[] = [];
      for await (const result of watchState.compileAffectedFiles([leafFile])) {
        compiled.push({ sourceFilePath: result.sourceFilePath, diagnostics: result.diagnostics.length });
      }
      assert.deepStrictEqual(
        compiled.map(item => item.sourceFilePath),
        [leafFile, barrelFile, consumerFile]
      );
      assert.ok(compiled.find(item => item.sourceFilePath === consumerFile)!.diagnostics > 0);
    } finally {
      buildState?.dispose();
      watchState?.dispose();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyTypeScriptEmitExceptionRecovery() {
    const tempDirectory = await fs.promises.mkdtemp(nativePath.join(os.tmpdir(), 'emit-recovery-test-'));
    let state: CompilerState | undefined;
    try {
      const srcDir = nativePath.join(tempDirectory, 'src');
      await fs.promises.mkdir(srcDir, { recursive: true });
      const alphaFile = path.toPosix(nativePath.join(srcDir, 'alpha.ts'));
      await fs.promises.writeFile(alphaFile, 'export const a = 1;', 'utf8');
      await fs.promises.writeFile(
        nativePath.join(tempDirectory, 'tsconfig.json'),
        JSON.stringify({ compilerOptions: { target: 'ES2022' } }),
        'utf8'
      );

      // Block output directory creation with a regular file so program.emit throws
      const blockingOutput = nativePath.join(tempDirectory, 'dist');
      await fs.promises.mkdir(nativePath.dirname(blockingOutput), { recursive: true });
      await fs.promises.writeFile(blockingOutput, 'blocker', 'utf8');

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'test-app', path: path.toPosix(tempDirectory), mono: false, manager: 'npm' },
        build: { outputFolder: 'dist', toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' },
        modules: {
          'test-app': {
            main: true,
            name: 'test-app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: '',
            outputFolder: 'dist',
            roles: ['std'],
            parents: [],
            files: {
              src: [['src/alpha.ts', 'ts']]
            }
          }
        }
      };

      state = await CompilerState.get(new ManifestIndex(manifest), true);
      const failedResults: { sourceFilePath: string; diagnostics: number }[] = [];
      for await (const result of state.compileAffectedFiles([alphaFile])) {
        failedResults.push({ sourceFilePath: result.sourceFilePath, diagnostics: result.diagnostics.length });
      }
      assert.hasSize(failedResults, 1);
      assert.strictEqual(failedResults[0].diagnostics, 1);
      assert.strictEqual(state.hasErrors(alphaFile), true);

      // Remove blocker and verify next compile recovers cleanly
      await fs.promises.rm(blockingOutput, { force: true });
      const recoveredResults: { sourceFilePath: string; diagnostics: number }[] = [];
      for await (const result of state.compileAffectedFiles([alphaFile])) {
        recoveredResults.push({ sourceFilePath: result.sourceFilePath, diagnostics: result.diagnostics.length });
      }
      assert.hasSize(recoveredResults, 1);
      assert.strictEqual(recoveredResults[0].diagnostics, 0);
      assert.strictEqual(state.hasErrors(alphaFile), false);
    } finally {
      state?.dispose();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyMissingBatchManifestFallback() {
    const tempDirectory = await fs.promises.mkdtemp(nativePath.join(os.tmpdir(), 'manifest-fallback-test-'));
    let state: CompilerState | undefined;
    try {
      const srcDir = nativePath.join(tempDirectory, 'src');
      await fs.promises.mkdir(srcDir, { recursive: true });
      await fs.promises.writeFile(nativePath.join(tempDirectory, 'package.json'), JSON.stringify({ name: 'test-app', version: '1.0.0' }), 'utf8');
      const betaFile = nativePath.join(srcDir, 'beta.ts');
      await fs.promises.writeFile(betaFile, 'export const b = 2;', 'utf8');

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'test-app', path: path.toPosix(tempDirectory), mono: false, manager: 'npm' },
        build: { outputFolder: 'dist', toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' },
        modules: {
          'test-app': {
            main: true,
            name: 'test-app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: '',
            outputFolder: 'dist',
            roles: ['std'],
            parents: [],
            files: {
              src: [['src/alpha.ts', 'ts']],
              $package: [['package.json', 'package-json']]
            }
          }
        }
      };

      state = await CompilerState.get(new ManifestIndex(manifest));
      const entry = state.registerArbitraryFile(path.toPosix(betaFile));
      assert.exists(entry);
      const batch = [{ action: 'create' as const, file: entry.sourceFilePath, entry, moduleFile: entry.moduleFile }];
      state.updateManifestInMemory(batch);

      // Should not throw even though manifest.json was missing on disk
      await state.writeBatchManifests(batch);
      const outputManifest = ManifestUtil.getManifestLocation(manifest, manifest.main.name);
      assert.strictEqual(fs.existsSync(outputManifest), true);
    } finally {
      state?.dispose();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyHasManifestOnDisk() {
    const tempDirectory = await fs.promises.mkdtemp(nativePath.join(os.tmpdir(), 'has-manifest-test-'));
    let state: CompilerState | undefined;
    try {
      const srcDir = nativePath.join(tempDirectory, 'src');
      await fs.promises.mkdir(srcDir, { recursive: true });
      await fs.promises.writeFile(nativePath.join(tempDirectory, 'package.json'), JSON.stringify({ name: 'test-app', version: '1.0.0' }), 'utf8');
      await fs.promises.writeFile(nativePath.join(srcDir, 'beta.ts'), 'export const b = 2;', 'utf8');

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'test-app', path: path.toPosix(tempDirectory), mono: false, manager: 'npm' },
        build: { outputFolder: 'dist', toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' },
        modules: {
          'test-app': {
            main: true,
            name: 'test-app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: '',
            outputFolder: 'dist',
            roles: ['std'],
            parents: [],
            files: {
              src: [['src/alpha.ts', 'ts']],
              $package: [['package.json', 'package-json']]
            }
          }
        }
      };

      state = await CompilerState.get(new ManifestIndex(manifest));
      assert.strictEqual(state.hasManifestOnDisk(), false);
      await state.rebuildManifests(true);
      assert.strictEqual(state.hasManifestOnDisk(), true);
      assert.strictEqual(state.manifest, state.manifestIndex.manifest);
    } finally {
      state?.dispose();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyTransitiveBarrelPropagationWhenBarrelCompiledFirst() {
    const tempDirectory = await fs.promises.mkdtemp(nativePath.join(os.tmpdir(), 'barrel-order-test-'));
    let state: CompilerState | undefined;
    try {
      const sourceDirectory = nativePath.join(tempDirectory, 'src');
      await fs.promises.mkdir(sourceDirectory, { recursive: true });

      const leafFile = path.toPosix(nativePath.join(sourceDirectory, 'leaf.ts'));
      const barrelFile = path.toPosix(nativePath.join(sourceDirectory, 'barrel.ts'));
      const consumerFile = path.toPosix(nativePath.join(sourceDirectory, 'consumer.ts'));

      await fs.promises.writeFile(
        nativePath.join(tempDirectory, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            target: 'ES2022',
            module: 'NodeNext',
            moduleResolution: 'NodeNext',
            declaration: true,
            strict: true,
            skipLibCheck: true
          }
        }),
        'utf8'
      );
      await fs.promises.writeFile(leafFile, 'export const count: number = 1;', 'utf8');
      await fs.promises.writeFile(barrelFile, "export * from './leaf.ts';", 'utf8');
      await fs.promises.writeFile(consumerFile, "import { count } from './barrel.ts';\nexport const total: number = count + 1;", 'utf8');

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'test-app', path: path.toPosix(tempDirectory), mono: false, manager: 'npm' },
        build: { outputFolder: 'dist', toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' },
        modules: {
          'test-app': {
            main: true,
            name: 'test-app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: '',
            outputFolder: 'dist',
            roles: ['std'],
            parents: [],
            files: {
              src: [
                ['src/leaf.ts', 'ts'],
                ['src/barrel.ts', 'ts'],
                ['src/consumer.ts', 'ts']
              ]
            }
          }
        }
      };

      state = await CompilerState.get(new ManifestIndex(manifest), true);
      await state.ensureDependencies();

      // Compile initially so .d.ts files exist
      for await (const _ of state.compileAffectedFiles([leafFile, barrelFile, consumerFile])) {
        // Initial compile
      }

      // Now update leafFile and pass barrelFile BEFORE leafFile in the same batch
      await fs.promises.writeFile(leafFile, "export const count: string = 'bad';", 'utf8');
      state.resetSource(leafFile);
      const compiled: { sourceFilePath: string; diagnostics: number }[] = [];
      for await (const result of state.compileAffectedFiles([barrelFile, leafFile])) {
        compiled.push({ sourceFilePath: result.sourceFilePath, diagnostics: result.diagnostics.length });
      }

      assert.deepStrictEqual(
        compiled.map(item => item.sourceFilePath),
        [barrelFile, leafFile, consumerFile]
      );
      assert.ok(compiled.find(item => item.sourceFilePath === consumerFile)!.diagnostics > 0);
    } finally {
      state?.dispose();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  verifyAttachSourceMappingUrlPreservesEmbeddedDirective() {
    const withEmbedded = [
      'export function attach(mapFileName) {',
      '  const directive = `//# sourceMappingURL=${mapFileName}`;',
      '  return directive;',
      '}',
      ''
    ].join('\n');

    const appended = CompilerEmitUtil.attachSourceMappingUrl(withEmbedded, 'emit.js.map');
    assert.notStrictEqual(appended.indexOf('const directive = `//# sourceMappingURL=${mapFileName}`;'), -1);
    assert.ok(appended.endsWith('\n//# sourceMappingURL=emit.js.map'));

    const withExistingTrailing = `${withEmbedded}\n//# sourceMappingURL=old.js.map\n`;
    const replaced = CompilerEmitUtil.attachSourceMappingUrl(withExistingTrailing, 'new.js.map');
    assert.notStrictEqual(replaced.indexOf('const directive = `//# sourceMappingURL=${mapFileName}`;'), -1);
    assert.ok(replaced.endsWith('\n//# sourceMappingURL=new.js.map\n'));
    assert.strictEqual(replaced.indexOf('old.js.map'), -1);
  }

  @Test()
  async verifyUntouchedSourceFilePreservesIdentity() {
    const tempDirectory = path.toPosix(await fs.promises.realpath(await fs.promises.mkdtemp(nativePath.join(os.tmpdir(), 'identity-test-'))));
    let state: CompilerState | undefined;
    try {
      const sourceDirectory = nativePath.join(tempDirectory, 'src');
      await fs.promises.mkdir(sourceDirectory, { recursive: true });

      const plainFile = path.toPosix(nativePath.join(sourceDirectory, 'plain.ts'));
      const helperFile = path.toPosix(nativePath.join(sourceDirectory, 'helper.ts'));
      const consumerFile = path.toPosix(nativePath.join(sourceDirectory, 'consumer.ts'));

      await fs.promises.writeFile(
        nativePath.join(tempDirectory, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            target: 'ES2022',
            module: 'ESNext',
            moduleResolution: 'bundler',
            allowImportingTsExtensions: true,
            declaration: true,
            sourceMap: true,
            skipLibCheck: true
          }
        }),
        'utf8'
      );
      await fs.promises.writeFile(plainFile, 'export const answer = 42;\n', 'utf8');
      await fs.promises.writeFile(helperFile, 'export interface Item { id: string; }\nexport const value = 1;\n', 'utf8');
      await fs.promises.writeFile(
        consumerFile,
        "import type { Item } from './helper.ts';\nimport { value } from './helper.ts';\nexport const result: Item = { id: `${value}` };\n",
        'utf8'
      );

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'test-app', path: tempDirectory, mono: false, manager: 'npm' },
        build: { outputFolder: 'dist', toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' },
        modules: {
          'test-app': {
            main: true,
            name: 'test-app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: '',
            outputFolder: 'dist',
            roles: ['std'],
            parents: [],
            files: {
              src: [
                ['src/plain.ts', 'ts'],
                ['src/helper.ts', 'ts'],
                ['src/consumer.ts', 'ts']
              ]
            }
          }
        }
      };

      const manifestIndex = new ManifestIndex(manifest);
      state = await CompilerState.get(manifestIndex, false);
      const program = await state.getProgram();
      const transformerManager = await TransformerManager.create(manifestIndex);
      transformerManager.init(program.getProject().checker, program);

      const plainSourceFile = program.getSourceFile(plainFile)!;
      const helperSourceFile = program.getSourceFile(helperFile)!;
      const consumerSourceFile = program.getSourceFile(consumerFile)!;

      assert.strictEqual(transformerManager.transform(plainSourceFile), plainSourceFile);
      assert.strictEqual(transformerManager.transform(helperSourceFile), helperSourceFile);
      assert.strictEqual(transformerManager.transform(consumerSourceFile), consumerSourceFile);

      for await (const result of state.compileAffectedFiles([plainFile, helperFile, consumerFile])) {
        assert.deepStrictEqual(result.diagnostics, []);
      }

      const plainOutput = await fs.promises.readFile(nativePath.join(tempDirectory, 'dist/src/plain.js'), 'utf8');
      const consumerOutput = await fs.promises.readFile(nativePath.join(tempDirectory, 'dist/src/consumer.js'), 'utf8');
      assert.notStrictEqual(plainOutput.indexOf('export const answer = 42;'), -1);
      assert.notStrictEqual(consumerOutput.indexOf('./helper.js'), -1);
      assert.strictEqual(consumerOutput.indexOf('type { Item }'), -1);
    } finally {
      state?.dispose();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyForceProgramRefreshWithoutNotifications() {
    const tempDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(nativePath.join(os.tmpdir(), 'force-refresh-test-')))
    );
    let state: CompilerState | undefined;
    try {
      const sourceDirectory = nativePath.join(tempDirectory, 'src');
      await fs.promises.mkdir(sourceDirectory, { recursive: true });
      const alphaFile = path.toPosix(nativePath.join(sourceDirectory, 'alpha.ts'));

      await fs.promises.writeFile(
        nativePath.join(tempDirectory, 'tsconfig.json'),
        JSON.stringify({ compilerOptions: { target: 'ES2022', declaration: true, allowImportingTsExtensions: true } }),
        'utf8'
      );
      await fs.promises.writeFile(alphaFile, 'export const count: number = 1;\n', 'utf8');

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'test-app', path: tempDirectory, mono: false, manager: 'npm' },
        build: { outputFolder: 'dist', toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' },
        modules: {
          'test-app': {
            main: true,
            name: 'test-app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: '',
            outputFolder: 'dist',
            roles: ['std'],
            parents: [],
            files: {
              src: [['src/alpha.ts', 'ts']]
            }
          }
        }
      };

      state = await CompilerState.get(new ManifestIndex(manifest), true);
      const initialResults: { diagnostics: number }[] = [];
      for await (const result of state.compileAffectedFiles([alphaFile])) {
        initialResults.push({ diagnostics: result.diagnostics.length });
      }
      assert.deepStrictEqual(initialResults, [{ diagnostics: 0 }]);

      // Modify on disk without calling resetSource
      await fs.promises.writeFile(alphaFile, "export const count: number = 'bad';\n", 'utf8');
      const refreshedResults: { diagnostics: number }[] = [];
      for await (const result of state.compileAffectedFiles([alphaFile])) {
        refreshedResults.push({ diagnostics: result.diagnostics.length });
      }
      assert.hasSize(refreshedResults, 1);
      assert.greaterThan(refreshedResults[0].diagnostics, 0);

      const emittedOutput = await fs.promises.readFile(nativePath.join(tempDirectory, 'dist/src/alpha.js'), 'utf8');
      assert.includes(emittedOutput, 'bad');
    } finally {
      state?.dispose();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyTsgoProcessCrashRecovery() {
    const tempDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(nativePath.join(os.tmpdir(), 'crash-recovery-test-')))
    );
    let compilerProgram: CompilerProgram | undefined;
    try {
      const sourceDirectory = nativePath.join(tempDirectory, 'src');
      await fs.promises.mkdir(sourceDirectory, { recursive: true });
      const alphaFile = path.toPosix(nativePath.join(sourceDirectory, 'alpha.ts'));

      await fs.promises.writeFile(
        nativePath.join(tempDirectory, 'tsconfig.json'),
        JSON.stringify({ compilerOptions: { target: 'ES2022', declaration: true, allowImportingTsExtensions: true } }),
        'utf8'
      );
      await fs.promises.writeFile(alphaFile, 'export const count: number = 1;\n', 'utf8');

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'test-app', path: tempDirectory, mono: false, manager: 'npm' },
        build: { outputFolder: 'dist', toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' },
        modules: {
          'test-app': {
            main: true,
            name: 'test-app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: '',
            outputFolder: 'dist',
            roles: ['std'],
            parents: [],
            files: {
              src: [['src/alpha.ts', 'ts']]
            }
          }
        }
      };

      compilerProgram = new CompilerProgram(new ManifestIndex(manifest));
      const initialProgram = await compilerProgram.getProgram(() => [alphaFile]);
      assert.hasSize(initialProgram.getSemanticDiagnostics(alphaFile), 0);

      // Kill underlying tsgo child process to simulate an unexpected RPC disconnect
      const client = Reflect.get(compilerProgram.api, 'client');
      const channel = Reflect.get(client, 'channel');
      const childProcess = Reflect.get(channel, 'child');
      const exited = new Promise<void>(resolve => {
        if (childProcess.exitCode !== null || childProcess.signalCode !== null) {
          resolve();
        } else {
          childProcess.once('exit', () => resolve());
        }
      });
      childProcess.kill('SIGKILL');
      await exited;

      // Subsequent getProgram(true) should seamlessly recover a fresh session
      const recoveredProgram = await compilerProgram.getProgram(() => [alphaFile], true);
      assert.hasSize(recoveredProgram.getSemanticDiagnostics(alphaFile), 0);
      assert.includes(recoveredProgram.getSourceFile(alphaFile)?.text, 'count: number = 1');
    } finally {
      compilerProgram?.dispose();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyNoEmitGuardrailAndCompilerOverride() {
    const transformerModule = new ManifestIndex().getModule('@travetto/transformer')!;
    const tsconfigTrvPath = path.resolve(transformerModule.sourcePath, 'tsconfig.trv.json');
    const api = new tss.API({ cwd: transformerModule.sourcePath });
    try {
      const parsedDefaults = api.parseConfigFile(tsconfigTrvPath);
      assert.strictEqual(parsedDefaults.options.noEmit, true);
    } finally {
      api.close();
    }

    const tempDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(nativePath.join(os.tmpdir(), 'no-emit-override-test-')))
    );
    let compilerProgram: CompilerProgram | undefined;
    try {
      await fs.promises.mkdir(nativePath.join(tempDirectory, 'src'), { recursive: true });
      await fs.promises.writeFile(nativePath.join(tempDirectory, 'tsconfig.json'), JSON.stringify({ extends: tsconfigTrvPath }), 'utf8');
      await fs.promises.writeFile(nativePath.join(tempDirectory, 'src', 'alpha.ts'), 'export const alpha = 1;', 'utf8');

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'test-app', path: tempDirectory, mono: false, manager: 'npm' },
        build: { outputFolder: 'dist', toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' },
        modules: {
          'test-app': {
            main: true,
            name: 'test-app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: '',
            outputFolder: 'dist',
            roles: ['std'],
            parents: [],
            files: {
              src: [['src/alpha.ts', 'ts']]
            }
          }
        }
      };

      compilerProgram = new CompilerProgram(new ManifestIndex(manifest));
      await compilerProgram.initialize();
      const options = compilerProgram.compilerOptions;

      assert.strictEqual(options.noEmit, false);
      assert.strictEqual(options.rootDir, tempDirectory);
      assert.strictEqual(options.outDir, path.resolve(tempDirectory, 'dist'));
    } finally {
      compilerProgram?.dispose();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyComputeStartupDelta() {
    const tempDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(nativePath.join(os.tmpdir(), 'startup-delta-test-')))
    );
    try {
      const sourceDirectory = nativePath.join(tempDirectory, 'src');
      const outputModuleRoot = nativePath.join(tempDirectory, 'dist');
      const outputSourceDirectory = nativePath.join(outputModuleRoot, 'src');
      const outputTestDirectory = nativePath.join(outputModuleRoot, 'test');
      await fs.promises.mkdir(sourceDirectory, { recursive: true });
      await fs.promises.mkdir(outputSourceDirectory, { recursive: true });
      await fs.promises.mkdir(outputTestDirectory, { recursive: true });

      const freshSource = nativePath.join(sourceDirectory, 'fresh.ts');
      const staleSource = nativePath.join(sourceDirectory, 'stale.ts');
      const missingOutputSource = nativePath.join(sourceDirectory, 'missing.ts');
      const orphanedOutput = nativePath.join(outputSourceDirectory, 'orphaned.js');
      const orphanedTestOutput = nativePath.join(outputTestDirectory, 'orphaned-test.js');

      await fs.promises.writeFile(freshSource, 'export const fresh = 1;', 'utf8');
      await fs.promises.writeFile(staleSource, 'export const stale = 1;', 'utf8');
      await fs.promises.writeFile(missingOutputSource, 'export const missing = 1;', 'utf8');

      const freshOutput = nativePath.join(outputSourceDirectory, 'fresh.js');
      const staleOutput = nativePath.join(outputSourceDirectory, 'stale.js');
      await fs.promises.writeFile(freshOutput, 'export const fresh = 1;', 'utf8');
      await fs.promises.writeFile(staleOutput, 'export const stale = 1;', 'utf8');
      await fs.promises.writeFile(orphanedOutput, 'export const orphaned = 1;', 'utf8');
      await fs.promises.writeFile(orphanedTestOutput, 'export const orphanedTest = 1;', 'utf8');

      const earlier = new Date(Date.now() - 60_000);
      const later = new Date(Date.now() + 60_000);
      await fs.promises.utimes(freshSource, earlier, earlier);
      await fs.promises.utimes(freshOutput, later, later);
      await fs.promises.utimes(staleOutput, earlier, earlier);
      await fs.promises.utimes(staleSource, later, later);

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'test-app', path: tempDirectory, mono: false, manager: 'npm' },
        build: { outputFolder: 'dist', toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' },
        modules: {
          'test-app': {
            main: true,
            name: 'test-app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: '',
            outputFolder: 'dist',
            roles: ['std'],
            parents: [],
            files: {
              src: [
                ['src/fresh.ts', 'ts'],
                ['src/stale.ts', 'ts'],
                ['src/missing.ts', 'ts']
              ]
            }
          },
          'ext-lib': {
            name: 'ext-lib',
            version: '1.0.0',
            workspace: false,
            production: true,
            sourceFolder: 'node_modules/ext-lib',
            outputFolder: 'node_modules/ext-lib/dist',
            roles: ['std'],
            parents: [],
            files: {
              src: [['src/missing-ext.js', 'js']]
            }
          }
        }
      };

      const delta = await CompilerUtil.computeStartupDelta(new ManifestIndex(manifest));

      assert.deepStrictEqual(
        delta.filter(event => event.type === 'create').map(event => event.sourceFilePath),
        [missingOutputSource]
      );
      assert.deepStrictEqual(
        delta.filter(event => event.type === 'update').map(event => event.sourceFilePath),
        [staleSource]
      );
      assert.deepStrictEqual(
        delta
          .filter(event => event.type === 'delete')
          .map(event => event.outputFilePath)
          .sort(),
        [orphanedTestOutput, orphanedOutput].sort()
      );
    } finally {
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }
}
