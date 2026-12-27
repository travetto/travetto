import { DataUtil } from '@travetto/schema';
import { assert, Suite, Test } from '@travetto/test';

@Suite()
class DataUtilTests {
  @Test()
  testCoerceNothing() {
    assert.strictEqual(DataUtil.coerceType(null, Boolean), null);
    assert.strictEqual(DataUtil.coerceType(undefined, RegExp), undefined);
  }

  @Test()
  testCoerceBooleanType() {
    assert.notOk(DataUtil.coerceType(false, Boolean));
    assert.notOk(DataUtil.coerceType('false', Boolean));
    assert.notOk(DataUtil.coerceType('off', Boolean));
    assert.notOk(DataUtil.coerceType('no', Boolean));
    assert.notOk(DataUtil.coerceType('0', Boolean));
    assert.ok(DataUtil.coerceType('1', Boolean));
    assert.ok(DataUtil.coerceType(true, Boolean));
    assert.ok(DataUtil.coerceType('yes', Boolean));
    assert.ok(DataUtil.coerceType('on', Boolean));
    assert.ok(DataUtil.coerceType('true', Boolean));
    assert.throws(() => DataUtil.coerceType('trueE', Boolean));
    assert.doesNotThrow(() => DataUtil.coerceType('trueE', Boolean, false));
    assert.notOk(DataUtil.coerceType('trueE', Boolean, false));
  }

  @Test()
  testCoerceNumericType() {
    assert.strictEqual(DataUtil.coerceType(0, Number), 0);
    assert.strictEqual(DataUtil.coerceType('0', Number), 0);
    assert.strictEqual(DataUtil.coerceType('-1', Number), -1);
    assert.strictEqual(DataUtil.coerceType('20.323', Number), 20.323);
    assert.throws(() => DataUtil.coerceType('trueE', Number));
    assert.doesNotThrow(() => DataUtil.coerceType('trueE', Number, false));
    assert.ok(Number.isNaN(DataUtil.coerceType('trueE', Number, false)));
  }

  @Test()
  testCoerceBigintType() {
    assert.strictEqual(DataUtil.coerceType('0n', BigInt), 0n);
    assert.strictEqual(DataUtil.coerceType(0n, BigInt), 0n);
    assert.strictEqual(DataUtil.coerceType('-1', BigInt), -1n);
    assert.strictEqual(DataUtil.coerceType('20.333', BigInt), 20n);
    assert.strictEqual(DataUtil.coerceType('200.0000000000000000', BigInt), 200n);
    assert.strictEqual(DataUtil.coerceType(true, BigInt), 1n);
    assert.throws(() => DataUtil.coerceType('invalid', BigInt));
    assert.strictEqual(DataUtil.coerceType('invalid', BigInt, false), undefined);
  }

  @Test()
  testCoerceDateType() {
    assert.strictEqual(DataUtil.coerceType(2014, Date).getTime(), new Date(2014).getTime());
    assert.strictEqual(DataUtil.coerceType('2014', Date).getTime(), new Date(2014).getTime());
    assert.strictEqual(DataUtil.coerceType('2018-01-01', Date).toString(), new Date('2018-01-01').toString());
    assert.throws(() => DataUtil.coerceType('a', Date));
    assert.doesNotThrow(() => DataUtil.coerceType('a', Date, false));
    assert.ok(Number.isNaN(DataUtil.coerceType('a', Date, false).getTime()));

    const obj = { toDate: () => new Date(10) };
    assert.strictEqual(DataUtil.coerceType(obj, Date).getTime(), 10);
  }

  @Test()
  testCoerceRegex() {
    assert.strictEqual(DataUtil.coerceType(/a/, RegExp).source, 'a');
    assert.strictEqual(DataUtil.coerceType('/abc/i', RegExp).flags, 'i');
    assert.strictEqual(DataUtil.coerceType('/abc/i', RegExp).source, 'abc');
    assert.strictEqual(DataUtil.coerceType('abc', RegExp).source, 'abc');
    assert.strictEqual(DataUtil.coerceType('(', RegExp, false), undefined);
    assert.throws(() => DataUtil.coerceType('(', RegExp));
  }

