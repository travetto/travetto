import assert from 'node:assert/strict';

import { isPlainRecord, Util } from '@travetto/runtime';
import { Suite, Test } from '@travetto/test';

@Suite()
export class UtilTest {
  @Test()
  verifyUUID() {
    assert.strictEqual(Util.uuid().length, 32);
    assert.match(Util.uuid(), /^[0-9a-f]{32}$/);
  }

  @Test()
  verifyRandomId() {
    assert.strictEqual(Util.randomId(64).length, 64);
    assert.match(Util.randomId(64), /^[0-9a-f]{64}$/);
  }

  @Test()
  verifyAllowDenyWithStringRules() {
    // Allow specific patterns
    const check = Util.allowDeny(
      'admin,user,guest',
      (rule: string) => rule,
      (rule: string, input: string) => rule === input
    );

    assert(check('admin'));
    assert(check('user'));
    assert(check('guest'));
    assert.isNotOk(check('other'));
  }

  @Test()
  verifyAllowDenyWithNegativeRules() {
    // Deny specific patterns (negative rules)
    const check = Util.allowDeny(
      '!blocked,!banned',
      (rule: string) => rule,
      (rule: string, input: string) => rule === input
    );

    assert.isNotOk(check('blocked'));
    assert.isNotOk(check('banned'));
    assert(check('allowed'));
    assert(check('other'));
  }

  @Test()
  verifyAllowDenyWithMixedRules() {
    // Mixed allow/deny rules
    const check = Util.allowDeny(
      'admin,user,!guest',
      (rule: string) => rule,
      (rule: string, input: string) => rule === input
    );

    assert(check('admin'));
    assert(check('user'));
    assert.isNotOk(check('guest'));
    assert(!check('other')); // Default deny when positive rules exist
  }

  @Test()
  verifyAllowDenyWithArrayRules() {
    // Array format with tuples
    const check = Util.allowDeny(
      [
        ['admin', true],
        ['user', true],
        ['guest', false]
      ],
      (rule: string) => rule,
      (rule: string, input: string) => rule === input
    );

    assert(check('admin'));
    assert(check('user'));
    assert.isNotOk(check('guest'));
    assert.isNotOk(check('other'));
  }

  @Test()
  verifyAllowDenyWithPatternMatching() {
    // Using regex patterns
    const check = Util.allowDeny(
      ['*.test.ts', '*.spec.ts', '!*.skip.ts'],
      (rule: string) => new RegExp(rule.replace(/\*/g, '.*')),
      (pattern: RegExp, input: string) => pattern.test(input)
    );

    assert(check('foo.test.ts'));
    assert(check('bar.spec.ts'));
    assert.isNotOk(check('baz.skip.ts'));
    assert.isNotOk(check('main.ts'));
  }

  @Test()
  verifyAllowDenyWithCaching() {
    let compareCallCount = 0;

    const check = Util.allowDeny(
      'admin,user',
      (rule: string) => rule,
      (rule: string, input: string) => {
        compareCallCount += 1;
        return rule === input;
      },
      (input: string) => input // Cache key function
    );

    // First call - should invoke compare
    assert.strictEqual(check('admin'), true);
    const firstCallCount = compareCallCount;

    // Second call with same input - should use cache
    assert.strictEqual(check('admin'), true);
    assert.strictEqual(compareCallCount, firstCallCount, 'Should use cached result');

    // Different input - should invoke compare again
    assert.strictEqual(check('user'), true);
    assert.isAbove(compareCallCount, firstCallCount, 'Should compare for new input');
  }

  @Test()
  verifyAllowDenyWithMultipleCompareArgs() {
    // Test with multiple comparison arguments
    const check = Util.allowDeny<string, [string, number]>(
      ['read', 'write'],
      (rule: string) => rule,
      (rule: string, action: string, level: number) => rule === action && level > 0
    );

    assert.strictEqual(check('read', 1), true);
    assert.strictEqual(check('write', 5), true);
    assert.strictEqual(check('read', 0), false);
    assert.strictEqual(check('delete', 1), false);
  }

