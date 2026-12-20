import assert from 'node:assert';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { pathToFileURL } from 'node:url';

import { type ManifestContext, ManifestIndex, type ManifestRoot, ManifestUtil, path } from '@travetto/manifest';
import { Suite, Test } from '@travetto/test';
import { WorkspaceWatcher } from '@travetto/watch';

import { Compiler } from '../src/compiler.ts';
import { CompilerEmitUtil } from '../src/emit.ts';
import { CompilerProgram } from '../src/program.ts';
import { CompilerState } from '../src/state.ts';
import { CompilerUtil } from '../src/util.ts';

@Suite()
class CompilerTscAlignmentTests {
  #createManifest(workspacePath: string, files: string[], outputFolder = 'dist'): ManifestRoot {
    return {
      generated: Date.now(),
      workspace: { name: 'test-app', path: workspacePath, mono: false, manager: 'npm' },
      build: { outputFolder, toolFolder: '.trv/tool' },
      main: { name: 'test-app', folder: '', version: '1.0.0' },
      modules: {
        'test-app': {
          main: true,
          name: 'test-app',
          version: '1.0.0',
          workspace: true,
          production: true,
          sourceFolder: '',
          outputFolder,
          roles: ['std'],
          parents: [],
          files: {
            src: files.map(file => [file, 'ts']),
            $package: [['package.json', 'package-json']]
          }
        }
      }
    };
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

      const manifest = this.#createManifest(tempDirectory, []);
      program = new CompilerProgram(new ManifestIndex(manifest));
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

      const manifest = this.#createManifest(tempDirectory, ['src/bad.ts']);
      const manifestIndex = new ManifestIndex(manifest);
      const delta = await CompilerUtil.computeStartupDelta(manifestIndex);
      assert.strictEqual(delta.filter(event => event.type !== 'delete').length, 0);

      const state = await CompilerState.get(manifestIndex, false, true);
      process.stdout.write = ((chunk: string | Uint8Array): boolean => {
        output += chunk.toString();
        return true;
      }) as typeof process.stdout.write;

      const context: ManifestContext = manifest;
      const result = await new Compiler(context, state, [], { watch: false, noEmit: true }).run();

      assert.strictEqual(result, false);
      assert.strictEqual(process.exitCode, 1);
      assert.ok(output.includes('error TS2322:'), `Expected TS2322 diagnostic in output:\n${output}`);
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
  async verifyCustomOutDirFlowsToManifestAndClearCaches() {
    const tempDirectory = path.toPosix(await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'trv-custom-outdir-'))));
    const originalRole = process.env.TRV_ROLE;
    let state: CompilerState | undefined;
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

      const config = CompilerProgram.readWorkspaceConfig(tempDirectory);
      assert.strictEqual(config.outputFolder, 'build-out');

      const context: ManifestContext = {
        workspace: { name: 'test-app', path: tempDirectory, mono: false, manager: 'npm' },
        build: { outputFolder: config.outputFolder, toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' }
      };

      const manifest = await ManifestUtil.buildManifest(context);
      assert.strictEqual(manifest.build.outputFolder, 'build-out');
      assert.strictEqual(manifest.modules['test-app'].outputFolder, 'build-out');

      state = await CompilerState.get(new ManifestIndex(manifest), false);
      await state.initializeTypescript();
      assert.strictEqual(state.getOutputFolder(), 'build-out');

      await state.rebuildManifests(true);
      const manifestLocation = ManifestUtil.getManifestLocation(context);
      assert.strictEqual(fs.existsSync(manifestLocation), true);
      const diskManifest: ManifestRoot = JSON.parse(await fs.promises.readFile(manifestLocation, 'utf8'));
      assert.strictEqual(diskManifest.build.outputFolder, 'build-out');

      const customOutputDir = path.join(tempDirectory, 'build-out');
      const testOutputDir = path.join(tempDirectory, '.trv', 'test');
      await fs.promises.mkdir(customOutputDir, { recursive: true });
      await fs.promises.mkdir(testOutputDir, { recursive: true });
      await fs.promises.writeFile(path.join(customOutputDir, 'alpha.js'), 'export const alpha = 1;\n', 'utf8');
      await fs.promises.writeFile(path.join(testOutputDir, 'alpha.js'), 'export const alpha = 1;\n', 'utf8');

      delete process.env.TRV_ROLE;
      await CompilerUtil.clearCaches(context, true);

      assert.strictEqual(fs.existsSync(customOutputDir), false);
      assert.strictEqual(fs.existsSync(testOutputDir), false);
      assert.strictEqual(fs.existsSync(manifestLocation), false);
    } finally {
      state?.dispose();
      if (originalRole !== undefined) {
        process.env.TRV_ROLE = originalRole;
      } else {
        delete process.env.TRV_ROLE;
      }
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

      const manifest = this.#createManifest(tempDirectory, ['src/one.ts', 'src/two.ts']);
      state = await CompilerState.get(new ManifestIndex(manifest), false, true);
      const diagnostics = await state.checkAllFiles();

      assert.strictEqual(state.failureCount, 2);
      assert.strictEqual(state.getTotalErrorCount(), 3);

      const formatted = CompilerEmitUtil.formatDiagnosticsForDisplay(diagnostics, state.getFormatDiagnosticsHost(), false);
      assert.ok(formatted.includes('error TS2322:'), `Expected TS2322 in formatted output:\n${formatted}`);
      assert.doesNotMatch(formatted, /^\d{4}-\d{2}-\d{2}T/, `Expected no ISO timestamp prefix:\n${formatted}`);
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
        build: { outputFolder: 'dist', toolFolder: '.trv/tool' },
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
      assert.ok(seenFiles.includes('src/kept.ts'));
      assert.ok(!seenFiles.some(file => file.includes('excluded.ts')), `Unexpected excluded event: ${seenFiles.join(', ')}`);
      assert.ok(!seenFiles.some(file => file.includes('ignored.ts')), `Unexpected ignored event: ${seenFiles.join(', ')}`);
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
      assert.match(sigintResult.stdout, /^\[[^\]]+\] Starting compilation in watch mode\.\.\.$/m);
      assert.match(sigintResult.stdout, /^\[[^\]]+\] Found 0 errors\. Watching for file changes\.$/m);

      const sigtermResult = await this.#waitForWatchExit(tempDirectory, 'SIGTERM');
      assert.strictEqual(sigtermResult.code, 143);
    } finally {
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }
}
