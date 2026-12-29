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
        lineStart: 1,
        lineEnd: 2,
        output: [],
        assertions: [],
        duration: 1,
        lineBodyStart: 1,
        selfDuration: 10,
        suiteLineStart: 1
      }
    });

    assert(lines.some(line => line.includes('ok')));
  }
}