  @Test()
  testMerge() {
    assert.strictEqual(DataUtil.deepAssign({ a: 1, b: 2 }, { a: 5 }).a, 5);
    assert.ok(typeof DataUtil.deepAssign({ a: 1, b: () => {} }, { a: 5, c: 10 }).b !== 'number');
    assert.deepStrictEqual(DataUtil.deepAssign({ a: 1, b: () => {}, d: [1, 2, 3] }, { a: 5, c: 10, d: [1, 5, 6, 7] }).d, [1, 5, 6, 7]);

    const right = {
      lines: { start: 15, end: 21 },
      file: '/home/code/travetto/test/test/simple.1.ts',
      description: undefined
    };
    const left = {
      file: '/home/code/travetto/test/test/simple.1.ts',
      methodName: 'test1a'
    };

    const merged = DataUtil.deepAssign(left, right);
    assert.deepStrictEqual(merged.lines, { start: 15, end: 21 });
    assert.strictEqual(merged.methodName, 'test1a');
    assert.strictEqual(merged.file, left.file);

    assert.strictEqual(DataUtil.deepAssign({ a: {} }, { a: { b: Test } }).a.b, Test);

    // @ts-expect-error
    assert.strictEqual(DataUtil.deepAssign({ a: { b: 5 } }, { a: null }).a, null);
    // @ts-expect-error
    assert.deepStrictEqual(DataUtil.deepAssign({ a: { b: 5 } }, { a: undefined }).a, { b: 5 });

    assert.strictEqual(DataUtil.deepAssign({ line: 20, file: 30 }, { description: undefined }).description, undefined);
  }

  @Test()
  testStrict() {
    assert.throws(() => DataUtil.deepAssign({ a: 1 }, { a: '5' }, 'strict'));
  }

  @Test()
  testCoerce() {
    assert.strictEqual(DataUtil.deepAssign({ a: 1 }, { a: '5' }, 'coerce').a, 5);
    assert.strictEqual(DataUtil.deepAssign({ a: '1' }, { a: 5 }, 'coerce').a, '5');
    // @ts-expect-error
    assert.ok(Number.isNaN(DataUtil.deepAssign({ a: 1 }, { a: true }, 'coerce').a));
    // @ts-expect-error
    assert.strictEqual(DataUtil.deepAssign({ a: true }, { a: null }, 'coerce').a, null);
    // @ts-expect-error
    assert.strictEqual(DataUtil.deepAssign({ a: true }, { a: null }, 'coerce').a, null);
  }

  @Test()
  testReplace() {
    assert.deepStrictEqual(DataUtil.deepAssign({ a: [1, 2, 3] }, { a: [1, 2] }, 'replace').a, [1, 2]);
    // @ts-expect-error
    assert.deepStrictEqual(DataUtil.deepAssign({ a: [1, 2, 3] }, { a: undefined }, 'replace').a, undefined);
    assert.deepStrictEqual(DataUtil.deepAssign({ a: { b: 5, c: [1, 2, 3] } }, { a: { c: [1, 2] } }, 'replace').a, { b: 5, c: [1, 2] });
    // @ts-expect-error
    assert.deepStrictEqual(DataUtil.deepAssign({ a: { b: 5, c: [1, 2, 3] } }, { a: { b: undefined, c: [1, 2] } }, 'replace').a.c, [1, 2]);
    assert.deepStrictEqual(
      // @ts-expect-error
      DataUtil.deepAssign({ a: { b: 5, c: [1, 2, 3] } }, { a: { b: undefined, c: [1, 2] } }, 'replace').a.b,
      undefined
    );
  }

