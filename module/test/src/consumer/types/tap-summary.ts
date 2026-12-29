import { AsyncIterableHelper, AsyncQueue, type UnknownRecord } from '@travetto/runtime';
import { Terminal, TerminalUtil } from '@travetto/terminal';

import type { TestEvent } from '../../model/event.ts';
import type { SuiteResult } from '../../model/suite.ts';
import type { TestResult } from '../../model/test.ts';
import { TestModelUtil } from '../../model/util.ts';
import { TestConsumer } from '../decorator.ts';
import { CONSOLE_ENHANCER, type TestResultsEnhancer } from '../enhancer.ts';
import type { SuitesSummary, TestConsumerShape, TestRunState } from '../types.ts';
import { TapEmitter } from './tap.ts';

type Result = {
  key: string;
  duration: number;
  tests: number;
};

/**
 * Streamed summary results
 */
@TestConsumer('tap-summary')
export class TapSummaryEmitter implements TestConsumerShape {
  #timings = new Map<'test' | 'module' | 'file' | 'suite', Map<string, Result>>();

  #terminal: Terminal;
  #results = new AsyncQueue<TestResult>();
  #progress: Promise<unknown> | undefined;
  #consumer: TapEmitter;
  #enhancer: TestResultsEnhancer;
  #options?: UnknownRecord;
  #state: TestRunState = {};

  constructor(terminal: Terminal = new Terminal(process.stderr)) {
    this.#terminal = terminal;
    this.#enhancer = CONSOLE_ENHANCER;
    this.#consumer = new TapEmitter(this.#terminal, this.#enhancer);
  }

  #computeTimings(suite: SuiteResult): void {
    const suiteKey = `${suite.import}#${suite.className}`;
    const module = suite.import.startsWith('@') ? suite.import.split('/').slice(0, 2).join('/') : suite.import.split('/')[0];
    const file = suite.import;

    const testCount = Object.keys(suite.tests).length;

    const foundModule = this.#timings
      .getOrInsert('module', new Map<string, Result>())
      .getOrInsert(module, { key: module, duration: 0, tests: 0 });

    foundModule.duration += suite.duration;
    foundModule.tests += testCount;

    const foundFile = this.#timings.getOrInsert('file', new Map<string, Result>()).getOrInsert(file, { key: file, duration: 0, tests: 0 });

    foundFile.duration += suite.duration;
    foundFile.tests += testCount;

    this.#timings.getOrInsert('suite', new Map<string, Result>()).set(suiteKey, {
      key: suiteKey,
      duration: suite.duration,
      tests: testCount
    });
  }

  #renderTimings(): void {
    const count = +(this.#options?.count ?? 5);
    this.#consumer.log('\n---');
    for (const [title, results] of [...this.#timings.entries()].toSorted((a, b) => a[0].localeCompare(b[0]))) {
      this.#consumer.log(`${this.#enhancer.suiteName(`Top ${count} slowest ${title}s`)}: `);
      const top10 = [...results.values()].toSorted((a, b) => b.duration - a.duration).slice(0, count);

      for (const result of top10) {
        console.log(
          `  * ${this.#enhancer.testName(result.key)} - ${this.#enhancer.total(result.duration)}ms / ${this.#enhancer.total(result.tests)} tests`
        );
      }
      this.#consumer.log('');
    }
    this.#consumer.log('...');
  }

  setOptions(options?: UnknownRecord): Promise<void> | void {
    this.#options = options;
    this.#consumer.setOptions(options);
  }

  onTestRunState(state: TestRunState): void {
    Object.assign(this.#state, state);
  }

  async onStart(state: TestRunState): Promise<void> {
    this.#consumer.onStart();
    this.onTestRunState(state);

    const total = TestModelUtil.buildSummary();
    this.#progress = this.#terminal.streamToBottom(
      AsyncIterableHelper.from(this.#results)
        .map(value => {
          TestModelUtil.countTestResult(total, [value]);
          const statusLine = `${total.failed} failed, ${total.errored} errored, ${total.skipped} skipped`;
          return {
            value: `Tests %completed/%total [${statusLine}] -- ${value.import}#${value.className}`,
            total: this.#state.testCount,
            completed: total.passed,
            failed: total.failed + total.errored
          };
        })
        .map(
          TerminalUtil.progressBarUpdater(this.#terminal, {
            style: {
              complete: { text: '#e5e5e5', background: '#10c348' },
              failed: { text: '#e5e5e5', background: '#cb0000' }
            }
          })
        ),
      { minDelay: 100 }
    );
  }

  onEvent(event: TestEvent): void {
    if (event.type === 'test' && event.phase === 'after') {
      const { test } = event;
      this.#results.add(test);
      if (test.status !== 'passed' && test.status !== 'skipped') {
        this.#consumer.onEvent(event);
      }
      const tests = this.#timings.getOrInsert('test', new Map<string, Result>());
      const testKey = `${event.test.import}#${event.test.className}/${event.test.methodName}`;
      tests.set(testKey, {
        key: testKey,
        duration: test.selfDuration,
        tests: 1
      });
    } else if (event.type === 'suite' && event.phase === 'after') {
      if (this.#options?.timings) {
        this.#computeTimings(event.suite);
      }
    }
  }

  /**
   * Summarize all results
   */
  async onSummary(summary: SuitesSummary): Promise<void> {
    this.#results.close();
    await this.#progress;
    this.#consumer.onSummary?.(summary);

    if (this.#options?.timings) {
      this.#renderTimings();
    }
  }
}
