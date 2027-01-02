import { AsyncQueue, RuntimeIndex, ShutdownManager, TimeUtil, Registry } from '@travetto/runtime';
import { WorkPool } from '@travetto/worker';

import { TestConsumerRegistryIndex } from '../consumer/registry-index.ts';
import { CumulativeSummaryConsumer } from '../consumer/types/cumulative.ts';
import { TestDurationCache } from '../execute/duration.ts';
import { RunUtil } from '../execute/run.ts';
import type { TestDiffInput, TestRun } from '../model/test.ts';
import { buildStandardTestManager } from '../worker/standard.ts';
import { isTestRunEvent, type TestReadyEvent } from '../worker/types.ts';
import { TestImpactGraph } from './impact.ts';

/**
 * Test Watcher.
 *
 * Runs all tests on startup, and then listens for changes to run tests again
 */
export class TestWatcher {
  /**
   * Start watching all test files
   */
  static async watch(format: string, runAllOnStart = true): Promise<void> {
    console.debug('Listening for changes');

    await Registry.init();

    const events: (TestRun | TestDiffInput)[] = [];

    const durations = await TestDurationCache.load();

    if (runAllOnStart) {
      events.push(...durations.orderRuns(await RunUtil.resolveGlobInput({ globs: [] })));
    }

    const queue = new AsyncQueue(events, ShutdownManager.signal);
    const consumer = new CumulativeSummaryConsumer(await TestConsumerRegistryIndex.getInstance({ consumer: format }));
    consumer.addConsumer(durations);
    const impact = new TestImpactGraph(importName => ({
      duration: durations.get(importName),
      failing: consumer.isFailing(importName)
    }));

    process.on('message', event => {
      if (isTestRunEvent(event)) {
        queue.add(event, true);
      }
    });

    process.send?.({ type: 'ready' } satisfies TestReadyEvent);

    const queueProcessor = WorkPool.run(buildStandardTestManager.bind(null, consumer), queue, {
      idleTimeoutMillis: TimeUtil.duration('2m', 'ms'),
      shutdown: ShutdownManager.signal,
      min: 2,
      max: WorkPool.DEFAULT_SIZE
    });

    const { OutputWatcher, WorkspaceWatcher } = await import('@travetto/watch');

    const watchOutputs = new OutputWatcher({ signal: ShutdownManager.signal, debounceMs: 10 }).watch(async event => {
      if (event.action === 'create' || (event.action === 'update' && !RuntimeIndex.getEntry(event.outputFilePath))) {
        RuntimeIndex.reinit();
      }

      const entry = RuntimeIndex.getEntry(event.outputFilePath);
      const entryImport = entry?.import ?? event.import;
      if (event.action === 'delete') {
        durations.delete(entryImport);
        consumer.removeTest(entryImport);
        queue.add(await impact.onOutputChange(event), true);
        RuntimeIndex.reinit();
      } else {
        const queued = await RunUtil.isTestEntry(entry);
        if (queued) {
          queue.add({ import: entryImport, diffSource: consumer.produceDiffSource(entryImport) }, true);
        }
        queue.add(await impact.onOutputChange(event), true);
        if (!queued && (await RunUtil.isTestEntry(entry))) {
          queue.add({ import: entryImport, diffSource: consumer.produceDiffSource(entryImport) }, true);
        }
      }
    });

    const watchAssets = new WorkspaceWatcher({ signal: ShutdownManager.signal }).watchBatch(async batch => {
      let reinitialized = false;
      const impactedModules = new Set<string>();
      for (const event of batch) {
        if (!reinitialized && (event.action === 'create' || event.action === 'delete')) {
          RuntimeIndex.reinit();
          reinitialized = true;
        }
        if (event.folder === 'test/fixtures' || event.folder === 'support/fixtures' || event.folder === 'resources') {
          impactedModules.add(event.module);
        }
      }
      for (const moduleName of impactedModules) {
        for (const suite of RuntimeIndex.getModule(moduleName)?.files.test ?? []) {
          if (await RunUtil.isTestEntry(suite)) {
            queue.add({ import: suite.import, diffSource: consumer.produceDiffSource(suite.import) }, true);
          }
        }
      }
    });

    // Cleanup
    await Promise.all([queueProcessor, watchOutputs, watchAssets]);
  }
}