  @Test()
  verifyFunction() {
    async function test() {
      // Do nothing
    }

    assert.strictEqual(DataUtil.shallowClone(test), test);
  }

  @Test()
  verifyFalseBooleanOverride() {
    const data: { showTime: 's' | 'ms' | false } = {
      showTime: 's'
    };

    DataUtil.deepAssign(data, { showTime: false }, 'coerce');
    assert.strictEqual(data.showTime, 'false');
  }

  @Test()
  verifyFilterByKeys() {
    assert.deepStrictEqual(DataUtil.filterByKeys({ name: 'bob', age: 20 }, ['age']), { name: 'bob' });
    assert.deepStrictEqual(DataUtil.filterByKeys({ name: 'bob', age: 20 }, [/age/]), { name: 'bob' });
    assert.deepStrictEqual(DataUtil.filterByKeys({ name: 'bob', age: 20 }, [/Age/i]), { name: 'bob' });
    assert.deepStrictEqual(DataUtil.filterByKeys({ name: 'bob', age: 20 }, [/a/]), {});
    assert.deepStrictEqual(DataUtil.filterByKeys({ name: 'bob', age: 20 }, ['age', /name/]), {});
    assert.deepStrictEqual(DataUtil.filterByKeys({ name: 'bob', age: 20 }, ['age', /namE/]), { name: 'bob' });
    assert.deepStrictEqual(DataUtil.filterByKeys({ name: 'bob', age: 20, child: { age: 11, name: 'gob' } }, ['age', /namE/]), {
      name: 'bob',
      child: { name: 'gob' }
    });
    assert.deepStrictEqual(DataUtil.filterByKeys({ name: 'bob', age: 20, child: { age: 11, name: 'gob' } }, []), {
      name: 'bob',
      age: 20,
      child: { name: 'gob', age: 11 }
    });
  }

  @Test()
  verifySimple() {
    assert.ok(DataUtil.isSimpleValue(5));
    assert.ok(DataUtil.isSimpleValue(Number(5)));
    assert.ok(DataUtil.isSimpleValue(Boolean(5)));
    assert.ok(DataUtil.isSimpleValue(Function));
    assert.ok(DataUtil.isSimpleValue(() => {}));
    assert.ok(DataUtil.isSimpleValue(class {}));
    assert.notOk(DataUtil.isSimpleValue(new (class {})()));
  }

  @Test()
  testPrimitive() {
    for (const v of [1, '1', true, false, 0.0, /ab/g, new Date()]) {
      assert.ok(DataUtil.isPrimitive(v));
    }

    for (const v of [[], {}, () => {}, new (class {})(), null, undefined]) {
      assert.notOk(DataUtil.isPrimitive(v));
    }
  }

  @Test()
  verifyPrimitive() {
    assert.ok(DataUtil.isPrimitive(5));
    assert.ok(DataUtil.isPrimitive(new String('5')));
    assert.ok(DataUtil.isPrimitive(String('5')));
    assert.ok(DataUtil.isPrimitive('5'));
    assert.ok(DataUtil.isPrimitive(new Number(5)));
    assert.ok(DataUtil.isPrimitive(Number(5)));

    assert.ok(DataUtil.isPrimitive(false));
    assert.ok(DataUtil.isPrimitive(new Boolean('true')));
    assert.ok(DataUtil.isPrimitive(Boolean('false')));

    assert.ok(DataUtil.isPrimitive(new Date()));
    assert.ok(DataUtil.isPrimitive(/./));
    // biome-ignore lint/complexity/useRegexLiterals: Testing fully constructed vs literal Regexes
    assert.ok(DataUtil.isPrimitive(new RegExp('.')));
    assert.notOk(DataUtil.isPrimitive(Function));
    assert.notOk(DataUtil.isPrimitive(class {}));
    assert.notOk(DataUtil.isPrimitive(new (class {})()));
  }
}
