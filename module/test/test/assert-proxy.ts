import assert, { AssertionError } from 'node:assert/strict';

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
  supportsCustomAssertExtensions() {
    const collect = AssertCapture.collector({
      class: AssertProxySuite,
      classId: 'test:assert-proxy#AssertProxySuite',
      methodName: 'supportsCustomAssertExtensions',
      import: '@travetto/test/test/assert-proxy.ts',
      lineStart: 1,
      lineBodyStart: 1,
      lineEnd: 1
    });

    const errorValue: unknown = new Error('sample');
    assert.instanceOf(errorValue, Error);
    assert.strictEqual(errorValue.message, 'sample');

    assert.include('hello world', 'world');
    assert.include([1, 2, 3], 2);
    assert.include(new Set(['a', 'b']), 'a');
    assert.include(new Map([['key', 1]]), 'key');

    assert.notInclude('hello world', 'xyz');
    assert.notInclude([1, 2, 3], 4);
    assert.notInclude(new Set(['a', 'b']), 'z');
    assert.notInclude(new Map([['key', 1]]), 'missing');

    const falsyValue: string | undefined = undefined;
    assert.isNotOk(falsyValue);
    assert.isNotOk(0);
    assert.isNotOk('');
    assert.isNotOk(false);

    assert.isAbove(5, 2);
    assert.isAbove(5n, 2n);
    assert.isBelow(2, 5);
    assert.isBelow(2n, 5n);
    assert.isAtLeast(5, 5);
    assert.isAtLeast(6n, 5n);
    assert.isAtMost(5, 5);
    assert.isAtMost(4n, 5n);
    assert.isEmpty('');
    assert.isEmpty([]);
    assert.isEmpty(new Set());
    assert.isEmpty({});
    assert.isNotEmpty('a');
    assert.isNotEmpty([1]);
    assert.isNotEmpty(new Map([['key', 1]]));
    assert.isNotEmpty({ key: 1 });
    assert.lengthOf('abc', 3);
    assert.lengthOf([1, 2], 2);
    assert.lengthOf(new Set([1, 2, 3]), 3);
    assert.inRange(5, 1, 10);
    assert.inRange(1, 1, 10);
    assert.inRange(10, 1, 10);
    assert.inRange(5n, 1n, 10n);

    const unknownText: unknown = 'hello';
    assert.typeOf(unknownText, 'string');
    assert.strictEqual(unknownText.length, 5);
    assert.typeOf(42, 'number');
    assert.typeOf(true, 'boolean');
    assert.typeOf(1n, 'bigint');

    assert.throws(() => assert.instanceOf('nope', Error), AssertionError);
    assert.throws(() => assert.include('hello', 'xyz'), AssertionError);
    assert.throws(() => assert.notInclude([1, 2], 2), AssertionError);
    assert.throws(() => assert.isNotOk('truthy'), AssertionError);
    assert.throws(() => assert.isAbove(2, 2), AssertionError);
    assert.throws(() => assert.isBelow(2, 2), AssertionError);
    assert.throws(() => assert.isAtLeast(1, 2), AssertionError);
    assert.throws(() => assert.isAtMost(3, 2), AssertionError);
    assert.throws(() => assert.isEmpty([1]), AssertionError);
    assert.throws(() => assert.isNotEmpty({}), AssertionError);
    assert.throws(() => assert.lengthOf([1, 2], 3), AssertionError);
    assert.throws(() => assert.inRange(11, 1, 10), AssertionError);
    assert.throws(() => assert.typeOf(123, 'string'), AssertionError);

    const captured = collect();
    assert(captured.some(item => item.operator === 'instanceOf'));
    assert(captured.some(item => item.operator === 'include'));
    assert(captured.some(item => item.operator === 'notInclude'));
    assert(captured.some(item => item.operator === 'isNotOk'));
    assert(captured.some(item => item.operator === 'isAbove'));
    assert(captured.some(item => item.operator === 'isBelow'));
    assert(captured.some(item => item.operator === 'isAtLeast'));
    assert(captured.some(item => item.operator === 'isAtMost'));
    assert(captured.some(item => item.operator === 'isEmpty'));
    assert(captured.some(item => item.operator === 'isNotEmpty'));
    assert(captured.some(item => item.operator === 'lengthOf'));
    assert(captured.some(item => item.operator === 'inRange'));
    assert(captured.some(item => item.operator === 'typeOf'));
  }
}
