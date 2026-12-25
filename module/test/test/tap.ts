import assert from 'node:assert/strict';

import { Suite, Test } from '@travetto/test';

import { CONSOLE_ENHANCER } from '../src/consumer/enhancer.ts';
import { TapEmitter } from '../src/consumer/types/tap.ts';

@Suite()
class TapEmitterSuite {
  @Test('Verify passed test emits ok prefix')
  verifyPassedTestEmitsOkPrefix() {
    const lines: string[] = [];
    const emitter = new TapEmitter(undefined, CONSOLE_ENHANCER);
    emitter.log = (line: string): void => {
      lines.push(line);
    };

    emitter.onEvent({
      type: 'test',
      phase: 'after',
      test: {
        classId: 'sample:test#Suite',
        methodName: 'works',
        status: 'passed',
        description: 'works',
        import: '@travetto/test/test/tap.ts',
        file: '/sample/test.ts',
        lineStart: 1,
        lineEnd: 2,
        output: [],
        assertions: [],
        duration: 1,
        durationTotal: 1,
        passed: 1,
        failed: 0,
        errored: 0,
        skipped: 0,
        total: 1
      }
    });

    assert.ok(lines.some(line => line.includes('ok') && line.includes('1 ')));
  }
}
