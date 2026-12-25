import assert, { AssertionError } from 'node:assert';

import { Suite, Test } from '@travetto/test';

import { AssertCapture } from '@travetto/test/src/assert/capture.ts';
import { AssertCheck } from '@travetto/test/src/assert/check.ts';

@Suite()
class AssertProxySuite {
  @Test()
  capturesPassingAssertions() {
    const collect = AssertCapture.collector({
      class: AssertProxySuite,
      classId: 'test:assert-proxy#AssertProxySuite',
      methodName: 'capturesPassingAssertions',
      import: '@travetto/test/test/assert-proxy.ts',
      lineStart: 1,
      lineBodyStart: 1,
      lineEnd: 1
    });

    assert(true);
    assert.strictEqual(1, 1);
    assert.deepStrictEqual({ value: 1 }, { value: 1 });

    const captured = collect();
    assert.strictEqual(captured.length, 3);
    assert.strictEqual(captured[0].operator, 'ok');
    assert.strictEqual(captured[1].operator, 'strictEqual');
    assert.strictEqual(captured[2].operator, 'deepStrictEqual');
    assert(captured[1].text.includes('assert.strictEqual(1, 1)'));
    assert(captured[1].import.endsWith('test/assert-proxy.ts'));
    assert(captured[1].line > 0);
  }

  @Test()
  capturesFailingAssertionAndDeduplicates() {
    const testConfig = {
      class: AssertProxySuite,
      classId: 'test:assert-proxy#AssertProxySuite',
      methodName: 'capturesFailingAssertionAndDeduplicates',
      import: '@travetto/test/test/assert-proxy.ts',
      lineStart: 1,
      lineBodyStart: 1,
      lineEnd: 1
    };

    const collect = AssertCapture.collector(testConfig);

    let thrown: unknown;
    try {
      assert.strictEqual(1, 2);
    } catch (error) {
      thrown = error;
    }

    assert(thrown instanceof AssertionError);
    assert(AssertCapture.isCaptured(thrown));

    // Should not emit a second event for the already-captured AssertionError
    AssertCheck.checkUnhandled(testConfig, thrown);

    const captured = collect();
    const failures = captured.filter(item => !!item.error);
    assert.strictEqual(failures.length, 1);
    assert.strictEqual(failures[0].operator, 'strictEqual');
    assert.strictEqual(failures[0].actual, 1);
    assert.strictEqual(failures[0].expected, 2);
    assert.strictEqual(failures[0].error, thrown);
  }

  @Test()
  async capturesAsyncAssertions() {
    const collect = AssertCapture.collector({
      class: AssertProxySuite,
      classId: 'test:assert-proxy#AssertProxySuite',
      methodName: 'capturesAsyncAssertions',
      import: '@travetto/test/test/assert-proxy.ts',
      lineStart: 1,
      lineBodyStart: 1,
      lineEnd: 1
    });

    await assert.rejects(async () => {
      throw new Error('boom');
    });
    await assert.doesNotReject(async () => 'ok');

    const captured = collect();
    assert.strictEqual(captured.length, 2);
    assert.strictEqual(captured[0].operator, 'rejects');
    assert.strictEqual(captured[1].operator, 'doesNotReject');
  }

  @Test()
  async suppressesNestedAssertions() {
    const collect = AssertCapture.collector({
      class: AssertProxySuite,
      classId: 'test:assert-proxy#AssertProxySuite',
      methodName: 'suppressesNestedAssertions',
      import: '@travetto/test/test/assert-proxy.ts',
      lineStart: 1,
      lineBodyStart: 1,
      lineEnd: 1
    });

    assert.throws(() => {
      assert.strictEqual(1, 2);
    });

    await assert.rejects(async () => {
      assert.doesNotThrow(() => {
        throw new Error('inner');
      });
    });

    const captured = collect();
    assert.strictEqual(captured.length, 2);
    assert.strictEqual(captured[0].error, undefined);
    assert.strictEqual(captured[1].error, undefined);
  }
}
