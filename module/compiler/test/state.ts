import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';

import * as tss from 'typescript/sync';

import { ManifestIndex, path } from '@travetto/manifest';
import { Suite, Test } from '@travetto/test';
import { TransformerManager } from '@travetto/transformer';

import { CompilerEmitUtil } from '../src/emit.ts';
import { CompilerProgram } from '../src/program.ts';
import { CompilerState } from '../src/state.ts';
import { CompilerUtil } from '../src/util.ts';

@Suite()
class CompilerStateTests {
  #createEntries(workspacePath: string, files: string[], outputFolder = 'dist') {
    const outDir = path.resolve(workspacePath, outputFolder);
    return files.map(file => {
      const sourceFilePath = path.resolve(workspacePath, file);
      return {
        sourceFilePath,
        outputFilePath: CompilerUtil.resolveOutputFile(sourceFilePath, workspacePath, outDir),
        rootDir: workspacePath,
        outDir
      };
    });
  }

  @Test()
  async verifyRemoveSource() {
    const state = await CompilerState.get('/test/app', this.#createEntries('/test/app', ['src/alpha.ts']));
    try {
      const alphaSource = path.resolve('/test/app/src/alpha.ts');

      assert(state.getBySource(alphaSource));
      assert.strictEqual(state.hasErrors(), false);
      assert.strictEqual(state.hasErrors(alphaSource), false);
      assert.strictEqual(state.failureCount, 0);

      const removed = await state.removeSource(alphaSource);
      assert.strictEqual(removed, true);
      assert(!state.getBySource(alphaSource));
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
    const state = await CompilerState.get('/test/app', this.#createEntries('/test/app', ['src/alpha.ts']));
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
  async verifyInPlaceDistAndTestEmit() {
    const tempDirectory = path.toPosix(await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'inplace-emit-test-'))));
    let state: CompilerState | undefined;
    try {
      await fs.promises.mkdir(path.join(tempDirectory, 'src'), { recursive: true });
      await fs.promises.mkdir(path.join(tempDirectory, 'test'), { recursive: true });
      await fs.promises.mkdir(path.join(tempDirectory, 'bin'), { recursive: true });

      const sourceFile = path.join(tempDirectory, 'src/alpha.ts');
      const testFile = path.join(tempDirectory, 'test/alpha.ts');
      const binFile = path.join(tempDirectory, 'bin/cli.js');

      await fs.promises.writeFile(path.join(tempDirectory, 'package.json'), JSON.stringify({ name: 'identity-test' }), 'utf8');
      await fs.promises.writeFile(
        path.join(tempDirectory, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: { target: 'ES2022', declaration: true, allowImportingTsExtensions: true, rewriteRelativeImportExtensions: true }
        }),
        'utf8'
      );
      await fs.promises.writeFile(sourceFile, 'export const alpha: number = 1;\n', 'utf8');
      await fs.promises.writeFile(testFile, "import { alpha } from '../src/alpha.ts';\nexport const testValue = alpha;\n", 'utf8');
      await fs.promises.writeFile(binFile, "console.log('cli');\n", 'utf8');

      state = await CompilerState.get(
        tempDirectory,
        this.#createEntries(tempDirectory, ['src/alpha.ts', 'test/alpha.ts', 'bin/cli.js']),
        false
      );
      for await (const result of state.compileAffectedFiles([sourceFile, testFile, binFile])) {
        assert.deepStrictEqual(result.diagnostics, []);
      }

      const distJs = await fs.promises.readFile(path.join(tempDirectory, 'dist/src/alpha.js'), 'utf8');
      const distDts = await fs.promises.readFile(path.join(tempDirectory, 'dist/src/alpha.d.ts'), 'utf8');
      const testJs = await fs.promises.readFile(path.join(tempDirectory, 'dist/test/alpha.js'), 'utf8');

      assert(distJs.includes('export const alpha = 1;'));
      assert(distDts.includes('export declare const alpha: number;'));
      assert(testJs.includes('../src/alpha.js'));
      assert.strictEqual(await fs.promises.readFile(binFile, 'utf8'), "console.log('cli');\n");
    } finally {
      state?.dispose();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyWorkspaceScopedLazyDependencyTracking() {
    const tempDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'dep-tracking-test-'));
    let buildState: CompilerState | undefined;
    let watchState: CompilerState | undefined;
    try {
      const applicationSourceDirectory = path.join(tempDirectory, 'src');
      const librarySourceDirectory = path.join(tempDirectory, 'node_modules', 'ext-lib', 'src');
      await fs.promises.mkdir(applicationSourceDirectory, { recursive: true });
      await fs.promises.mkdir(librarySourceDirectory, { recursive: true });

      const leafFile = path.join(applicationSourceDirectory, 'leaf.ts');
      const barrelFile = path.join(applicationSourceDirectory, 'barrel.ts');
      const consumerFile = path.join(applicationSourceDirectory, 'consumer.ts');
      const externalHelperFile = path.join(librarySourceDirectory, 'helper.ts');
      const externalInternalFile = path.join(librarySourceDirectory, 'internal.ts');

      await fs.promises.writeFile(path.join(tempDirectory, 'package.json'), JSON.stringify({ name: 'identity-test' }), 'utf8');
      await fs.promises.writeFile(
        path.join(tempDirectory, 'tsconfig.json'),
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

      const entries = this.#createEntries(path.toPosix(tempDirectory), ['src/leaf.ts', 'src/barrel.ts', 'src/consumer.ts']);

      // Non-watch builds skip dependency tracking completely
      buildState = await CompilerState.get(path.toPosix(tempDirectory), entries, false);
      for await (const _ of buildState.compileAffectedFiles([leafFile, barrelFile, consumerFile])) {
        // Compile
      }
      assert.deepStrictEqual(buildState.getImporters(leafFile), []);
      assert.deepStrictEqual(buildState.getImporters(barrelFile), []);

      // Watch mode warms program without eagerly scanning all uncompiled files
      watchState = await CompilerState.get(path.toPosix(tempDirectory), entries, true);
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
      assert(compiled.find(item => item.sourceFilePath === consumerFile)!.diagnostics > 0);
    } finally {
      buildState?.dispose();
      watchState?.dispose();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyTypeScriptEmitExceptionRecovery() {
    const tempDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'emit-recovery-test-'));
    let state: CompilerState | undefined;
    try {
      const srcDir = path.join(tempDirectory, 'src');
      await fs.promises.mkdir(srcDir, { recursive: true });
      const alphaFile = path.join(srcDir, 'alpha.ts');
      await fs.promises.writeFile(alphaFile, 'export const a = 1;', 'utf8');
      await fs.promises.writeFile(path.join(tempDirectory, 'package.json'), JSON.stringify({ name: 'identity-test' }), 'utf8');
      await fs.promises.writeFile(
        path.join(tempDirectory, 'tsconfig.json'),
        JSON.stringify({ compilerOptions: { target: 'ES2022' } }),
        'utf8'
      );

      // Block output directory creation with a regular file so program.emit throws
      const blockingOutput = path.join(tempDirectory, 'dist');
      await fs.promises.mkdir(path.dirname(blockingOutput), { recursive: true });
      await fs.promises.writeFile(blockingOutput, 'blocker', 'utf8');

      state = await CompilerState.get(
        path.toPosix(tempDirectory),
        this.#createEntries(path.toPosix(tempDirectory), ['src/alpha.ts']),
        true
      );
      const failedResults: { sourceFilePath: string; diagnostics: number }[] = [];
      for await (const result of state.compileAffectedFiles([alphaFile])) {
        failedResults.push({ sourceFilePath: result.sourceFilePath, diagnostics: result.diagnostics.length });
      }
      assert.strictEqual(failedResults.length, 1);
      assert.strictEqual(failedResults[0].diagnostics, 1);
      assert.strictEqual(state.hasErrors(alphaFile), true);

      // Remove blocker and verify next compile recovers cleanly
      await fs.promises.rm(blockingOutput, { force: true });
      const recoveredResults: { sourceFilePath: string; diagnostics: number }[] = [];
      for await (const result of state.compileAffectedFiles([alphaFile])) {
        recoveredResults.push({ sourceFilePath: result.sourceFilePath, diagnostics: result.diagnostics.length });
      }
      assert.strictEqual(recoveredResults.length, 1);
      assert.strictEqual(recoveredResults[0].diagnostics, 0);
      assert.strictEqual(state.hasErrors(alphaFile), false);
    } finally {
      state?.dispose();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyTransitiveBarrelPropagationWhenBarrelCompiledFirst() {
    const tempDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'barrel-order-test-'));
    let state: CompilerState | undefined;
    try {
      const sourceDirectory = path.join(tempDirectory, 'src');
      await fs.promises.mkdir(sourceDirectory, { recursive: true });

      const leafFile = path.join(sourceDirectory, 'leaf.ts');
      const barrelFile = path.join(sourceDirectory, 'barrel.ts');
      const consumerFile = path.join(sourceDirectory, 'consumer.ts');

      await fs.promises.writeFile(path.join(tempDirectory, 'package.json'), JSON.stringify({ name: 'identity-test' }), 'utf8');
      await fs.promises.writeFile(
        path.join(tempDirectory, 'tsconfig.json'),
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

      state = await CompilerState.get(
        path.toPosix(tempDirectory),
        this.#createEntries(path.toPosix(tempDirectory), ['src/leaf.ts', 'src/barrel.ts', 'src/consumer.ts']),
        true
      );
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
      assert(compiled.find(item => item.sourceFilePath === consumerFile)!.diagnostics > 0);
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
    assert(appended.endsWith('\n//# sourceMappingURL=emit.js.map'));

    const withExistingTrailing = `${withEmbedded}\n//# sourceMappingURL=old.js.map\n`;
    const replaced = CompilerEmitUtil.attachSourceMappingUrl(withExistingTrailing, 'new.js.map');
    assert.notStrictEqual(replaced.indexOf('const directive = `//# sourceMappingURL=${mapFileName}`;'), -1);
    assert(replaced.endsWith('\n//# sourceMappingURL=new.js.map\n'));
    assert.strictEqual(replaced.indexOf('old.js.map'), -1);
  }

  @Test()
  async verifyUntouchedSourceFilePreservesIdentity() {
    const tempDirectory = path.toPosix(await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'identity-test-'))));
    let state: CompilerState | undefined;
    try {
      const sourceDirectory = path.join(tempDirectory, 'src');
      await fs.promises.mkdir(sourceDirectory, { recursive: true });

      const plainFile = path.join(sourceDirectory, 'plain.ts');
      const helperFile = path.join(sourceDirectory, 'helper.ts');
      const consumerFile = path.join(sourceDirectory, 'consumer.ts');

      await fs.promises.writeFile(path.join(tempDirectory, 'package.json'), JSON.stringify({ name: 'identity-test' }), 'utf8');
      await fs.promises.writeFile(
        path.join(tempDirectory, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            target: 'ES2022',
            module: 'ESNext',
            moduleResolution: 'bundler',
            allowImportingTsExtensions: true,
            rewriteRelativeImportExtensions: true,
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

      state = await CompilerState.get(
        tempDirectory,
        this.#createEntries(tempDirectory, ['src/plain.ts', 'src/helper.ts', 'src/consumer.ts']),
        false
      );
      const program = await state.getProgram();
      const transformerManager = TransformerManager.create();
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

      const plainOutput = await fs.promises.readFile(path.join(tempDirectory, 'dist/src/plain.js'), 'utf8');
      const consumerOutput = await fs.promises.readFile(path.join(tempDirectory, 'dist/src/consumer.js'), 'utf8');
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
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'force-refresh-test-')))
    );
    let state: CompilerState | undefined;
    try {
      const sourceDirectory = path.join(tempDirectory, 'src');
      await fs.promises.mkdir(sourceDirectory, { recursive: true });
      const alphaFile = path.join(sourceDirectory, 'alpha.ts');

      await fs.promises.writeFile(path.join(tempDirectory, 'package.json'), JSON.stringify({ name: 'identity-test' }), 'utf8');
      await fs.promises.writeFile(
        path.join(tempDirectory, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: { target: 'ES2022', declaration: true, allowImportingTsExtensions: true, rewriteRelativeImportExtensions: true }
        }),
        'utf8'
      );
      await fs.promises.writeFile(alphaFile, 'export const count: number = 1;\n', 'utf8');

      state = await CompilerState.get(tempDirectory, this.#createEntries(tempDirectory, ['src/alpha.ts']), true);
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
      assert.strictEqual(refreshedResults.length, 1);
      assert(refreshedResults[0].diagnostics > 0);

      const emittedOutput = await fs.promises.readFile(path.join(tempDirectory, 'dist/src/alpha.js'), 'utf8');
      assert(emittedOutput.includes('bad'));
    } finally {
      state?.dispose();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyTsgoProcessCrashRecovery() {
    const tempDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'crash-recovery-test-')))
    );
    let compilerProgram: CompilerProgram | undefined;
    try {
      const sourceDirectory = path.join(tempDirectory, 'src');
      await fs.promises.mkdir(sourceDirectory, { recursive: true });
      const alphaFile = path.join(sourceDirectory, 'alpha.ts');

      await fs.promises.writeFile(path.join(tempDirectory, 'package.json'), JSON.stringify({ name: 'identity-test' }), 'utf8');
      await fs.promises.writeFile(
        path.join(tempDirectory, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: { target: 'ES2022', declaration: true, allowImportingTsExtensions: true, rewriteRelativeImportExtensions: true }
        }),
        'utf8'
      );
      await fs.promises.writeFile(alphaFile, 'export const count: number = 1;\n', 'utf8');

      compilerProgram = new CompilerProgram(tempDirectory);
      const initialProgram = await compilerProgram.getProgram(() => [alphaFile]);
      assert.strictEqual(initialProgram.getSemanticDiagnostics(alphaFile).length, 0);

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
      assert.strictEqual(recoveredProgram.getSemanticDiagnostics(alphaFile).length, 0);
      const file = recoveredProgram.getSourceFile(alphaFile);
      assert.ok(file);
      assert(file.text.includes('count: number = 1'));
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
      assert.strictEqual(parsedDefaults.options.noEmit, undefined);
    } finally {
      api.close();
    }

    const tempDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'no-emit-override-test-')))
    );
    let compilerProgram: CompilerProgram | undefined;
    try {
      await fs.promises.mkdir(path.join(tempDirectory, 'src'), { recursive: true });
      await fs.promises.writeFile(path.join(tempDirectory, 'tsconfig.json'), JSON.stringify({ extends: tsconfigTrvPath }), 'utf8');
      await fs.promises.writeFile(path.join(tempDirectory, 'src', 'alpha.ts'), 'export const alpha = 1;', 'utf8');

      compilerProgram = new CompilerProgram(tempDirectory);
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
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'startup-delta-test-')))
    );
    try {
      const sourceDirectory = path.join(tempDirectory, 'src');
      const outputModuleRoot = path.join(tempDirectory, 'dist');
      const outputSourceDirectory = path.join(outputModuleRoot, 'src');
      const outputTestDirectory = path.join(outputModuleRoot, 'test');
      await fs.promises.mkdir(sourceDirectory, { recursive: true });
      await fs.promises.mkdir(outputSourceDirectory, { recursive: true });
      await fs.promises.mkdir(outputTestDirectory, { recursive: true });

      const freshSource = path.join(sourceDirectory, 'fresh.ts');
      const staleSource = path.join(sourceDirectory, 'stale.ts');
      const missingOutputSource = path.join(sourceDirectory, 'missing.ts');
      const orphanedOutput = path.join(outputSourceDirectory, 'orphaned.js');
      const orphanedTestOutput = path.join(outputTestDirectory, 'orphaned-test.js');

      await fs.promises.writeFile(freshSource, 'export const fresh = 1;', 'utf8');
      await fs.promises.writeFile(staleSource, 'export const stale = 1;', 'utf8');
      await fs.promises.writeFile(missingOutputSource, 'export const missing = 1;', 'utf8');

      const freshOutput = path.join(outputSourceDirectory, 'fresh.js');
      const staleOutput = path.join(outputSourceDirectory, 'stale.js');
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

      const delta = await CompilerUtil.computeStartupDelta(
        this.#createEntries(tempDirectory, ['src/fresh.ts', 'src/stale.ts', 'src/missing.ts'])
      );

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

  @Test()
  async verifyMtsAndCtsEmitOutputs() {
    const tempDirectory = path.toPosix(await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mts-cts-emit-test-'))));
    let state: CompilerState | undefined;
    try {
      await fs.promises.mkdir(path.join(tempDirectory, 'src'), { recursive: true });
      const mtsFile = path.join(tempDirectory, 'src/module.mts');
      const ctsFile = path.join(tempDirectory, 'src/common.cts');

      await fs.promises.writeFile(path.join(tempDirectory, 'package.json'), JSON.stringify({ name: 'mts-cts-test', type: 'module' }));
      await fs.promises.writeFile(
        path.join(tempDirectory, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            target: 'ESNext',
            module: 'nodenext',
            moduleResolution: 'nodenext',
            declaration: true,
            outDir: 'dist'
          }
        })
      );
      await fs.promises.writeFile(mtsFile, 'export const esmValue: number = 1;\n');
      await fs.promises.writeFile(ctsFile, 'export const cjsValue: number = 2;\n');

      state = await CompilerState.get(tempDirectory, this.#createEntries(tempDirectory, ['src/module.mts', 'src/common.cts']), false);
      for await (const result of state.compileAffectedFiles([mtsFile, ctsFile])) {
        assert.deepStrictEqual(result.diagnostics, []);
      }

      const mjs = await fs.promises.readFile(path.join(tempDirectory, 'dist/src/module.mjs'), 'utf8');
      const dmts = await fs.promises.readFile(path.join(tempDirectory, 'dist/src/module.d.mts'), 'utf8');
      const cjs = await fs.promises.readFile(path.join(tempDirectory, 'dist/src/common.cjs'), 'utf8');
      const dcts = await fs.promises.readFile(path.join(tempDirectory, 'dist/src/common.d.cts'), 'utf8');

      assert(mjs.includes('export const esmValue = 1;'));
      assert(dmts.includes('export declare const esmValue: number;'));
      assert(cjs.includes('exports.cjsValue = 2;'));
      assert(dcts.includes('export declare const cjsValue: number;'));
    } finally {
      state?.dispose();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test('Verify transitive projectReferences are discovered recursively')
  async verifyTransitiveProjectReferences(): Promise<void> {
    const tempDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'trv-transitive-refs-'));
    try {
      const packageADirectory = path.join(tempDirectory, 'packages', 'pkg-a');
      const packageBDirectory = path.join(tempDirectory, 'packages', 'pkg-b');
      await fs.promises.mkdir(path.join(packageADirectory, 'src'), { recursive: true });
      await fs.promises.mkdir(path.join(packageBDirectory, 'src'), { recursive: true });

      await fs.promises.writeFile(
        path.join(tempDirectory, 'tsconfig.json'),
        JSON.stringify({ files: [], references: [{ path: './packages/pkg-a' }] })
      );
      await fs.promises.writeFile(
        path.join(packageADirectory, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: { outDir: './dist', rootDir: '.', composite: true },
          include: ['src/**/*.ts'],
          references: [{ path: '../pkg-b' }]
        })
      );
      await fs.promises.writeFile(
        path.join(packageBDirectory, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: { outDir: './dist', rootDir: '.', composite: true },
          include: ['src/**/*.ts']
        })
      );
      await fs.promises.writeFile(path.join(packageADirectory, 'src', 'index.ts'), 'export const alpha = 1;\n');
      const leafFile = path.toPosix(path.resolve(packageBDirectory, 'src', 'leaf.ts'));
      await fs.promises.writeFile(leafFile, 'export const beta = 2;\n');

      const entries = CompilerUtil.discoverWorkspaceEntries(tempDirectory);
      assert(
        entries.some(entry => entry.sourceFilePath === leafFile),
        `Expected transitive source file ${leafFile} to be discovered`
      );
    } finally {
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test('Verify declaration map sources resolve relative to module dist output')
  async verifyDeclarationMapRelativeSources(): Promise<void> {
    const tempDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'trv-dts-map-sources-')))
    );
    let state: CompilerState | undefined;
    try {
      const packageDirectory = path.join(tempDirectory, 'packages', 'nested', 'pkg-a');
      const sourceFile = path.join(packageDirectory, 'src', 'alpha.ts');
      await fs.promises.mkdir(path.dirname(sourceFile), { recursive: true });
      await fs.promises.writeFile(
        path.join(tempDirectory, 'package.json'),
        JSON.stringify({ name: 'mono-root', type: 'module', workspaces: ['packages/nested/*'] }),
        'utf8'
      );
      await fs.promises.writeFile(
        path.join(packageDirectory, 'package.json'),
        JSON.stringify({ name: '@test/pkg-a', type: 'module' }),
        'utf8'
      );
      await fs.promises.writeFile(
        path.join(tempDirectory, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            target: 'ESNext',
            module: 'nodenext',
            moduleResolution: 'nodenext',
            declaration: true,
            declarationMap: true,
            sourceMap: true,
            inlineSources: true,
            outDir: 'dist',
            rootDir: '.'
          },
          files: [],
          references: [{ path: './packages/nested/pkg-a' }]
        }),
        'utf8'
      );
      await fs.promises.writeFile(
        path.join(packageDirectory, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            target: 'ESNext',
            module: 'nodenext',
            moduleResolution: 'nodenext',
            declaration: true,
            declarationMap: true,
            sourceMap: true,
            inlineSources: true,
            outDir: 'dist',
            rootDir: '.'
          },
          include: ['src/**/*.ts']
        }),
        'utf8'
      );
      await fs.promises.writeFile(sourceFile, 'export const alpha: number = 1;\n', 'utf8');

      const entries = CompilerUtil.discoverWorkspaceEntries(tempDirectory);
      state = await CompilerState.get(tempDirectory, entries, false);
      for await (const result of state.compileAffectedFiles([sourceFile])) {
        assert.deepStrictEqual(result.diagnostics, []);
      }

      const dtsMap = JSON.parse(await fs.promises.readFile(path.join(packageDirectory, 'dist', 'src', 'alpha.d.ts.map'), 'utf8')) as {
        file: string;
        sources: string[];
      };
      const jsMap = JSON.parse(await fs.promises.readFile(path.join(packageDirectory, 'dist', 'src', 'alpha.js.map'), 'utf8')) as {
        file: string;
        sources: string[];
      };

      assert.strictEqual(dtsMap.file, 'alpha.d.ts');
      assert.deepStrictEqual(dtsMap.sources, ['../../src/alpha.ts']);
      assert.strictEqual(jsMap.file, 'alpha.js');
      assert.deepStrictEqual(jsMap.sources, ['../../src/alpha.ts']);
    } finally {
      state?.dispose();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }
}
