import { assert, AssertionError, Suite, Test } from '@travetto/test';

import { AssertCapture } from '@travetto/test/src/assert/capture.ts';
import { AssertCheck } from '@travetto/test/src/assert/check.ts';

@Suite()
class AssertSuite {
  @Test()
  capturesPassingAssertions() {
    const collect = AssertCapture.collector({
      class: AssertSuite,
      classId: 'test:assert#AssertSuite',
      methodName: 'capturesPassingAssertions',
      import: '@travetto/test/test/assert.ts',
      lineStart: 1,
      lineBodyStart: 1,
      lineEnd: 1
    });

    assert.ok(true);
    assert.strictEqual(1, 1);
    assert.deepStrictEqual({ value: 1 }, { value: 1 });

    const captured = collect();
    assert.strictEqual(captured.length, 3);
    assert.strictEqual(captured[0].operator, 'ok');
    assert.strictEqual(captured[1].operator, 'strictEqual');
    assert.strictEqual(captured[2].operator, 'deepStrictEqual');
    assert.includes(captured[1].text, 'assert.strictEqual(1, 1)');
    assert.endsWith(captured[1].import, 'test/assert.ts');
    assert.greaterThan(captured[1].line, 0);
  }

  @Test()
  capturesFailingAssertionAndDeduplicates() {
    const testConfig = {
      class: AssertSuite,
      classId: 'test:assert#AssertSuite',
      methodName: 'capturesFailingAssertionAndDeduplicates',
      import: '@travetto/test/test/assert.ts',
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

    assert.ok(thrown instanceof AssertionError);
    assert.ok(AssertCapture.isCaptured(thrown));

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
      class: AssertSuite,
      classId: 'test:assert#AssertSuite',
      methodName: 'capturesAsyncAssertions',
      import: '@travetto/test/test/assert.ts',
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
      class: AssertSuite,
      classId: 'test:assert#AssertSuite',
      methodName: 'supportsCustomAssertExtensions',
      import: '@travetto/test/test/assert.ts',
      lineStart: 1,
      lineBodyStart: 1,
      lineEnd: 1
    });

    const errorValue: unknown = new Error('sample');
    assert.instanceOf(errorValue, Error);
    assert.strictEqual(errorValue.message, 'sample');

    assert.includes('hello world', 'world');
    assert.includes([1, 2, 3], 2);
    assert.includes(new Set(['a', 'b']), 'a');
    assert.includes(new Map([['key', 1]]), 'key');

    assert.doesNotInclude('hello world', 'xyz');
    assert.doesNotInclude([1, 2, 3], 4);
    assert.doesNotInclude(new Set(['a', 'b']), 'z');
    assert.doesNotInclude(new Map([['key', 1]]), 'missing');

    assert.startsWith('hello world', 'hello');
    assert.endsWith('hello world', 'world');

    assert.some([1, 2, 3], value => value > 2);
    assert.some(new Set(['alpha', 'beta']), value => value.startsWith('b'));
    assert.every([2, 4, 6], value => value % 2 === 0);
    assert.every(new Set(['alpha', 'apricot']), value => value.startsWith('a'));
    assert.every([], () => false);

    assert.greaterThan(5, 2);
    assert.greaterThan(5n, 2n);
    assert.lessThan(2, 5);
    assert.lessThan(2n, 5n);
    assert.greaterThanOrEqual(5, 5);
    assert.greaterThanOrEqual(6n, 5n);
    assert.lessThanOrEqual(5, 5);
    assert.lessThanOrEqual(4n, 5n);
    assert.isEmpty('');
    assert.isEmpty([]);
    assert.isEmpty(new Set());
    assert.isEmpty({});
    assert.isNotEmpty('a');
    assert.isNotEmpty([1]);
    assert.isNotEmpty(new Map([['key', 1]]));
    assert.isNotEmpty({ key: 1 });
    assert.hasSize('abc', 3);
    assert.hasSize([1, 2], 2);
    assert.hasSize(new Set([1, 2, 3]), 3);
    assert.hasSize(new Map([['key', 1]]), 1);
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

    assert.exists({});
    assert.exists(0);
    assert.exists('');
    assert.notOk(undefined);
    assert.notOk(false);

    const recordValue: unknown = { name: 'sample' };
    assert.hasProperty(recordValue, 'name');
    assert.strictEqual(recordValue.name, 'sample');
    assert.doesNotHaveProperty(recordValue, 'missing');

    assert.throws(() => assert.exists(null), AssertionError);
    assert.throws(() => assert.exists(undefined), AssertionError);
    assert.throws(() => assert.notOk('truthy'), AssertionError);
    assert.throws(() => assert.hasProperty({ name: 'sample' }, 'missing'), AssertionError);
    assert.throws(() => assert.hasProperty(null, 'missing'), AssertionError);
    assert.throws(() => assert.doesNotHaveProperty({ name: 'sample' }, 'name'), AssertionError);
    assert.throws(() => assert.instanceOf('nope', Error), AssertionError);
    assert.throws(() => assert.includes('hello', 'xyz'), AssertionError);
    assert.throws(() => assert.doesNotInclude([1, 2], 2), AssertionError);
    assert.throws(() => assert.startsWith('hello world', 'world'), AssertionError);
    assert.throws(() => assert.endsWith('hello world', 'hello'), AssertionError);
    assert.throws(() => assert.some([1, 2, 3], value => value > 5), AssertionError);
    assert.throws(() => assert.some([], () => true), AssertionError);
    assert.throws(() => assert.every([1, 2, 3], value => value % 2 === 0), AssertionError);
    assert.throws(() => assert.greaterThan(2, 2), AssertionError);
    assert.throws(() => assert.lessThan(2, 2), AssertionError);
    assert.throws(() => assert.greaterThanOrEqual(1, 2), AssertionError);
    assert.throws(() => assert.lessThanOrEqual(3, 2), AssertionError);
    assert.throws(() => assert.isEmpty([1]), AssertionError);
    assert.throws(() => assert.isNotEmpty({}), AssertionError);
    assert.throws(() => assert.hasSize([1, 2], 3), AssertionError);
    assert.throws(() => assert.inRange(11, 1, 10), AssertionError);
    assert.throws(() => assert.typeOf(123, 'string'), AssertionError);

    const captured = collect();
    assert.some(captured, item => item.operator === 'exists');
    assert.some(captured, item => item.operator === 'notOk');
    assert.some(captured, item => item.operator === 'hasProperty');
    assert.some(captured, item => item.operator === 'doesNotHaveProperty');
    assert.some(captured, item => item.operator === 'instanceOf');
    assert.some(captured, item => item.operator === 'includes');
    assert.some(captured, item => item.operator === 'doesNotInclude');
    assert.some(captured, item => item.operator === 'startsWith');
    assert.some(captured, item => item.operator === 'endsWith');
    assert.some(captured, item => item.operator === 'some');
    assert.some(captured, item => item.operator === 'every');
    assert.some(captured, item => item.operator === 'greaterThan');
    assert.some(captured, item => item.operator === 'lessThan');
    assert.some(captured, item => item.operator === 'greaterThanOrEqual');
    assert.some(captured, item => item.operator === 'lessThanOrEqual');
    assert.some(captured, item => item.operator === 'isEmpty');
    assert.some(captured, item => item.operator === 'isNotEmpty');
    assert.some(captured, item => item.operator === 'hasSize');
    assert.some(captured, item => item.operator === 'inRange');
    assert.some(captured, item => item.operator === 'typeOf');
  }
}
