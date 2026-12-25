import { Registry } from '@travetto/registry';
import { castTo, RuntimeError } from '@travetto/runtime';
import { BindUtil, SchemaValidator } from '@travetto/schema';
import { assert, BeforeAll, Suite, Test } from '@travetto/test';

import { Address } from './models/address.ts';
import { Accessors, BasePoly, Count, Person, Poly1, Poly2, RegexSimple, Response, SuperAddress } from './models/binding.ts';

@Suite('Data Binding')
class DataBinding {
  @BeforeAll()
  async init() {
    await Registry.init();
  }

  @Test('Validate bind')
  validateBind() {
    const person = Person.from({
      name: 'Test',
      age: 19.99978,
      // dob: '2018-01-01',
      // @ts-ignore
      dob: 1514764800000,
      address: {
        street1: '1234 Fun',
        street2: 'Unit 20'
      },
      counts: [
        { area: 'A', value: 20.55555 },
        { area: 'B', value: 30 }
      ]
    });

    assert.strictEqual(person.age, 19);
    assert.instanceOf(person.address, Address);
    assert.instanceOf(person.dob, Date);
    assert.strictEqual(person.dob.toISOString(), '2018-01-01T00:00:00.000Z');
    assert.strictEqual(person.address.street1, '1234 Fun');
    assert.hasSize(person.counts, 2);
    assert.instanceOf(person.counts[0], Count);
    assert.strictEqual(person.counts[0].value, 20.55555);
  }

  @Test('Validate Object')
  validateObject() {
    const response = Response.from({
      questionId: '20',
      answer: ['a', 'd']
    });
    assert.strictEqual(response.questionId, '20');
    assert.ok(!!response.answer);
    assert.deepStrictEqual(response.answer, ['a', 'd']);
  }

  @Test('Should handle inheritance')
  validateInheritance() {
    const address = SuperAddress.from({
      street1: 'a',
      street2: 'b',
      unit: '20'
    });
    assert.strictEqual(address.unit, '20');
  }

  @Test('Should handle aliases')
  validateAliases() {
    const response = Response.from(
      castTo({
        correct: true,
        status: 'orange',
        valid: 'true'
      })
    );

    console.log('Response', { ...response });

    assert.ok(response.valid);
  }

  @Test('Should handle aliases')
  validateExpand() {
    assert.deepStrictEqual(BindUtil.expandPaths({ 'a.b.c[]': 20 }), { a: { b: { c: [20] } } });
    assert.deepStrictEqual(BindUtil.expandPaths({ 'a.d[0].c': 20 }), { a: { d: [{ c: 20 }] } });
  }

  @Test('Should handle nulls in arrays')
  validateNullArrays() {
    const p = Person.from({
      counts: [
        {
          area: 'a',
          value: 5
        },
        null,
        {
          area: 'b',
          value: 6
        }
      ]
    });

    assert.exists(p.counts);
    assert.hasSize(p.counts, 3);
    assert.instanceOf(p.counts[0], Count);
    assert.strictEqual(p.counts[1], null);
    assert.instanceOf(p.counts[2], Count);
  }

  @Test('Should handle polymorphic structure')
  validatePolymorphism() {
    const items: BasePoly[] = [
      {
        type: 'poly1',
        name: 'bob',
        names: ['1', '2', '3'],
        age: 30
      },
      {
        type: 'poly2',
        name: 'bob',
        names: ['1', '2', '3'],
        age: 30
      }
    ].map(v => BasePoly.from(v));

    assert.exists(items);
    assert.hasSize(items, 2);
    assert.instanceOf(items[0], Poly1);
    assert.strictEqual(items[0].type, 'poly1');
    assert.doesNotHaveProperty(items[0], 'names');
    assert.instanceOf(items[1], Poly2);
    assert.strictEqual(items[1].type, 'poly2');
    assert.doesNotHaveProperty(items[1], 'name');
    assert.typeOf(items[1].age, 'string');
  }

