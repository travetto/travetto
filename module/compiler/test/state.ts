import assert from 'node:assert';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { promisify } from 'node:util';

import * as tss from 'typescript/sync';

import { ManifestIndex, type ManifestRoot, ManifestUtil, path } from '@travetto/manifest';
import { Suite, Test } from '@travetto/test';
import { TransformerManager } from '@travetto/transformer';

import { CompilerEmitUtil } from '../src/emit.ts';
import { CompilerProgram } from '../src/program.ts';
import { AsyncQueue } from '../src/queue.ts';
import { CompilerState } from '../src/state.ts';
import { CompilerReset } from '../src/types.ts';
import { CompilerUtil } from '../src/util.ts';
import { CompilerWatcher } from '../src/watch.ts';

@Suite()
class CompilerStateTests {
  #createManifest(): ManifestRoot {
    return {
      generated: Date.now(),
      workspace: { name: 'test-app', path: '/test/app', mono: false, manager: 'npm' },
      build: { compilerUrl: 'http://localhost:20000', toolFolder: '.trv/tool' },
      main: { name: 'test-app', folder: '', version: '1.0.0' },
      modules: {
        'test-app': {
          main: true,
          name: 'test-app',
          version: '1.0.0',
          workspace: true,
          production: true,
          sourceFolder: '',
          outputFolder: 'node_modules/test-app',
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

  #createWatcher(state: CompilerState, signal: AbortSignal): CompilerWatcher {
    return new CompilerWatcher(
      {
        root: state.manifest.workspace.path,
        isCompilerFile: file => state.isCompilerFile(file),
        getBySource: file => state.getBySource(file),
        registerArbitraryFile: file => state.registerArbitraryFile(file),
        checkIfSourceChanged: file => state.checkIfSourceChanged(file)
      },
      signal
    );
  }

  @Test()
  async verifyRemoveSource() {
    const baseManifest = this.#createManifest();
    const state = await CompilerState.get(new ManifestIndex(baseManifest));
    try {
      const alphaSource = path.resolve('/test/app/src/alpha.ts');

      assert(state.getBySource(alphaSource));
      assert.strictEqual(state.hasErrors(), false);
      assert.strictEqual(state.hasErrors(alphaSource), false);
      assert.strictEqual(state.failureCount, 0);

      const removed = await state.removeSource(alphaSource);
      assert(removed === true);
      assert(!state.getBySource(alphaSource));
      assert.strictEqual(state.hasErrors(), false);
      assert.strictEqual(state.hasErrors(alphaSource), false);
      assert.strictEqual(state.failureCount, 0);

      const secondRemoval = await state.removeSource(alphaSource);
      assert(secondRemoval === false);

      const nonExistentRemoved = await state.removeSource(path.resolve('/test/app/src/beta.ts'));
      assert(nonExistentRemoved === false);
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
  async verifyAsyncQueueHas() {
    const queue = new AsyncQueue<{ file: string }>();
    assert.strictEqual(
      queue.has(item => item.file === 'test.ts'),
      false
    );
    queue.add({ file: 'test.ts' });
    assert.strictEqual(
      queue.has(item => item.file === 'test.ts'),
      true
    );
    assert.strictEqual(
      queue.has(item => item.file === 'other.ts'),
      false
    );
    const next = await queue.next();
    assert.strictEqual(next.value?.file, 'test.ts');
    assert.strictEqual(
      queue.has(item => item.file === 'test.ts'),
      false
    );
    queue.close();
  }

  @Test()
  async verifyAtomicSaveCollapsing() {
    const tempDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'atomic-save-test-'));
    let state: CompilerState | undefined;
    try {
      const srcDir = path.join(tempDirectory, 'src');
      await fs.promises.mkdir(srcDir, { recursive: true });
      const alphaFile = path.join(srcDir, 'alpha.ts');
      await fs.promises.writeFile(alphaFile, 'export const a = 1;', 'utf8');

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'test-app', path: path.toPosix(tempDirectory), mono: false, manager: 'npm' },
        build: { compilerUrl: 'http://localhost:20000', toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' },
        modules: {
          'test-app': {
            main: true,
            name: 'test-app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: '',
            outputFolder: 'node_modules/test-app',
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
      const controller = new AbortController();
      const watcher = this.#createWatcher(state, controller.signal);

      const batch = watcher.prepareBatch([
        { action: 'delete', file: path.toPosix(alphaFile) },
        { action: 'create', file: path.toPosix(alphaFile) }
      ]);

      assert.strictEqual(batch.length, 1);
      assert.strictEqual(batch[0].action, 'update');
      assert.strictEqual(batch[0].entry.sourceFile, path.toPosix(alphaFile));
    } finally {
      state?.dispose();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyInvalidModuleFilesIgnored() {
    const tempDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'invalid-module-file-test-'));
    let state: CompilerState | undefined;
    try {
      const unknownFile = path.join(tempDirectory, 'scripts', 'helper.ts');
      const fixtureFile = path.join(tempDirectory, 'test', 'fixtures', 'sample.ts');
      await fs.promises.mkdir(path.dirname(unknownFile), { recursive: true });
      await fs.promises.mkdir(path.dirname(fixtureFile), { recursive: true });
      await fs.promises.writeFile(unknownFile, 'export const x = 1;', 'utf8');
      await fs.promises.writeFile(fixtureFile, 'export const y = 2;', 'utf8');

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'test-app', path: path.toPosix(tempDirectory), mono: false, manager: 'npm' },
        build: { compilerUrl: 'http://localhost:20000', toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' },
        modules: {
          'test-app': {
            main: true,
            name: 'test-app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: '',
            outputFolder: 'node_modules/test-app',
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
      const controller = new AbortController();
      const watcher = this.#createWatcher(state, controller.signal);

      const batch = watcher.prepareBatch([
        { action: 'create', file: path.toPosix(unknownFile) },
        { action: 'create', file: path.toPosix(fixtureFile) }
      ]);

      assert.deepStrictEqual(batch, []);
    } finally {
      state?.dispose();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyWatchManifestSync() {
    const tempDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'manifest-sync-test-'));
    let state: CompilerState | undefined;
    try {
      const srcDir = path.join(tempDirectory, 'src');
      const outputDir = path.join(tempDirectory, 'dist');
      await fs.promises.mkdir(srcDir, { recursive: true });
      await fs.promises.mkdir(outputDir, { recursive: true });
      await fs.promises.writeFile(path.join(tempDirectory, 'package.json'), JSON.stringify({ name: 'test-app', version: '1.0.0' }), 'utf8');
      const betaFile = path.join(srcDir, 'beta.ts');
      await fs.promises.writeFile(betaFile, 'export const b = 2;', 'utf8');

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'test-app', path: path.toPosix(tempDirectory), mono: false, manager: 'npm' },
        build: { compilerUrl: 'http://localhost:20000', toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' },
        modules: {
          'test-app': {
            main: true,
            name: 'test-app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: '',
            outputFolder: 'node_modules/test-app',
            roles: ['std'],
            parents: [],
            files: {
              src: [['src/alpha.ts', 'ts']],
              $package: [['package.json', 'package-json']]
            }
          }
        }
      };

      const manifestFile = ManifestUtil.getManifestLocation(manifest, manifest.main.name);
      await fs.promises.mkdir(path.dirname(manifestFile), { recursive: true });
      await fs.promises.writeFile(manifestFile, JSON.stringify(manifest), 'utf8');
      state = await CompilerState.get(new ManifestIndex(manifest));
      const controller = new AbortController();
      const watcher = this.#createWatcher(state, controller.signal);

      const batch = watcher.prepareBatch([{ action: 'create', file: path.toPosix(betaFile) }]);
      state.updateManifestInMemory(batch);
      assert.strictEqual(batch.length, 1);
      assert.ok(state.manifestIndex.getEntry(path.toPosix(betaFile)));

      await state.writeBatchManifests(batch);
      const savedManifest: ManifestRoot = JSON.parse(await fs.promises.readFile(manifestFile, 'utf8'));
      assert.ok(savedManifest.modules['test-app'].files.src?.some(([file]) => file === 'src/beta.ts'));
      assert.strictEqual(savedManifest.modules['test-app'].files.src?.find(([file]) => file === 'src/beta.ts')?.length, 2);
    } finally {
      state?.dispose();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyUntrackedUpdateRegistersExistingFile() {
    const tempDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'untracked-update-test-'));
    let state: CompilerState | undefined;
    try {
      const srcDir = path.join(tempDirectory, 'src');
      const outputDir = path.join(tempDirectory, 'dist');
      await fs.promises.mkdir(srcDir, { recursive: true });
      await fs.promises.mkdir(outputDir, { recursive: true });
      await fs.promises.writeFile(path.join(tempDirectory, 'package.json'), JSON.stringify({ name: 'test-app', version: '1.0.0' }), 'utf8');
      const betaFile = path.join(srcDir, 'beta.ts');
      const missingFile = path.join(srcDir, 'missing.ts');
      await fs.promises.writeFile(betaFile, 'export const b = 2;', 'utf8');

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'test-app', path: path.toPosix(tempDirectory), mono: false, manager: 'npm' },
        build: { compilerUrl: 'http://localhost:20000', toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' },
        modules: {
          'test-app': {
            main: true,
            name: 'test-app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: '',
            outputFolder: 'node_modules/test-app',
            roles: ['std'],
            parents: [],
            files: {
              src: [['src/alpha.ts', 'ts']],
              $package: [['package.json', 'package-json']]
            }
          }
        }
      };

      const manifestFile = ManifestUtil.getManifestLocation(manifest, manifest.main.name);
      await fs.promises.mkdir(path.dirname(manifestFile), { recursive: true });
      await fs.promises.writeFile(manifestFile, JSON.stringify(manifest), 'utf8');
      state = await CompilerState.get(new ManifestIndex(manifest));
      const controller = new AbortController();
      const watcher = this.#createWatcher(state, controller.signal);

      const batch = watcher.prepareBatch([
        { action: 'update', file: path.toPosix(betaFile) },
        { action: 'update', file: path.toPosix(missingFile) }
      ]);

      assert.strictEqual(batch.length, 1);
      assert.strictEqual(batch[0].action, 'create');
      assert.strictEqual(batch[0].entry.sourceFile, path.toPosix(betaFile));
      assert.strictEqual(state.getBySource(path.toPosix(missingFile)), undefined);
    } finally {
      state?.dispose();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  verifyEmittedPathsAndOutputs() {
    assert.deepStrictEqual(CompilerUtil.getEmittedOutputs('/app/dist/index.js'), [
      '/app/dist/index.js',
      '/app/dist/index.js.map',
      '/app/dist/index.d.ts',
      '/app/dist/index.d.ts.map'
    ]);

    const jsResolution = CompilerUtil.resolveEmittedFilePath('/app/dist/src/main.js', 'main.js');
    assert.strictEqual(jsResolution.outputLocation, '/app/dist/src/main.js');

    const dtsResolution = CompilerUtil.resolveEmittedFilePath('/app/dist/src/main.js', 'main.d.ts');
    assert.strictEqual(dtsResolution.outputLocation, '/app/dist/src/main.d.ts');
  }

  @Test()
  verifyConfigurationFileChangesTriggerSoftReset() {
    const controller = new AbortController();
    const watcher = new CompilerWatcher({ root: '/test/app' }, controller.signal);

    assert.throws(
      () => watcher.prepareBatch([{ action: 'update', file: path.resolve('/test/app/package.json') }]),
      (error: unknown) => error instanceof CompilerReset && error.soft === true
    );

    assert.throws(
      () => watcher.prepareBatch([{ action: 'create', file: path.resolve('/test/app/module/sub/package.json') }]),
      (error: unknown) => error instanceof CompilerReset && error.soft === true
    );

    assert.throws(
      () => watcher.prepareBatch([{ action: 'update', file: path.resolve('/test/app/tsconfig.json') }]),
      (error: unknown) => error instanceof CompilerReset && error.soft === true
    );

    assert.throws(
      () => watcher.prepareBatch([{ action: 'update', file: path.resolve('/test/app/yarn.lock') }]),
      (error: unknown) => error instanceof CompilerReset && error.soft === true
    );

    assert.throws(
      () => watcher.prepareBatch([{ action: 'update', file: path.resolve('/test/app/pnpm-lock.yaml') }]),
      (error: unknown) => error instanceof CompilerReset && error.soft === true
    );

    assert.throws(
      () => watcher.prepareBatch([{ action: 'update', file: path.resolve('/test/app/pnpm-workspace.yaml') }]),
      (error: unknown) => error instanceof CompilerReset && error.soft === true
    );

    assert.throws(
      () => watcher.prepareBatch([{ action: 'update', file: path.resolve('/test/app/package-lock.json') }]),
      (error: unknown) => error instanceof CompilerReset && error.soft === true
    );

    // Should NOT reset for changes in separate work folders (.<name>/)
    const ignoredEvents = watcher.prepareBatch([
      { action: 'update', file: path.resolve('/test/app/.worktrees/branch-a/package.json') },
      { action: 'update', file: path.resolve('/test/app/.worktree/package.json') },
      { action: 'update', file: path.resolve('/test/app/.gemini/scratch/tsconfig.json') },
      { action: 'update', file: path.resolve('/test/app/module/sub/.cache/package.json') }
    ]);
    assert.deepStrictEqual(ignoredEvents, []);

    const compilerWatcher = new CompilerWatcher(
      { root: '/test/app', isCompilerFile: file => file.endsWith('/module/compiler/src/watch.ts') },
      controller.signal
    );
    assert.throws(
      () => compilerWatcher.prepareBatch([{ action: 'update', file: path.resolve('/test/app/module/compiler/src/watch.ts') }]),
      (error: unknown) => error instanceof CompilerReset && error.soft === true
    );
  }

  @Test()
  async verifyInPlaceDistAndTestEmit() {
    const tempDirectory = path.toPosix(await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'inplace-emit-test-'))));
    let state: CompilerState | undefined;
    try {
      await fs.promises.mkdir(path.join(tempDirectory, 'src'), { recursive: true });
      await fs.promises.mkdir(path.join(tempDirectory, 'test'), { recursive: true });
      await fs.promises.mkdir(path.join(tempDirectory, 'bin'), { recursive: true });

      const sourceFile = path.toPosix(path.join(tempDirectory, 'src/alpha.ts'));
      const testFile = path.toPosix(path.join(tempDirectory, 'test/alpha.ts'));
      const binFile = path.toPosix(path.join(tempDirectory, 'bin/cli.js'));

      await fs.promises.writeFile(
        path.join(tempDirectory, 'tsconfig.json'),
        JSON.stringify({ compilerOptions: { target: 'ES2022', declaration: true, allowImportingTsExtensions: true } }),
        'utf8'
      );
      await fs.promises.writeFile(sourceFile, 'export const alpha: number = 1;\n', 'utf8');
      await fs.promises.writeFile(testFile, "import { alpha } from '../src/alpha.ts';\nexport const testValue = alpha;\n", 'utf8');
      await fs.promises.writeFile(binFile, "console.log('cli');\n", 'utf8');

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'test-app', path: tempDirectory, mono: false, manager: 'npm' },
        build: { compilerUrl: 'http://localhost:20000', toolFolder: '.trv/tool' },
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

      const distJs = await fs.promises.readFile(path.join(tempDirectory, 'dist/src/alpha.js'), 'utf8');
      const distDts = await fs.promises.readFile(path.join(tempDirectory, 'dist/src/alpha.d.ts'), 'utf8');
      const testJs = await fs.promises.readFile(path.join(tempDirectory, '.trv/test/test/alpha.js'), 'utf8');

      assert.ok(distJs.includes('export const alpha = 1;'));
      assert.ok(distDts.includes('export declare const alpha: number;'));
      assert.ok(testJs.includes('../../../dist/src/alpha.js'));
      assert.strictEqual(await fs.promises.readFile(binFile, 'utf8'), "console.log('cli');\n");
    } finally {
      state?.dispose();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyGitHeadChangeTriggersSoftReset() {
    const executeFile = promisify(execFile);
    const tempDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'git-watch-test-'));
    try {
      await executeFile('git', ['init', '-b', 'main'], { cwd: tempDirectory });
      await executeFile('git', ['config', 'user.name', 'Test'], { cwd: tempDirectory });
      await executeFile('git', ['config', 'user.email', 'test@test.com'], { cwd: tempDirectory });
      await fs.promises.writeFile(path.join(tempDirectory, 'package.json'), JSON.stringify({ name: 'git-test' }), 'utf8');
      await fs.promises.mkdir(path.join(tempDirectory, '.trv/manifests'), { recursive: true });
      await fs.promises.writeFile(path.join(tempDirectory, 'README.md'), '# Initial', 'utf8');
      await executeFile('git', ['add', '.'], { cwd: tempDirectory });
      await executeFile('git', ['commit', '-m', 'Initial commit'], { cwd: tempDirectory });

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'git-test', path: tempDirectory, mono: false, manager: 'npm' },
        build: { compilerUrl: 'http://localhost:20000', toolFolder: '.trv/tool' },
        main: { name: 'git-test', folder: '', version: '1.0.0' },
        modules: {
          'git-test': {
            main: true,
            name: 'git-test',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: '',
            outputFolder: 'node_modules/git-test',
            roles: ['std'],
            parents: [],
            files: {}
          }
        }
      };

      const controller = new AbortController();
      const watcher = new CompilerWatcher({ root: tempDirectory }, controller.signal);

      const iteratorPromise = (async () => {
        try {
          for await (const _ of watcher) {
            // Wait for events
          }
        } catch (error) {
          return error;
        }
      })();

      // Wait a moment for watcher to initialize
      await new Promise(resolve => setTimeout(resolve, 200));

      // Make a new commit to change HEAD
      await fs.promises.writeFile(path.join(tempDirectory, 'README.md'), '# Updated', 'utf8');
      await executeFile('git', ['commit', '-am', 'Second commit'], { cwd: tempDirectory });

      const result = await Promise.race([
        iteratorPromise,
        new Promise((_, reject) => setTimeout(() => reject(new Error('Timed out waiting for git reset')), 5000))
      ]);

      controller.abort();

      assert.ok(result instanceof CompilerReset);
      assert.strictEqual(result.soft, true);
      assert.ok(result.message.includes('Git branch or commit change detected'));
    } finally {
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

      const leafFile = path.toPosix(path.join(applicationSourceDirectory, 'leaf.ts'));
      const barrelFile = path.toPosix(path.join(applicationSourceDirectory, 'barrel.ts'));
      const consumerFile = path.toPosix(path.join(applicationSourceDirectory, 'consumer.ts'));
      const externalHelperFile = path.toPosix(path.join(librarySourceDirectory, 'helper.ts'));
      const externalInternalFile = path.toPosix(path.join(librarySourceDirectory, 'internal.ts'));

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

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'test-app', path: path.toPosix(tempDirectory), mono: false, manager: 'npm' },
        build: { compilerUrl: 'http://localhost:20000', toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' },
        modules: {
          'test-app': {
            main: true,
            name: 'test-app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: '',
            outputFolder: 'node_modules/test-app',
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
            outputFolder: 'node_modules/ext-lib',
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
      const compiled: { sourceFile: string; diagnostics: number }[] = [];
      for await (const result of watchState.compileAffectedFiles([leafFile])) {
        compiled.push({ sourceFile: result.sourceFile, diagnostics: result.diagnostics.length });
      }
      assert.deepStrictEqual(
        compiled.map(item => item.sourceFile),
        [leafFile, barrelFile, consumerFile]
      );
      assert.ok(compiled.find(item => item.sourceFile === consumerFile)!.diagnostics > 0);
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
      const alphaFile = path.toPosix(path.join(srcDir, 'alpha.ts'));
      await fs.promises.writeFile(alphaFile, 'export const a = 1;', 'utf8');
      await fs.promises.writeFile(
        path.join(tempDirectory, 'tsconfig.json'),
        JSON.stringify({ compilerOptions: { target: 'ES2022' } }),
        'utf8'
      );

      // Block output directory creation with a regular file so program.emit throws
      const blockingOutput = path.join(tempDirectory, 'dist');
      await fs.promises.mkdir(path.dirname(blockingOutput), { recursive: true });
      await fs.promises.writeFile(blockingOutput, 'blocker', 'utf8');

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'test-app', path: path.toPosix(tempDirectory), mono: false, manager: 'npm' },
        build: { compilerUrl: 'http://localhost:20000', toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' },
        modules: {
          'test-app': {
            main: true,
            name: 'test-app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: '',
            outputFolder: 'node_modules/test-app',
            roles: ['std'],
            parents: [],
            files: {
              src: [['src/alpha.ts', 'ts']]
            }
          }
        }
      };

      state = await CompilerState.get(new ManifestIndex(manifest), true);
      const failedResults: { sourceFile: string; diagnostics: number }[] = [];
      for await (const result of state.compileAffectedFiles([alphaFile])) {
        failedResults.push({ sourceFile: result.sourceFile, diagnostics: result.diagnostics.length });
      }
      assert.strictEqual(failedResults.length, 1);
      assert.strictEqual(failedResults[0].diagnostics, 1);
      assert.strictEqual(state.hasErrors(alphaFile), true);

      // Remove blocker and verify next compile recovers cleanly
      await fs.promises.rm(blockingOutput, { force: true });
      const recoveredResults: { sourceFile: string; diagnostics: number }[] = [];
      for await (const result of state.compileAffectedFiles([alphaFile])) {
        recoveredResults.push({ sourceFile: result.sourceFile, diagnostics: result.diagnostics.length });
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
  async verifyCoalescedCreateDeleteOnTrackedFile() {
    const baseManifest = this.#createManifest();
    const state = await CompilerState.get(new ManifestIndex(baseManifest));
    try {
      const alphaSource = path.resolve('/test/app/src/alpha.ts');
      const untrackedSource = path.resolve('/test/app/src/untracked.ts');

      const controller = new AbortController();
      const watcher = this.#createWatcher(state, controller.signal);

      const batch = watcher.prepareBatch([
        { action: 'create', file: alphaSource },
        { action: 'delete', file: alphaSource },
        { action: 'create', file: untrackedSource },
        { action: 'delete', file: untrackedSource }
      ]);

      assert.strictEqual(batch.length, 1);
      assert.strictEqual(batch[0].action, 'delete');
      assert.strictEqual(batch[0].entry.sourceFile, alphaSource);
    } finally {
      state.dispose();
    }
  }

  @Test()
  async verifyMissingBatchManifestFallback() {
    const tempDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'manifest-fallback-test-'));
    let state: CompilerState | undefined;
    try {
      const srcDir = path.join(tempDirectory, 'src');
      await fs.promises.mkdir(srcDir, { recursive: true });
      await fs.promises.writeFile(path.join(tempDirectory, 'package.json'), JSON.stringify({ name: 'test-app', version: '1.0.0' }), 'utf8');
      const betaFile = path.join(srcDir, 'beta.ts');
      await fs.promises.writeFile(betaFile, 'export const b = 2;', 'utf8');

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'test-app', path: path.toPosix(tempDirectory), mono: false, manager: 'npm' },
        build: { compilerUrl: 'http://localhost:20000', toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' },
        modules: {
          'test-app': {
            main: true,
            name: 'test-app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: '',
            outputFolder: 'node_modules/test-app',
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
      const controller = new AbortController();
      const watcher = this.#createWatcher(state, controller.signal);
      const batch = watcher.prepareBatch([{ action: 'create', file: path.toPosix(betaFile) }]);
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
    const tempDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'has-manifest-test-'));
    let state: CompilerState | undefined;
    try {
      const srcDir = path.join(tempDirectory, 'src');
      await fs.promises.mkdir(srcDir, { recursive: true });
      await fs.promises.writeFile(path.join(tempDirectory, 'package.json'), JSON.stringify({ name: 'test-app', version: '1.0.0' }), 'utf8');
      await fs.promises.writeFile(path.join(srcDir, 'beta.ts'), 'export const b = 2;', 'utf8');

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'test-app', path: path.toPosix(tempDirectory), mono: false, manager: 'npm' },
        build: { compilerUrl: 'http://localhost:20000', toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' },
        modules: {
          'test-app': {
            main: true,
            name: 'test-app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: '',
            outputFolder: 'node_modules/test-app',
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
    const tempDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'barrel-order-test-'));
    let state: CompilerState | undefined;
    try {
      const sourceDirectory = path.join(tempDirectory, 'src');
      await fs.promises.mkdir(sourceDirectory, { recursive: true });

      const leafFile = path.toPosix(path.join(sourceDirectory, 'leaf.ts'));
      const barrelFile = path.toPosix(path.join(sourceDirectory, 'barrel.ts'));
      const consumerFile = path.toPosix(path.join(sourceDirectory, 'consumer.ts'));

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

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'test-app', path: path.toPosix(tempDirectory), mono: false, manager: 'npm' },
        build: { compilerUrl: 'http://localhost:20000', toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' },
        modules: {
          'test-app': {
            main: true,
            name: 'test-app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: '',
            outputFolder: 'node_modules/test-app',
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
      const compiled: { sourceFile: string; diagnostics: number }[] = [];
      for await (const result of state.compileAffectedFiles([barrelFile, leafFile])) {
        compiled.push({ sourceFile: result.sourceFile, diagnostics: result.diagnostics.length });
      }

      assert.deepStrictEqual(
        compiled.map(item => item.sourceFile),
        [barrelFile, leafFile, consumerFile]
      );
      assert.ok(compiled.find(item => item.sourceFile === consumerFile)!.diagnostics > 0);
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
    const tempDirectory = path.toPosix(await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'identity-test-'))));
    let state: CompilerState | undefined;
    try {
      const sourceDirectory = path.join(tempDirectory, 'src');
      await fs.promises.mkdir(sourceDirectory, { recursive: true });

      const plainFile = path.toPosix(path.join(sourceDirectory, 'plain.ts'));
      const helperFile = path.toPosix(path.join(sourceDirectory, 'helper.ts'));
      const consumerFile = path.toPosix(path.join(sourceDirectory, 'consumer.ts'));

      await fs.promises.writeFile(
        path.join(tempDirectory, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            target: 'ES2022',
            module: 'NodeNext',
            moduleResolution: 'NodeNext',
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
        build: { compilerUrl: 'http://localhost:20000', toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' },
        modules: {
          'test-app': {
            main: true,
            name: 'test-app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: '',
            outputFolder: 'node_modules/test-app',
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
      assert.notStrictEqual(transformerManager.transform(consumerSourceFile), consumerSourceFile);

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
      const alphaFile = path.toPosix(path.join(sourceDirectory, 'alpha.ts'));

      await fs.promises.writeFile(
        path.join(tempDirectory, 'tsconfig.json'),
        JSON.stringify({ compilerOptions: { target: 'ES2022', declaration: true, allowImportingTsExtensions: true } }),
        'utf8'
      );
      await fs.promises.writeFile(alphaFile, 'export const count: number = 1;\n', 'utf8');

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'test-app', path: tempDirectory, mono: false, manager: 'npm' },
        build: { compilerUrl: 'http://localhost:20000', toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' },
        modules: {
          'test-app': {
            main: true,
            name: 'test-app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: '',
            outputFolder: 'node_modules/test-app',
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

      // Modify on disk without calling resetSource or checkIfSourceChanged
      await fs.promises.writeFile(alphaFile, "export const count: number = 'bad';\n", 'utf8');
      const refreshedResults: { diagnostics: number }[] = [];
      for await (const result of state.compileAffectedFiles([alphaFile])) {
        refreshedResults.push({ diagnostics: result.diagnostics.length });
      }
      assert.strictEqual(refreshedResults.length, 1);
      assert.ok(refreshedResults[0].diagnostics > 0);

      const emittedOutput = await fs.promises.readFile(path.join(tempDirectory, 'dist/src/alpha.js'), 'utf8');
      assert.ok(emittedOutput.includes('bad'));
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
      const alphaFile = path.toPosix(path.join(sourceDirectory, 'alpha.ts'));

      await fs.promises.writeFile(
        path.join(tempDirectory, 'tsconfig.json'),
        JSON.stringify({ compilerOptions: { target: 'ES2022', declaration: true, allowImportingTsExtensions: true } }),
        'utf8'
      );
      await fs.promises.writeFile(alphaFile, 'export const count: number = 1;\n', 'utf8');

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'test-app', path: tempDirectory, mono: false, manager: 'npm' },
        build: { compilerUrl: 'http://localhost:20000', toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' },
        modules: {
          'test-app': {
            main: true,
            name: 'test-app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: '',
            outputFolder: 'node_modules/test-app',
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
      assert.ok(recoveredProgram.getSourceFile(alphaFile)?.text.includes('count: number = 1'));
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
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'no-emit-override-test-')))
    );
    let compilerProgram: CompilerProgram | undefined;
    try {
      await fs.promises.mkdir(path.join(tempDirectory, 'src'), { recursive: true });
      await fs.promises.writeFile(path.join(tempDirectory, 'tsconfig.json'), JSON.stringify({ extends: tsconfigTrvPath }), 'utf8');
      await fs.promises.writeFile(path.join(tempDirectory, 'src', 'alpha.ts'), 'export const alpha = 1;', 'utf8');

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'test-app', path: tempDirectory, mono: false, manager: 'npm' },
        build: { compilerUrl: 'http://localhost:20000', toolFolder: '.trv/tool' },
        main: { name: 'test-app', folder: '', version: '1.0.0' },
        modules: {
          'test-app': {
            main: true,
            name: 'test-app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: '',
            outputFolder: 'node_modules/test-app',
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
      assert.strictEqual(options.outDir, path.resolve(tempDirectory, '.trv/emit'));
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
      const outputTestDirectory = path.join(tempDirectory, '.trv/test/test');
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

      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'test-app', path: tempDirectory, mono: false, manager: 'npm' },
        build: { compilerUrl: 'http://localhost:20000', toolFolder: '.trv/tool' },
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
        delta.filter(event => event.type === 'create').map(event => event.sourceFile),
        [missingOutputSource]
      );
      assert.deepStrictEqual(
        delta.filter(event => event.type === 'update').map(event => event.sourceFile),
        [staleSource]
      );
      assert.deepStrictEqual(
        delta
          .filter(event => event.type === 'delete')
          .map(event => event.outputFile)
          .sort(),
        [orphanedTestOutput, orphanedOutput].sort()
      );
    } finally {
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }
}
