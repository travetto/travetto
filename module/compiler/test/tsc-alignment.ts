import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { pathToFileURL } from 'node:url';

import { type ManifestContext, type ManifestRoot, ManifestUtil, path } from '@travetto/manifest';
import { Suite, Test } from '@travetto/test';
import { WorkspaceWatcher } from '@travetto/watch';

import { Compiler } from '../src/compiler.ts';
import { CompilerEmitUtil } from '../src/emit.ts';
import { CompilerProgram } from '../src/program.ts';
import { CompilerState } from '../src/state.ts';
import { CompilerUtil } from '../src/util.ts';

@Suite()
class CompilerTscAlignmentTests {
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

  async #waitForWatchExit(workspacePath: string, signal: NodeJS.Signals): Promise<{ code: number | null; stdout: string }> {
    const compilerUrl = pathToFileURL(path.resolve('module/compiler/dist/src/compiler.js')).href;
    const child = spawn(
      process.execPath,
      ['--input-type=module', '-e', `import { Compiler } from ${JSON.stringify(compilerUrl)}; await Compiler.main({ watch: true });`],
      { cwd: workspacePath, stdio: ['ignore', 'pipe', 'pipe'] }
    );

    let stdout = '';
    let signaled = false;
    const code = await new Promise<number | null>((resolve, reject) => {
      const timeout = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error(`Timed out waiting for watch exit (${signal}). Output:\n${stdout}`));
      }, 15_000);

      child.stdout.on('data', chunk => {
        stdout += chunk.toString();
        if (!signaled && stdout.includes('Watching for file changes.')) {
          signaled = true;
          child.kill(signal);
        }
      });
      child.on('error', error => {
        clearTimeout(timeout);
        reject(error);
      });
      child.on('exit', exitCode => {
        clearTimeout(timeout);
        resolve(exitCode);
      });
    });

    return { code, stdout };
  }

  @Test()
  verifyExitCodeMapping() {
    assert.strictEqual(CompilerEmitUtil.resolveExitCode({ hasErrors: false, noEmit: false, noEmitOnError: false }), 0);
    assert.strictEqual(CompilerEmitUtil.resolveExitCode({ hasErrors: false, noEmit: true, noEmitOnError: false }), 0);
    assert.strictEqual(CompilerEmitUtil.resolveExitCode({ hasErrors: true, noEmit: true, noEmitOnError: false }), 1);
    assert.strictEqual(CompilerEmitUtil.resolveExitCode({ hasErrors: true, noEmit: false, noEmitOnError: true }), 1);
    assert.strictEqual(CompilerEmitUtil.resolveExitCode({ hasErrors: true, noEmit: false, noEmitOnError: false }), 2);
  }

  @Test()
  async verifyMissingTsconfigThrowsTS5057() {
    const tempDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'trv-missing-tsconfig-')))
    );
    let program: CompilerProgram | undefined;
    try {
      const tsconfigPath = path.join(tempDirectory, 'tsconfig.json');
      assert.throws(() => CompilerProgram.readWorkspaceConfig(tempDirectory), /error TS5057: Cannot find a tsconfig\.json file/);
      assert.strictEqual(fs.existsSync(tsconfigPath), false);

      program = new CompilerProgram(tempDirectory);
      await assert.rejects(() => program!.initialize(), /error TS5057: Cannot find a tsconfig\.json file/);
      assert.strictEqual(fs.existsSync(tsconfigPath), false);
    } finally {
      program?.dispose();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyNoEmitChecksAllFilesWithoutWrites() {
    const tempDirectory = path.toPosix(await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'trv-no-emit-test-'))));
    const originalWrite = process.stdout.write.bind(process.stdout);
    const originalExitCode = process.exitCode;
    let output = '';
    try {
      await fs.promises.mkdir(path.join(tempDirectory, 'src'), { recursive: true });
      await fs.promises.mkdir(path.join(tempDirectory, 'dist', 'src'), { recursive: true });
      await fs.promises.writeFile(
        path.join(tempDirectory, 'package.json'),
        JSON.stringify({ name: 'test-app', version: '1.0.0', type: 'module' }),
        'utf8'
      );
      await fs.promises.writeFile(
        path.join(tempDirectory, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            target: 'ES2022',
            module: 'ESNext',
            moduleResolution: 'bundler',
            declaration: true,
            outDir: './dist'
          }
        }),
        'utf8'
      );

      const sourceFile = path.join(tempDirectory, 'src', 'bad.ts');
      const existingOutput = path.join(tempDirectory, 'dist', 'src', 'bad.js');
      const orphanOutput = path.join(tempDirectory, 'dist', 'src', 'orphan.js');
      await fs.promises.writeFile(sourceFile, "export const value: number = 'oops';\n", 'utf8');
      await fs.promises.writeFile(existingOutput, 'export const existing = true;\n', 'utf8');
      await fs.promises.writeFile(orphanOutput, 'export const orphan = true;\n', 'utf8');

      // Make output newer than source so computeStartupDelta would report 0 changes
      const earlier = new Date(Date.now() - 60_000);
      const later = new Date(Date.now() + 60_000);
      await fs.promises.utimes(sourceFile, earlier, earlier);
      await fs.promises.utimes(existingOutput, later, later);

      const entries = this.#createEntries(tempDirectory, ['src/bad.ts']);
      const delta = await CompilerUtil.computeStartupDelta(entries);
      assert.strictEqual(delta.filter(event => event.type !== 'delete').length, 0);

      const state = await CompilerState.get(tempDirectory, entries, false, true);
      process.stdout.write = ((chunk: string | Uint8Array): boolean => {
        output += chunk.toString();
        return true;
      }) as typeof process.stdout.write;

      const context: ManifestContext = {
        workspace: { name: 'test-app', path: tempDirectory, mono: false, manager: 'npm' },
        build: { toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' }
      };
      const result = await new Compiler(context, state, [], { watch: false, noEmit: true }).run();

      assert.strictEqual(result, false);
      assert.strictEqual(process.exitCode, 1);
      assert(output.includes('error TS2322:'), `Expected TS2322 diagnostic in output:\n${output}`);
      assert.strictEqual(await fs.promises.readFile(existingOutput, 'utf8'), 'export const existing = true;\n');
      assert.strictEqual(fs.existsSync(orphanOutput), true);
      assert.strictEqual(fs.existsSync(ManifestUtil.getManifestLocation(context)), false);
    } finally {
      process.stdout.write = originalWrite;
      process.exitCode = originalExitCode;
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyCustomOutDirFromTsconfig() {
    const tempDirectory = path.toPosix(await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'trv-custom-outdir-'))));
    try {
      await fs.promises.mkdir(path.join(tempDirectory, 'src'), { recursive: true });
      await fs.promises.writeFile(
        path.join(tempDirectory, 'package.json'),
        JSON.stringify({ name: 'test-app', version: '1.0.0', type: 'module' }),
        'utf8'
      );
      await fs.promises.writeFile(
        path.join(tempDirectory, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            target: 'ES2022',
            module: 'ESNext',
            moduleResolution: 'bundler',
            declaration: true,
            outDir: './build-out'
          }
        }),
        'utf8'
      );
      await fs.promises.writeFile(path.join(tempDirectory, 'src', 'alpha.ts'), 'export const alpha = 1;\n', 'utf8');

      const entries = CompilerUtil.discoverWorkspaceEntries(tempDirectory);
      assert.strictEqual(entries.length, 1);
      assert.strictEqual(entries[0].outDir, path.join(tempDirectory, 'build-out'));
    } finally {
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyTscDiagnosticsAndTotalErrorCount() {
    const tempDirectory = path.toPosix(await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'trv-diag-format-'))));
    let state: CompilerState | undefined;
    try {
      await fs.promises.mkdir(path.join(tempDirectory, 'src'), { recursive: true });
      await fs.promises.writeFile(
        path.join(tempDirectory, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            target: 'ES2022',
            module: 'ESNext',
            moduleResolution: 'bundler'
          }
        }),
        'utf8'
      );
      await fs.promises.writeFile(
        path.join(tempDirectory, 'src', 'one.ts'),
        "export const first: number = 'a';\nexport const second: number = 'b';\n",
        'utf8'
      );
      await fs.promises.writeFile(path.join(tempDirectory, 'src', 'two.ts'), "export const third: number = 'c';\n", 'utf8');

      const entries = this.#createEntries(tempDirectory, ['src/one.ts', 'src/two.ts']);
      state = await CompilerState.get(tempDirectory, entries, false, true);
      const diagnostics = await state.checkAllFiles();

      assert.strictEqual(state.failureCount, 2);
      assert.strictEqual(state.getTotalErrorCount(), 3);

      const formatted = CompilerEmitUtil.formatDiagnosticsForDisplay(diagnostics, state.getFormatDiagnosticsHost(), false);
      assert(formatted.includes('error TS2322:'), `Expected TS2322 in formatted output:\n${formatted}`);
      assert(!/^\d{4}-\d{2}-\d{2}T/.test(formatted), `Expected no ISO timestamp prefix:\n${formatted}`);
    } finally {
      state?.dispose();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyWatchOptionsNormalizationAndExclusion() {
    const normalized = CompilerEmitUtil.normalizeWatchIgnores({
      excludeDirectories: ['**/out', 'generated/'],
      excludeFiles: ['**/ignore-me.ts']
    });
    assert.deepStrictEqual(normalized, ['**/out', '**/out/**', 'generated', 'generated/**', '**/ignore-me.ts']);

    const tempDirectory = path.toPosix(await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'trv-watch-ignore-'))));
    const controller = new AbortController();
    let watcher: WorkspaceWatcher | undefined;
    try {
      await fs.promises.mkdir(path.join(tempDirectory, 'src'), { recursive: true });
      await fs.promises.mkdir(path.join(tempDirectory, 'out'), { recursive: true });
      await fs.promises.writeFile(
        path.join(tempDirectory, 'package.json'),
        JSON.stringify({ name: 'test-app', version: '1.0.0', type: 'module' }),
        'utf8'
      );
      await fs.promises.writeFile(
        path.join(tempDirectory, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            target: 'ES2022',
            module: 'ESNext',
            moduleResolution: 'bundler'
          },
          watchOptions: {
            excludeDirectories: ['**/out'],
            excludeFiles: ['**/ignored.ts']
          }
        }),
        'utf8'
      );
      await fs.promises.writeFile(path.join(tempDirectory, 'src', 'kept.ts'), 'export const kept = 1;\n', 'utf8');

      const config = CompilerProgram.readWorkspaceConfig(tempDirectory);
      assert.deepStrictEqual(config.watchOptions, {
        excludeDirectories: ['**/out'],
        excludeFiles: ['**/ignored.ts']
      });

      const context: ManifestContext = {
        workspace: { name: 'test-app', path: tempDirectory, mono: false, manager: 'npm' },
        build: { toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' }
      };
      await ManifestUtil.writeManifest(await ManifestUtil.buildManifest(context));

      const ignores = CompilerEmitUtil.normalizeWatchIgnores(config.watchOptions);
      watcher = new WorkspaceWatcher({ context, signal: controller.signal, ignores });
      await watcher.start();

      const seenFiles: string[] = [];
      const watchPromise = watcher.watch(event => {
        seenFiles.push(event.file);
        if (event.file === 'src/kept.ts') {
          controller.abort();
        }
      });

      await fs.promises.writeFile(path.join(tempDirectory, 'out', 'excluded.ts'), 'export const excluded = 1;\n', 'utf8');
      await fs.promises.writeFile(path.join(tempDirectory, 'src', 'ignored.ts'), 'export const ignored = 1;\n', 'utf8');
      await new Promise(resolve => setTimeout(resolve, 150));
      await fs.promises.writeFile(path.join(tempDirectory, 'src', 'kept.ts'), 'export const kept = 2;\n', 'utf8');

      await watchPromise;
      assert(seenFiles.includes('src/kept.ts'));
      assert(!seenFiles.some(file => file.includes('excluded.ts')), `Unexpected excluded event: ${seenFiles.join(', ')}`);
      assert(!seenFiles.some(file => file.includes('ignored.ts')), `Unexpected ignored event: ${seenFiles.join(', ')}`);
    } finally {
      controller.abort();
      await watcher?.close();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyWatchSummaryLinesAndSignalExitCodes() {
    const tempDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'trv-watch-protocol-')))
    );
    try {
      await fs.promises.mkdir(path.join(tempDirectory, 'src'), { recursive: true });
      await fs.promises.mkdir(path.join(tempDirectory, 'dist', 'src'), { recursive: true });
      await fs.promises.writeFile(
        path.join(tempDirectory, 'package.json'),
        JSON.stringify({ name: 'test-app', version: '1.0.0', type: 'module' }),
        'utf8'
      );
      await fs.promises.writeFile(
        path.join(tempDirectory, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            target: 'ES2022',
            module: 'ESNext',
            moduleResolution: 'bundler',
            outDir: './dist'
          }
        }),
        'utf8'
      );
      const sourceFile = path.join(tempDirectory, 'src', 'index.ts');
      const outputFile = path.join(tempDirectory, 'dist', 'src', 'index.js');
      await fs.promises.writeFile(sourceFile, 'export const ok = true;\n', 'utf8');
      await fs.promises.writeFile(outputFile, 'export const ok = true;\n', 'utf8');

      const earlier = new Date(Date.now() - 60_000);
      const later = new Date(Date.now() + 60_000);
      await fs.promises.utimes(sourceFile, earlier, earlier);
      await fs.promises.utimes(outputFile, later, later);

      const sigintResult = await this.#waitForWatchExit(tempDirectory, 'SIGINT');
      assert.strictEqual(sigintResult.code, 130);
      assert(/^\[[^\]]+\] Starting compilation in watch mode\.\.\.$/m.test(sigintResult.stdout));
      assert(/^\[[^\]]+\] Found 0 errors\. Watching for file changes\.$/m.test(sigintResult.stdout));

      const sigtermResult = await this.#waitForWatchExit(tempDirectory, 'SIGTERM');
      assert.strictEqual(sigtermResult.code, 143);
    } finally {
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  verifyDiagnosticColorEnvironmentPrecedence() {
    assert.strictEqual(CompilerEmitUtil.shouldUseColor({}, true), true);
    assert.strictEqual(CompilerEmitUtil.shouldUseColor({}, false), false);
    assert.strictEqual(CompilerEmitUtil.shouldUseColor({ NO_COLOR: '1' }, true), false);
    assert.strictEqual(CompilerEmitUtil.shouldUseColor({ NODE_DISABLE_COLORS: '1' }, true), false);
    assert.strictEqual(CompilerEmitUtil.shouldUseColor({ FORCE_COLOR: '0' }, true), false);
    assert.strictEqual(CompilerEmitUtil.shouldUseColor({ FORCE_COLOR: 'false' }, true), false);
    assert.strictEqual(CompilerEmitUtil.shouldUseColor({ FORCE_COLOR: '1', NO_COLOR: '1' }, false), true);
    assert.strictEqual(CompilerEmitUtil.shouldUseColor({ FORCE_COLOR: '' }, false), true);
  }

  @Test()
  async verifyInvalidTsconfigThrowsConfigDiagnostics() {
    const tempDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'trv-invalid-tsconfig-')))
    );
    try {
      await fs.promises.writeFile(
        path.join(tempDirectory, 'tsconfig.json'),
        JSON.stringify({ compilerOptions: { unknownTravettoFlag: true } }),
        'utf8'
      );
      assert.throws(() => CompilerProgram.readWorkspaceConfig(tempDirectory), /TS5023/);
    } finally {
      CompilerProgram.closeApi();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyForceRebuildsUpToDateOutputs() {
    const tempDirectory = path.toPosix(await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'trv-force-rebuild-'))));
    try {
      await fs.promises.mkdir(path.join(tempDirectory, 'src'), { recursive: true });
      await fs.promises.mkdir(path.join(tempDirectory, 'dist', 'src'), { recursive: true });
      await fs.promises.writeFile(
        path.join(tempDirectory, 'package.json'),
        JSON.stringify({ name: 'force-app', version: '1.0.0', type: 'module' }),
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
            outDir: './dist'
          }
        }),
        'utf8'
      );

      const sourceFile = path.join(tempDirectory, 'src', 'index.ts');
      const outputFile = path.join(tempDirectory, 'dist', 'src', 'index.js');
      await fs.promises.writeFile(sourceFile, 'export const value: number = 42;\n', 'utf8');
      await fs.promises.writeFile(outputFile, 'export const stale = true;\n', 'utf8');

      // Make output newer than source so incremental build skips it
      const earlier = new Date(Date.now() - 60_000);
      const later = new Date(Date.now() + 60_000);
      await fs.promises.utimes(sourceFile, earlier, earlier);
      await fs.promises.utimes(outputFile, later, later);

      const entries = this.#createEntries(tempDirectory, ['src/index.ts']);
      const delta = await CompilerUtil.computeStartupDelta(entries);
      assert.strictEqual(delta.length, 0);

      const state = await CompilerState.get(tempDirectory, entries, false, false);
      const context: ManifestContext = {
        workspace: { name: 'force-app', path: tempDirectory, mono: false, manager: 'npm' },
        build: { toolFolder: '.trv/tool' },
        main: { name: 'force-app', folder: '', version: '1.0.0' }
      };
      const result = await new Compiler(context, state, delta, { watch: false, force: true }).run();

      assert.strictEqual(result, true);
      const rewritten = await fs.promises.readFile(outputFile, 'utf8');
      assert(rewritten.includes('export const value = 42;'), `Expected forced output rewrite, got:\n${rewritten}`);
    } finally {
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyProgramWideNoEmitOnError() {
    const tempDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'trv-no-emit-on-error-')))
    );
    const originalWrite = process.stdout.write.bind(process.stdout);
    const originalExitCode = process.exitCode;
    let state: CompilerState | undefined;
    try {
      await fs.promises.mkdir(path.join(tempDirectory, 'src'), { recursive: true });
      await fs.promises.writeFile(
        path.join(tempDirectory, 'package.json'),
        JSON.stringify({ name: 'no-emit-on-error-app', version: '1.0.0', type: 'module' }),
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
            noEmitOnError: true,
            outDir: './dist'
          }
        }),
        'utf8'
      );

      const goodFile = path.join(tempDirectory, 'src', 'good.ts');
      const badFile = path.join(tempDirectory, 'src', 'bad.ts');
      const goodOutput = path.join(tempDirectory, 'dist', 'src', 'good.js');
      const badOutput = path.join(tempDirectory, 'dist', 'src', 'bad.js');

      await fs.promises.writeFile(goodFile, 'export const good: number = 1;\n', 'utf8');
      await fs.promises.writeFile(badFile, "export const bad: number = 'oops';\n", 'utf8');

      const entries = this.#createEntries(tempDirectory, ['src/good.ts', 'src/bad.ts']);
      state = await CompilerState.get(tempDirectory, entries, false, false);
      process.stdout.write = (() => true) as typeof process.stdout.write;

      const context: ManifestContext = {
        workspace: { name: 'no-emit-on-error-app', path: tempDirectory, mono: false, manager: 'npm' },
        build: { toolFolder: '.trv/tool' },
        main: { name: 'no-emit-on-error-app', folder: '', version: '1.0.0' }
      };
      const delta = await CompilerUtil.computeStartupDelta(entries);
      const firstRun = await new Compiler(context, state, delta, { watch: false }).run();

      assert.strictEqual(firstRun, false);
      assert.strictEqual(process.exitCode, 1);
      assert.strictEqual(fs.existsSync(goodOutput), false);
      assert.strictEqual(fs.existsSync(badOutput), false);

      // Fixing the broken file should emit both outputs cleanly
      await fs.promises.writeFile(badFile, 'export const bad: number = 2;\n', 'utf8');
      const recoveryState = await CompilerState.get(tempDirectory, entries, false, false);
      state = recoveryState;
      const recoveryDelta = await CompilerUtil.computeStartupDelta(entries);
      const secondRun = await new Compiler(context, recoveryState, recoveryDelta, { watch: false }).run();

      assert.strictEqual(secondRun, true);
      assert.strictEqual(fs.existsSync(goodOutput), true);
      assert.strictEqual(fs.existsSync(badOutput), true);
    } finally {
      state?.dispose();
      process.stdout.write = originalWrite;
      process.exitCode = originalExitCode;
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }
}
