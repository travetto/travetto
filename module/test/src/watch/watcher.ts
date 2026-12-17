import { Registry } from '@travetto/registry';
import { AsyncQueue, RuntimeIndex, ShutdownManager, TimeUtil } from '@travetto/runtime';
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

    const queue = new AsyncQueue(events);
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
      min: 2,
      max: WorkPool.DEFAULT_SIZE
    });

    const { OutputWatcher, WorkspaceWatcher } = await import('@travetto/watch');
    const outputWatcher = new OutputWatcher({ signal: ShutdownManager.signal });
    const workspaceWatcher = new WorkspaceWatcher({ signal: ShutdownManager.signal });

    const watchOutputs = (async () => {
      for await (const batch of outputWatcher) {
        for (const event of batch) {
          if (event.action === 'create' || (event.action === 'update' && !RuntimeIndex.getEntry(event.outputFile))) {
            RuntimeIndex.reinit();
          }

          const entry = RuntimeIndex.getEntry(event.outputFile);
          const entryImport = entry?.import ?? event.import;
          queue.add(await impact.onOutputChange(event), true);

          if (event.action === 'delete') {
            durations.delete(entryImport);
            consumer.removeTest(entryImport);
            RuntimeIndex.reinit();
          } else if (await RunUtil.isTestEntry(entry)) {
            const diffSource = consumer.produceDiffSource(entryImport);
            queue.add({ import: entryImport, diffSource }, true);
          }
        }
      }
    })();

    const watchAssets = (async () => {
      for await (const batch of workspaceWatcher) {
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
      }
    })();

    // Cleanup
    await Promise.all([queueProcessor, watchOutputs, watchAssets]);
  }
}