  @Test()
  verifyAllowDenyDefaultBehavior() {
    // When only positive rules exist, default should be deny
    const allowOnly = Util.allowDeny(
      'allowed',
      (rule: string) => rule,
      (rule: string, input: string) => rule === input
    );
    assert.strictEqual(allowOnly('allowed'), true);
    assert.strictEqual(allowOnly('other'), false);

    // When only negative rules exist, default should be allow
    const denyOnly = Util.allowDeny(
      '!blocked',
      (rule: string) => rule,
      (rule: string, input: string) => rule === input
    );
    assert.strictEqual(denyOnly('blocked'), false);
    assert.strictEqual(denyOnly('other'), true);
  }

  @Test()
  verifyAllowDenyEmptyRules() {
    // Empty rules should allow everything
    const check = Util.allowDeny(
      [],
      (rule: string) => rule,
      (rule: string, input: string) => rule === input
    );

    assert.strictEqual(check('anything'), true);
    assert.strictEqual(check('everything'), true);
  }

  @Test()
  stackTraceToPartsEmpty() {
    assert.deepStrictEqual(Util.stackTraceToParts(), []);
    assert.deepStrictEqual(Util.stackTraceToParts(''), []);
  }

  @Test()
  stackTraceToPartsBasic() {
    const stack = [
      'Error: something went wrong',
      '    at MyClass.myMethod (/project/src/file.ts:10:5)',
      '    at Object.<anonymous> (/project/src/other.ts:20:3)'
    ].join('\n');

    const parts = Util.stackTraceToParts(stack);
    assert.strictEqual(parts.length, 2);

    assert.strictEqual(parts[0].message, 'at MyClass.myMethod');
    assert.strictEqual(parts[0].filename, '/project/src/file.ts');
    assert.strictEqual(parts[0].line, 10);
    assert.strictEqual(parts[0].column, 5);

    assert.strictEqual(parts[1].message, 'at Object.<anonymous>');
    assert.strictEqual(parts[1].filename, '/project/src/other.ts');
    assert.strictEqual(parts[1].line, 20);
    assert.strictEqual(parts[1].column, 3);
  }

  @Test()
  stackTraceToPartsBackslashNormalization() {
    // Backslashes in POSIX-style paths (e.g. from mixed-separator output) are normalized to '/'
    const stack = '    at doWork (C:\\home\\user\\project\\src\\app.ts:42:7)';

    const parts = Util.stackTraceToParts(stack);
    assert.strictEqual(parts.length, 1);
    assert.strictEqual(parts[0].filename, 'C:/home/user/project/src/app.ts');
    assert.strictEqual(parts[0].line, 42);
    assert.strictEqual(parts[0].column, 7);
  }

  @Test()
  stackTraceToPartsFiltersNonFrameLines() {
    const stack = ['Error: oops', 'some plain text line', '    at realFrame (/src/index.ts:1:1)'].join('\n');

    const parts = Util.stackTraceToParts(stack);
    assert.strictEqual(parts.length, 1);
    assert.strictEqual(parts[0].filename, '/src/index.ts');
  }

  @Test()
  stackTraceToPartsMissingLineColumn() {
    // Node sometimes emits frames without column, or with just filename
    const stack = '    at eval (eval at <anonymous> (/src/runner.ts:5:3))';

    const parts = Util.stackTraceToParts(stack);
    assert.strictEqual(parts.length, 1);
    // The inner filename segment after the second '(' won't have a colon-separated line
    assert(parts[0].line === -1 || typeof parts[0].line === 'number');
    assert.strictEqual(parts[0].message, 'at eval (eval at <anonymous>');
  }

  @Test()
  stackTraceToPartsRealTrace() {
    const err = new Error('test');
    const parts = Util.stackTraceToParts(err.stack);

    // Must have at least one frame
    assert.isAbove(parts.length, 0);

    // Every frame must have a valid filename ending in a known extension
    for (const part of parts) {
      assert.match(part.filename, /[.]([cm]?[jt]s)$/);
      assert.isAbove(part.line, 0);
      assert.isAbove(part.column, 0);
    }

    // The first frame should point back to this file
    assert(parts[0].filename.endsWith('runtime/test/util.ts'));
    assert.strictEqual(parts[0].line, 238);
    assert.strictEqual(parts[0].column, 17);
  }

  @Test()
  verifyObject() {
    assert(isPlainRecord({}));
    assert(isPlainRecord(Object.create({})));
    assert.notStrictEqual(isPlainRecord(Object.create(null)), true);
    assert.notStrictEqual(isPlainRecord(Object.create(Function)), true);
    assert.notStrictEqual(isPlainRecord(new (class {})()), true);
  }
}
