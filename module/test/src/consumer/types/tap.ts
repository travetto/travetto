import path from 'node:path';

import { stringify } from 'yaml';

import { RuntimeIndex, TimeUtil, type UnknownRecord } from '@travetto/runtime';
import { StyleUtil, Terminal } from '@travetto/terminal';

import type { TestEvent } from '../../model/event.ts';
import { TestConsumer } from '../decorator.ts';
import { CONSOLE_ENHANCER, type TestResultsEnhancer } from '../enhancer.ts';
import type { SuitesSummary, TestConsumerShape } from '../types.ts';
import { TestConsumerUtil } from './util.ts';

const SPACE = ' ';

/**
 * TAP Format consumer
 */
@TestConsumer('tap')
export class TapEmitter implements TestConsumerShape {
  #count = 0;
  #enhancer: TestResultsEnhancer;
  #terminal: Terminal;
  #options?: UnknownRecord;
  #start: number = 0;

  constructor(terminal = new Terminal(), enhancer: TestResultsEnhancer = CONSOLE_ENHANCER) {
    this.#terminal = terminal;
    this.#enhancer = enhancer;
  }

  setOptions(options?: UnknownRecord): Promise<void> | void {
    this.#options = options;
  }

  log(message: string): void {
    this.#terminal.writer.writeLine(message).commit();
  }

  /**
   * Preamble
   */
  onStart(): void {
    this.#start = Date.now();
    this.log(this.#enhancer.suiteName('TAP version 14'));
  }

  /**
   * Output supplemental data (e.g. logs)
   */
  logMeta(metadata: UnknownRecord): void {
    const lineLength = this.#terminal.width - 5;
    let body = stringify(metadata, { lineWidth: lineLength, indent: 2 });
    body = body
      .split('\n')
      .map(line => `  ${line}`)
      .join('\n');
    this.log(`---\n${this.#enhancer.objectInspect(body)}\n...`);
  }

  /**
   * Listen for each event
   */
  onEvent(event: TestEvent): void {
    if (event.type === 'test' && event.phase === 'after') {
      const { test } = event;
      const suiteId = this.#enhancer.suiteName(`${test.import}#${test.className}`);
      const suiteSourceFile = RuntimeIndex.getFromImport(test.import)!.sourceFilePath;
      const testSourceFile = test.declarationImport ? RuntimeIndex.getFromImport(test.declarationImport)!.sourceFilePath : suiteSourceFile;

      const header = [
        StyleUtil.link(suiteId, `file://${suiteSourceFile}#${test.suiteLineStart ?? 1}`),
        ' - ',
        StyleUtil.link(this.#enhancer.testName(test.methodName), `file://${testSourceFile}#${test.lineStart}`),
        ...(test.description ? [`: ${this.#enhancer.testDescription(test.description)}`] : [])
      ].join('');

      this.log(`# ${header}`);

      // Handle each assertion
      if (test.assertions.length) {
        let subCount = 0;
        for (const assertion of test.assertions) {
          const assertSourceFile = assertion.import ? RuntimeIndex.getFromImport(assertion.import)?.sourceFilePath : undefined;
          const text = assertion.message ? `${assertion.text} (${this.#enhancer.failure(assertion.message)})` : assertion.text;
          const location = assertSourceFile ? `./${path.relative(process.cwd(), assertSourceFile)}` : '<unknown>';
          const locationText = `${this.#enhancer.assertFile(location)}:${this.#enhancer.assertLine(assertion.line)}`;
          let subMessage = [
            this.#enhancer.assertNumber((subCount += 1)),
            '-',
            this.#enhancer.assertDescription(text),
            assertSourceFile ? StyleUtil.link(locationText, `file://${assertSourceFile}#${assertion.line}`) : locationText
          ].join(' ');

          if (assertion.error) {
            subMessage = `${this.#enhancer.failure('not ok')} ${subMessage}`;
          } else {
            subMessage = `${this.#enhancer.success('ok')} ${subMessage}`;
          }
          this.log(`    ${subMessage}`);

          if (assertion.error) {
            const details: UnknownRecord = {
              ...(assertion.message && assertion.message.length > 100 ? { message: assertion.message.replace(/\\n/g, '\n') } : {}),
              ...('actual' in assertion ? { actual: assertion.actual } : {}),
              ...('expected' in assertion ? { expected: assertion.expected } : {})
            };
            if (Object.keys(details).length) {
              this.logMeta(details);
            }
          } else if (assertion.message && assertion.message.length > 100) {
            this.logMeta({ message: assertion.message.replace(/\\n/g, '\n') });
          }
        }
        this.log(`    ${this.#enhancer.assertNumber(1)}..${this.#enhancer.assertNumber(subCount)}`);
      }

      // Track test result
      let status = `${this.#enhancer.testNumber((this.#count += 1))} `;
      switch (test.status) {
        case 'passed':
          status = `${this.#enhancer.success('ok')} ${status}`;
          break;
        case 'skipped':
          status += ' # SKIP';
          break;
        case 'unknown':
          break;
        default:
          status = `${this.#enhancer.failure('not ok')} ${status}`;
          break;
      }
      status += header;

      this.log(status);

      // Handle error
      switch (test.status) {
        case 'errored':
        case 'failed': {
          if (test.error) {
            const message = TestConsumerUtil.errorToString(test.error, !!this.#options?.verbose);
            if (message) {
              this.logMeta({ error: message });
            }
          }
          break;
        }
      }

      // Track output
      if (test.output) {
        const groupedByLevel: Record<string, string[]> = {};
        for (const log of test.output) {
          (groupedByLevel[log.level] ??= []).push(log.message);
        }
        for (const key of ['log', 'info', 'error', 'debug', 'warn']) {
          if (groupedByLevel[key]) {
            this.logMeta({ [key]: groupedByLevel[key].join('\n') });
          }
        }
      }
    }
  }

  /**
   * Summarize all results
   */
  onSummary(summary: SuitesSummary): void {
    this.log(`${this.#enhancer.testNumber(1)}..${this.#enhancer.testNumber(summary.total)}`);

    const allPassed = !summary.failed && !summary.errored;

    this.log(
      [
        this.#enhancer[allPassed ? 'success' : 'failure']('Results'),
        SPACE,
        `${this.#enhancer.total(summary.passed)}/${this.#enhancer.total(summary.total)},`,
        SPACE,
        allPassed ? 'failed' : this.#enhancer.failure('failed'),
        SPACE,
        `${this.#enhancer.total(summary.failed)}`,
        SPACE,
        allPassed ? 'errored' : this.#enhancer.failure('errored'),
        SPACE,
        `${this.#enhancer.total(summary.errored)}`,
        SPACE,
        'skipped',
        SPACE,
        this.#enhancer.total(summary.skipped),
        SPACE,
        '#',
        SPACE,
        '(Timings:',
        SPACE,
        'Self=',
        TimeUtil.asClock(summary.selfDuration),
        ',',
        SPACE,
        'Total=',
        TimeUtil.asClock(summary.duration),
        ',',
        SPACE,
        'Clock=',
        TimeUtil.asClock(Date.now() - this.#start),
        ')'
      ].join('')
    );
  }
}
