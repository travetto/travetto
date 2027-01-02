import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';

import { type ManifestContext, ManifestModuleUtil, ManifestUtil, PackageUtil, path } from '@travetto/manifest';
import { Suite, Test } from '@travetto/test';
import { BaseWatcher, OutputWatcher, WorkspaceWatcher } from '@travetto/watch';

async function nextBatch<T>(iterator: AsyncIterator<T[]>, timeoutMs = 5000): Promise<T[]> {
  return Promise.race([
    iterator.next().then(result => result.value ?? []),
    new Promise<T[]>((_, reject) => setTimeout(() => reject(new Error('Timed out waiting for watch event')), timeoutMs))
  ]);
}

@Suite()
class WatchTests {
  @Test()
  async verifyZeroRuntimeDependency() {
    const packagePath = PackageUtil.resolvePackagePath('@travetto/watch', import.meta.dirname);
    const packageJson = JSON.parse(await fs.promises.readFile(path.resolve(packagePath, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
    };

    assert.strictEqual(packageJson.dependencies?.['@travetto/runtime'], undefined);
    assert.strictEqual(packageJson.peerDependencies?.['@travetto/runtime'], undefined);
    assert.ok(packageJson.dependencies?.['@travetto/manifest']);
    assert.ok(packageJson.dependencies?.['@parcel/watcher']);
  }

  @Test()
  async verifyWorkspaceWatcherUpdatesManifestAndIgnoresBuildDirs() {
    const temporaryDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'workspace-watcher-test-')))
    );
    const watcher = new WorkspaceWatcher({
      context: {
        workspace: { name: 'watch-app', path: temporaryDirectory, mono: false, manager: 'npm' },
        build: { toolFolder: '.trv/tool' },
        main: { name: 'watch-app', folder: '', version: '1.0.0' }
      }
    });

    try {
      await fs.promises.mkdir(path.join(temporaryDirectory, 'resources'), { recursive: true });
      await fs.promises.mkdir(path.join(temporaryDirectory, 'dist'), { recursive: true });
      await fs.promises.writeFile(
        path.join(temporaryDirectory, 'package.json'),
        JSON.stringify({ name: 'watch-app', version: '1.0.0', type: 'module' }),
        'utf8'
      );

      await watcher.start();
      const iterator = watcher[Symbol.asyncIterator]();

      // Write to ignored dist/ first, then create a valid resource file
      await fs.promises.writeFile(path.join(temporaryDirectory, 'dist', 'ignored.js'), 'export {};\n', 'utf8');
      await fs.promises.writeFile(path.join(temporaryDirectory, 'resources', 'config.yml'), 'enabled: true\n', 'utf8');

      const createdBatch = await nextBatch(iterator);
      assert.strictEqual(
        createdBatch.some(event => event.file.includes('ignored.js')),
        false
      );
      const resourceCreate = createdBatch.find(event => event.file === 'resources/config.yml');
      assert(resourceCreate);
      assert.strictEqual(resourceCreate.action, 'create');
      assert.strictEqual(resourceCreate.folder, 'resources');

      const afterCreate = ManifestUtil.readManifestSync(path.join(temporaryDirectory, '.trv', 'manifest.json'));
      assert.strictEqual(
        afterCreate.modules['watch-app'].files.resources?.some(([file]) => file === 'resources/config.yml'),
        true
      );

      await fs.promises.rm(path.join(temporaryDirectory, 'resources', 'config.yml'));
      const deletedBatch = await nextBatch(iterator);
      const resourceDelete = deletedBatch.find(event => event.file === 'resources/config.yml');
      assert(resourceDelete);
      assert.strictEqual(resourceDelete.action, 'delete');

      const afterDelete = ManifestUtil.readManifestSync(path.join(temporaryDirectory, '.trv', 'manifest.json'));
      assert.strictEqual(
        afterDelete.modules['watch-app'].files.resources?.some(([file]) => file === 'resources/config.yml'),
        false
      );
    } finally {
      await watcher.close();
      ManifestModuleUtil.clearScanCache();
      PackageUtil.clearCache();
      await fs.promises.rm(temporaryDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyDebouncedOutputWatcher() {
    const temporaryDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'output-watcher-test-')))
    );
    const context: ManifestContext = {
      workspace: { name: 'output-app', path: temporaryDirectory, mono: false, manager: 'npm' },
      build: { toolFolder: '.trv/tool' },
      main: { name: 'output-app', folder: '', version: '1.0.0' }
    };
    const watcher = new OutputWatcher({ context, debounceMs: 100 });

    try {
      await fs.promises.mkdir(path.join(temporaryDirectory, 'dist', 'src'), { recursive: true });
      await fs.promises.mkdir(path.join(temporaryDirectory, 'dist', 'test'), { recursive: true });
      await fs.promises.writeFile(
        path.join(temporaryDirectory, 'package.json'),
        JSON.stringify({ name: 'output-app', version: '1.0.0', type: 'module' }),
        'utf8'
      );

      await watcher.start();
      const iterator = watcher[Symbol.asyncIterator]();

      const distFile = path.join(temporaryDirectory, 'dist', 'src', 'index.js');
      const testFile = path.join(temporaryDirectory, 'dist', 'test', 'sample.js');

      await fs.promises.writeFile(distFile, 'export const v = 1;\n', 'utf8');
      await fs.promises.writeFile(distFile, 'export const v = 2;\n', 'utf8');
      await fs.promises.writeFile(testFile, 'export const t = 1;\n', 'utf8');

      const batch = await nextBatch(iterator);
      assert.strictEqual(fs.existsSync(path.join(temporaryDirectory, '.trv', 'build-status.json')), false);

      const distEvent = batch.find(event => event.outputFilePath === distFile);
      assert(distEvent);
      assert.strictEqual(distEvent.moduleFile, 'src/index.js');
      assert.strictEqual(distEvent.import, 'output-app/src/index.js');

      const testEvent = batch.find(event => event.outputFilePath === testFile);
      assert(testEvent);
      assert.strictEqual(testEvent.moduleFile, 'test/sample.js');
      assert.strictEqual(testEvent.import, 'output-app/test/sample.js');
    } finally {
      await watcher.close();
      ManifestModuleUtil.clearScanCache();
      PackageUtil.clearCache();
      await fs.promises.rm(temporaryDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyWatchHelpersAndFilter() {
    const context: ManifestContext = {
      workspace: { name: 'helper-app', path: process.cwd(), mono: false, manager: 'npm' },
      build: { toolFolder: '.trv/tool' },
      main: { name: 'helper-app', folder: '', version: '1.0.0' }
    };

    const singleEvents: number[] = [];
    const singleWatcher = new BaseWatcher<number>({ context, filter: value => value % 2 === 0 });
    const singleRun = singleWatcher.watch(value => {
      singleEvents.push(value);
    });
    singleWatcher.enqueue([1, 3]);
    singleWatcher.enqueue([2, 3, 4]);
    await singleWatcher.close();
    await singleRun;
    assert.deepStrictEqual(singleEvents, [2, 4]);

    const batches: number[][] = [];
    const batchWatcher = new BaseWatcher<number>({ context, filter: value => value > 1 });
    const batchRun = batchWatcher.watchBatch(batch => {
      batches.push(batch);
    });
    batchWatcher.enqueue([0, 1]);
    batchWatcher.enqueue([1, 2, 3]);
    batchWatcher.enqueue([4]);
    await batchWatcher.close();
    await batchRun;
    assert.deepStrictEqual(batches, [[2, 3], [4]]);
  }

  @Test()
  async verifyAbortSignalCleanup() {
    const context: ManifestContext = {
      workspace: { name: 'abort-app', path: process.cwd(), mono: false, manager: 'npm' },
      build: { toolFolder: '.trv/tool' },
      main: { name: 'abort-app', folder: '', version: '1.0.0' }
    };

    const controller = new AbortController();
    let listenerCount = 0;
    const originalAdd = controller.signal.addEventListener.bind(controller.signal);
    const originalRemove = controller.signal.removeEventListener.bind(controller.signal);
    controller.signal.addEventListener = ((...args: Parameters<AbortSignal['addEventListener']>) => {
      listenerCount += 1;
      return originalAdd(...args);
    }) as AbortSignal['addEventListener'];
    controller.signal.removeEventListener = ((...args: Parameters<AbortSignal['removeEventListener']>) => {
      listenerCount -= 1;
      return originalRemove(...args);
    }) as AbortSignal['removeEventListener'];

    const watcher = new BaseWatcher<number>({ context, signal: controller.signal });
    assert.strictEqual(listenerCount, 2);
    await watcher.close();
    assert.strictEqual(listenerCount, 0);

    const abortedController = new AbortController();
    abortedController.abort();
    const abortedWatcher = new BaseWatcher<number>({ context, signal: abortedController.signal });
    assert.strictEqual(abortedWatcher.isClosed(), true);
  }
}
