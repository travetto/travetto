import { EventEmitter } from 'node:events';

import { CliCommand, type CliCommandShape, CliUtil } from '@travetto/cli';
import { ManifestUtil } from '@travetto/manifest';
import { Env, RuntimeIndex } from '@travetto/runtime';
import { Max, Min } from '@travetto/schema';
import { WorkPool } from '@travetto/worker';

import type { TestConsumerType } from './bin/run.ts';

/**
 * Execute the test framework for targeted files, suites, or methods.
 *
 * Supports glob-based discovery, import-based targeting, tag filtering, and
 * configurable output consumers for local and CI workflows.
 */
@CliCommand()
export class TestCommand implements CliCommandShape {
  /** Output format for test results */
  format: TestConsumerType = 'tap';

  /** Number of tests to run concurrently */
  @Min(1)
  @Max(WorkPool.MAX_SIZE)
  concurrency: number = WorkPool.DEFAULT_SIZE;

  /**
   * Tags to target or exclude when using globs
   * @alias env.TRV_TEST_TAGS
   */
  tags?: string[];

  /**
   * Format options
   * @alias o
   */
  formatOptions?: string[];

  finalize(): void {
    EventEmitter.defaultMaxListeners = 1000;
    Env.TRV_ROLE.set('test');
    Env.DEBUG.set(false);
    Env.TRV_LOG_PLAIN.set(true);
    Env.TRV_LOG_TIME.clear();
  }

  async main(first: string = '**/*', globs: string[] = []): Promise<void> {
    const manifest = await ManifestUtil.ensureManifest();
    if (manifest.generated !== RuntimeIndex.manifest.generated) {
      RuntimeIndex.init(manifest);
    }

    const { runTests } = await import('./bin/run.ts');

    const importPath = RuntimeIndex.getFromImportOrSource(first)?.import;

    return runTests(
      {
        concurrency: this.concurrency,
        consumer: this.format,
        consumerOptions: CliUtil.readExtendedOptions(this.formatOptions)
      },
      importPath
        ? {
            import: importPath,
            classId: globs[0],
            methodNames: globs.slice(1)
          }
        : {
            globs: [first, ...globs],
            tags: this.tags
          }
    );
  }
}