  @Test('Should handle invalid-polymorphic structure')
  validateInvalidPolymorphism() {
    assert.throws(
      () =>
        Poly2.from({
          type: 'poly1',
          names: ['1', '2', '3']
        }),
      RuntimeError
    );
  }

  @Test('should handle regex fields')
  validateRegexFields() {
    const item = {
      regex: '/helloWorld/i'
    };

    const simple = BindUtil.bindSchema(RegexSimple, item);

    assert.instanceOf(simple.regex, RegExp);
    assert.strictEqual(simple.regex.source, 'helloWorld');
    assert.ok(simple.regex.ignoreCase);
    assert.notOk(simple.regex.global);
    assert.notOk(simple.regex.dotAll);

    const item2 = {
      regex: 'helloWorld'
    };

    const simple2 = BindUtil.bindSchema(RegexSimple, item2);

    assert.instanceOf(simple2.regex, RegExp);
    assert.strictEqual(simple2.regex.source, 'helloWorld');
    assert.notOk(simple2.regex.ignoreCase);
    assert.notOk(simple2.regex.global);
    assert.notOk(simple2.regex.dotAll);

    const item3 = {
      regex: '/helloWorld'
    };

    const simple3 = BindUtil.bindSchema(RegexSimple, item3);

    assert.instanceOf(simple3.regex, RegExp);
    assert.strictEqual(simple3.regex.source, '\\/helloWorld');
    assert.notOk(simple3.regex.ignoreCase);
    assert.notOk(simple3.regex.global);
    assert.notOk(simple3.regex.dotAll);
  }

  @Test()
  async validateNullOrUndefined() {
    const simple = BindUtil.bindSchema(Address, {
      street1: undefined
    });
    assert.hasProperty(simple, 'street1');
    assert.strictEqual(simple.street1, undefined);

    const simple2 = BindUtil.bindSchema(Address, {
      street1: null
    });
    assert.hasProperty(simple2, 'street1');
    assert.strictEqual(simple2.street1, null);

    const simple3 = Address.from({
      // @ts-expect-error
      street1: null,
      street2: undefined
    });

    assert.hasProperty(simple3, 'street1');
    assert.strictEqual(simple3.street1, null);

    assert.hasProperty(simple3, 'street2');
    assert.strictEqual(simple3.street2, undefined);
  }

  @Test()
  async validateRealWorld() {
    assert.deepStrictEqual(
      BindUtil.expandPaths({
        'children[0].age': 20
      }),
      {
        children: [{ age: 20 }]
      }
    );
  }

  @Test()
  async validateEmptyBind() {
    assert.deepStrictEqual(
      BindUtil.flattenPaths({
        children: [{ age: '' }]
      }),
      { 'children[0].age': '' }
    );

    assert.deepStrictEqual(BindUtil.expandPaths({ 'children[0].age': undefined }), {
      children: [{ age: undefined }]
    });
  }

  @Test()
  async validateArrayMixedBind() {
    assert.deepStrictEqual(
      BindUtil.expandPaths({
        'children[0]': 1,
        'children[1]': 2,
        'children[2]': 3
      }),
      {
        children: [1, 2, 3]
      }
    );
  }

  @Test('Validate bind')
  async validatePrimitiveBindToObject() {
    const person = Person.from({
      name: 'Test',
      // @ts-ignore
      address: 'test'
    });

    assert.instanceOf(person.address, Address);

    await assert.rejects(() => SchemaValidator.validate(Person, person), /Validation/);
  }

  @Test('Validate accessors')
  async validateAccessors() {
    const acc = Accessors.from({
      age: 20,
      area: 'green'
    });

    assert.strictEqual(acc.area, 'green');
    assert.strictEqual(acc.age, 5);
  }

  @Test('Validate serialize accessors')
  async validateAccessorSerialization() {
    const acc = Accessors.from({
      age: 20,
      area: 'green'
    });

    const cloned = structuredClone(acc);
    assert.strictEqual(cloned.age, 5);
    assert.strictEqual(cloned.area, 'green');
  }
}
