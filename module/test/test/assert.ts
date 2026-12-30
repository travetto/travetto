import assert, { AssertionError, strictEqual } from 'node:assert/strict';

import { Suite, Test } from '@travetto/test';

import { AssertCapture } from '@travetto/test/src/assert/capture.ts';
import { AssertCheck } from '@travetto/test/src/assert/check.ts';
import { AssertExpression } from '@travetto/test/src/assert/expression.ts';

@Suite()
class AssertSuite {
  @Test()
  capturesPassingAssertions() {
    const collect = AssertCapture.collector({
      class: AssertSuite,
      className: 'AssertSuite',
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
    assert(captured[1].text.includes('assert.strictEqual(1, 1)'));
    assert(captured[1].import.endsWith('test/assert.ts'));
    assert(captured[1].line > 0);
  }

  @Test()
  capturesFailingAssertionAndDeduplicates() {
    const testConfig = {
      class: AssertSuite,
      className: 'AssertSuite',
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

    assert(thrown instanceof AssertionError);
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
      className: 'AssertSuite',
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
  supportsStandardStrictMethods() {
    const collect = AssertCapture.collector({
      class: AssertSuite,
      className: 'AssertSuite',
      methodName: 'supportsStandardStrictMethods',
      import: '@travetto/test/test/assert.ts',
      lineStart: 1,
      lineBodyStart: 1,
      lineEnd: 1
    });

    assert.equal(1, 1);
    assert.notEqual(1, 2);
    assert.strictEqual('a', 'a');
    assert.notStrictEqual('a', 'b');
    assert.deepEqual({ a: 1 }, { a: 1 });
    assert.notDeepEqual({ a: 1 }, { a: 2 });
    assert.deepStrictEqual([1, 2], [1, 2]);
    assert.notDeepStrictEqual([1, 2], [1, 3]);
    assert.match('hello world', /world/);
    assert.doesNotMatch('hello world', /xyz/);
    assert.ifError(undefined);
    strictEqual(2, 2);
    assert.throws(() => assert.fail('boom'), AssertionError);
    assert.doesNotThrow(() => 'ok');

    const captured = collect();
    assert(captured.some(item => item.operator === 'equal'));
    assert(captured.some(item => item.operator === 'notEqual'));
    assert(captured.some(item => item.operator === 'deepEqual'));
    assert(captured.some(item => item.operator === 'notDeepEqual'));
    assert(captured.some(item => item.operator === 'notDeepStrictEqual'));
    assert(captured.some(item => item.operator === 'ifError'));
    assert(captured.some(item => item.operator === 'strictEqual'));
    assert(captured.some(item => item.operator === 'fail'));
  }

  @Test()
  parsesBareAssertExpressions() {
    const lessThanLiteral = AssertExpression.parseFromLines(['assert(count < 10);'], 1);
    assert(lessThanLiteral);
    assert.strictEqual(lessThanLiteral.operator, 'lessThan');
    assert.strictEqual(lessThanLiteral.actual, 'count');
    assert.strictEqual(lessThanLiteral.expected, 10);
    assert.strictEqual(lessThanLiteral.actualIsLiteral, false);
    assert.strictEqual(lessThanLiteral.expectedIsLiteral, true);
    assert.strictEqual(lessThanLiteral.message, 'count should be less than 10');

    const lessThanVariable = AssertExpression.parseFromLines(['assert(count < limit);'], 1);
    assert(lessThanVariable);
    assert.strictEqual(lessThanVariable.operator, 'lessThan');
    assert.strictEqual(lessThanVariable.actual, 'count');
    assert.strictEqual(lessThanVariable.expected, 'limit');
    assert.strictEqual(lessThanVariable.actualIsLiteral, false);
    assert.strictEqual(lessThanVariable.expectedIsLiteral, false);
    assert.strictEqual(lessThanVariable.message, 'count should be less than limit');

    const stringEquality = AssertExpression.parseFromLines(["assert(name === 'alice');"], 1);
    assert(stringEquality);
    assert.strictEqual(stringEquality.operator, 'strictEqual');
    assert.strictEqual(stringEquality.actual, 'name');
    assert.strictEqual(stringEquality.expected, 'alice');
    assert.strictEqual(stringEquality.message, "name should strictly equal 'alice'");

    const negatedIncludes = AssertExpression.parseFromLines(['assert(!items.includes(getId()));'], 1);
    assert(negatedIncludes);
    assert.strictEqual(negatedIncludes.operator, 'doesNotInclude');
    assert.strictEqual(negatedIncludes.actual, 'items');
    assert.strictEqual(negatedIncludes.expected, 'getId()');
    assert.strictEqual(negatedIncludes.message, 'items should not include getId()');

    const regexMatch = AssertExpression.parseFromLines(['assert(/^a)b/.test(value));'], 1);
    assert(regexMatch);
    assert.strictEqual(regexMatch.operator, 'match');
    assert.strictEqual(regexMatch.actual, 'value');
    assert.strictEqual(regexMatch.expected, '/^a)b/');
    assert.strictEqual(regexMatch.message, 'value should match /^a)b/');

    const propertyCheck = AssertExpression.parseFromLines(["assert('key' in target);"], 1);
    assert(propertyCheck);
    assert.strictEqual(propertyCheck.operator, 'in');
    assert.strictEqual(propertyCheck.actual, 'target');
    assert.strictEqual(propertyCheck.expected, 'key');
    assert.strictEqual(propertyCheck.message, "target should have property 'key'");

    const negatedFlag = AssertExpression.parseFromLines(['assert.ok(!ready);'], 1);
    assert(negatedFlag);
    assert.strictEqual(negatedFlag.operator, 'notOk');
    assert.strictEqual(negatedFlag.actual, 'ready');
    assert.strictEqual(negatedFlag.expected, false);
    assert.strictEqual(negatedFlag.message, 'ready should be falsy');

    const trailingMessage = AssertExpression.parseFromLines(["assert(count >= minimum, 'count must reach minimum');"], 1);
    assert(trailingMessage);
    assert.strictEqual(trailingMessage.operator, 'greaterThanOrEqual');
    assert.strictEqual(trailingMessage.actual, 'count');
    assert.strictEqual(trailingMessage.expected, 'minimum');
    assert.strictEqual(trailingMessage.message, 'count should be greater than or equal to minimum');

    const negatedComparison = AssertExpression.parseFromLines(['assert(!(count < 10));'], 1);
    assert(negatedComparison);
    assert.strictEqual(negatedComparison.operator, 'greaterThanOrEqual');
    assert.strictEqual(negatedComparison.message, 'count should be greater than or equal to 10');

    const logicalCompound = AssertExpression.parseFromLines(['assert(ready && count < 10);'], 1);
    assert(logicalCompound);
    assert.strictEqual(logicalCompound.operator, 'ok');
    assert.strictEqual(logicalCompound.message, 'ready && count < 10 should be truthy');

    const helperBeforeAssert = AssertExpression.parseFromLines(['assertHelper(foo); assert(count < 10);'], 1);
    assert(helperBeforeAssert);
    assert.strictEqual(helperBeforeAssert.callText, 'assert(count < 10)');
    assert.strictEqual(helperBeforeAssert.operator, 'lessThan');

    const arrowCallback = AssertExpression.parseFromLines(['assert(items.some(item => item.count > 0));'], 1);
    assert(arrowCallback);
    assert.strictEqual(arrowCallback.operator, 'ok');
    assert.strictEqual(arrowCallback.message, 'items.some(item => item.count > 0) should be truthy');

    const multiArgIncludes = AssertExpression.parseFromLines(["assert(text.includes('a', 2));"], 1);
    assert(multiArgIncludes);
    assert.strictEqual(multiArgIncludes.operator, 'ok');
    assert.strictEqual(multiArgIncludes.message, "text.includes('a', 2) should be truthy");

    const floatLiteral = AssertExpression.parseFromLines(['assert(rate >= -0.25);'], 1);
    assert(floatLiteral);
    assert.strictEqual(floatLiteral.expected, -0.25);
    assert.strictEqual(floatLiteral.expectedIsLiteral, true);

    const scientificLiteral = AssertExpression.parseFromLines(['assert(timeout <= 1.5e3);'], 1);
    assert(scientificLiteral);
    assert.strictEqual(scientificLiteral.expected, 1500);
    assert.strictEqual(scientificLiteral.expectedIsLiteral, true);

    const hexLiteral = AssertExpression.parseFromLines(['assert(flags === 0xff);'], 1);
    assert(hexLiteral);
    assert.strictEqual(hexLiteral.expected, 255);
    assert.strictEqual(hexLiteral.expectedIsLiteral, true);

    const bigIntLiteral = AssertExpression.parseFromLines(['assert(total === -1_000n);'], 1);
    assert(bigIntLiteral);
    assert.strictEqual(bigIntLiteral.expected, -1000n);
    assert.strictEqual(bigIntLiteral.expectedIsLiteral, true);

    const variableMessage = AssertExpression.parseFromLines(['assert(count < 10, reason);'], 1, true);
    assert(variableMessage);
    assert.strictEqual(variableMessage.operator, 'lessThan');
    assert.strictEqual(variableMessage.expected, 10);

    const callMessage = AssertExpression.parseFromLines(["assert(items.includes('x'), format(a, b));"], 1, true);
    assert(callMessage);
    assert.strictEqual(callMessage.operator, 'includes');
    assert.strictEqual(callMessage.actual, 'items');
    assert.strictEqual(callMessage.expected, 'x');

    const oversizedLine = AssertExpression.parseFromLines([`assert(count < ${'1'.repeat(300)});`], 1);
    assert.strictEqual(oversizedLine, undefined);

    const arrayGuard = AssertExpression.parseFromLines(['assert(Array.isArray(list));'], 1);
    assert(arrayGuard);
    assert.strictEqual(arrayGuard.operator, 'instanceof');
    assert.strictEqual(arrayGuard.actual, 'list');
    assert.strictEqual(arrayGuard.expected, 'Array');
    assert.strictEqual(arrayGuard.expectedIsLiteral, true);
    assert.strictEqual(arrayGuard.message, 'list should be an instance of Array');

    const negatedBufferGuard = AssertExpression.parseFromLines(['assert(!Buffer.isBuffer(payload));'], 1);
    assert(negatedBufferGuard);
    assert.strictEqual(negatedBufferGuard.operator, 'notInstanceof');
    assert.strictEqual(negatedBufferGuard.actual, 'payload');
    assert.strictEqual(negatedBufferGuard.expected, 'Buffer');
    assert.strictEqual(negatedBufferGuard.expectedIsLiteral, true);
    assert.strictEqual(negatedBufferGuard.message, 'payload should not be an instance of Buffer');

    const staticPredicate = AssertExpression.parseFromLines(['assert(Number.isSafeInteger(count));'], 1);
    assert(staticPredicate);
    assert.strictEqual(staticPredicate.operator, 'ok');
    assert.strictEqual(staticPredicate.actual, 'count');
    assert.strictEqual(staticPredicate.expected, true);
    assert.strictEqual(staticPredicate.message, 'count should be safe integer');

    const negatedPredicate = AssertExpression.parseFromLines(['assert(!Number.isFinite(value));'], 1);
    assert(negatedPredicate);
    assert.strictEqual(negatedPredicate.operator, 'notOk');
    assert.strictEqual(negatedPredicate.actual, 'value');
    assert.strictEqual(negatedPredicate.expected, false);
    assert.strictEqual(negatedPredicate.message, 'value should not be finite');

    const nanPredicate = AssertExpression.parseFromLines(['assert(Number.isNaN(value));'], 1);
    assert(nanPredicate);
    assert.strictEqual(nanPredicate.operator, 'ok');
    assert.strictEqual(nanPredicate.actual, 'value');
    assert.strictEqual(nanPredicate.expected, true);
    assert.strictEqual(nanPredicate.message, 'value should be NaN');

    const negatedNanPredicate = AssertExpression.parseFromLines(['assert(!Number.isNaN(value));'], 1);
    assert(negatedNanPredicate);
    assert.strictEqual(negatedNanPredicate.operator, 'notOk');
    assert.strictEqual(negatedNanPredicate.actual, 'value');
    assert.strictEqual(negatedNanPredicate.expected, false);
    assert.strictEqual(negatedNanPredicate.message, 'value should not be NaN');

    const instanceCheck = AssertExpression.parseFromLines(['assert(error instanceof TypeError);'], 1);
    assert(instanceCheck);
    assert.strictEqual(instanceCheck.operator, 'instanceof');
    assert.strictEqual(instanceCheck.actual, 'error');
    assert.strictEqual(instanceCheck.expected, 'TypeError');
    assert.strictEqual(instanceCheck.expectedIsLiteral, true);
    assert.strictEqual(instanceCheck.message, 'error should be an instance of TypeError');
  }

  @Test()
  supportsBareAssertFunctionAndOkParsing() {
    const collect = AssertCapture.collector({
      class: AssertSuite,
      className: 'AssertSuite',
      methodName: 'supportsBareAssertFunctionAndOkParsing',
      import: '@travetto/test/test/assert.ts',
      lineStart: 1,
      lineBodyStart: 1,
      lineEnd: 1
    });

    const count = 12;
    const limit = 10;
    const maybeText: string | undefined = 'hello';
    assert(maybeText);
    assert.strictEqual(maybeText.length, 5);

    const missingValue = 0;
    let thrownFromTruthy: unknown;
    try {
      assert(missingValue);
    } catch (error) {
      thrownFromTruthy = error;
    }

    assert(thrownFromTruthy instanceof AssertionError);
    assert.strictEqual(thrownFromTruthy.operator, 'ok');
    assert.strictEqual(thrownFromTruthy.actual, 0);
    assert.strictEqual(thrownFromTruthy.expected, true);
    assert.strictEqual(thrownFromTruthy.message, 'missingValue should be truthy');

    let thrownFromBare: unknown;
    try {
      assert(count < 10);
    } catch (error) {
      thrownFromBare = error;
    }

    assert(thrownFromBare instanceof AssertionError);
    assert.strictEqual(thrownFromBare.operator, 'lessThan');
    assert.strictEqual(thrownFromBare.actual, undefined);
    assert.strictEqual(thrownFromBare.expected, 10);
    assert.strictEqual(thrownFromBare.message, 'count should be less than 10');

    let thrownFromOk: unknown;
    try {
      assert.ok(count < limit);
    } catch (error) {
      thrownFromOk = error;
    }

    assert(thrownFromOk instanceof AssertionError);
    assert.strictEqual(thrownFromOk.operator, 'lessThan');
    assert.strictEqual(thrownFromOk.actual, undefined);
    assert.strictEqual(thrownFromOk.expected, undefined);
    assert.strictEqual(thrownFromOk.message, 'count should be less than limit');

    let thrownWithCustomMessage: unknown;
    try {
      assert(count < 10, 'too large');
    } catch (error) {
      thrownWithCustomMessage = error;
    }

    assert(thrownWithCustomMessage instanceof AssertionError);
    assert.strictEqual(thrownWithCustomMessage.message, 'too large');
    assert.strictEqual(thrownWithCustomMessage.operator, 'lessThan');
    assert.strictEqual(thrownWithCustomMessage.expected, 10);

    const captured = collect();
    const bareCapture = captured.find(item => item.text === 'assert(count < 10)');
    assert(bareCapture);
    assert.strictEqual(bareCapture.operator, 'lessThan');
    assert.strictEqual('actual' in bareCapture, false);
    assert.strictEqual(bareCapture.expected, 10);

    const variableCapture = captured.find(item => item.text === 'assert.ok(count < limit)');
    assert(variableCapture);
    assert.strictEqual(variableCapture.operator, 'lessThan');
    assert.strictEqual('actual' in variableCapture, false);
    assert.strictEqual('expected' in variableCapture, false);
  }
}
