import { Registry } from '@travetto/registry';
import { isClass } from '@travetto/runtime';
import { Schema, SchemaRegistryIndex, SchemaValidator } from '@travetto/schema';
import { assert, BeforeAll, Suite, Test } from '@travetto/test';

@Schema()
export class OptionalAsUnion {
  name: string;
  alias: string | undefined;
}

@Schema()
class WithEmptyObject {
  empty: {} = {};
}

@Schema()
class SingleField {
  single: { field?: 20 } = {};
}

@Suite()
class EdgeCases {
  @BeforeAll()
  async init() {
    await Registry.init();
  }

  @Test()
  async testOptionalUnion() {
    const data = OptionalAsUnion.from({
      name: 'bob',
      alias: 'bob'
    });

    assert.strictEqual((await SchemaValidator.validate(OptionalAsUnion, data)).alias, 'bob');

    const data2 = OptionalAsUnion.from({
      name: undefined,
      alias: 'bob'
    });

    await assert.rejects(() => SchemaValidator.validate(OptionalAsUnion, data2));

    const data3 = OptionalAsUnion.from({
      name: 'bob',
      alias: undefined
    });

    assert.strictEqual((await SchemaValidator.validate(OptionalAsUnion, data3)).alias, undefined);

    const data4 = OptionalAsUnion.from({
      name: 'bob'
    });

    assert.strictEqual((await SchemaValidator.validate(OptionalAsUnion, data4)).alias, undefined);
  }

  @Test()
  async testEmpty() {
    const fields = SchemaRegistryIndex.get(WithEmptyObject).getFields();
    assert.exists(fields);
    assert.hasProperty(fields, 'empty');
    assert.strictEqual(fields.empty.type, Object);
  }

  @Test()
  async testSingle() {
    const fields = SchemaRegistryIndex.get(SingleField).getFields();
    assert.exists(fields);
    assert.hasProperty(fields, 'single');
    assert.ok(isClass(fields.single.type));
    assert.notStrictEqual(fields.single.type, Object);
    assert.strictEqual(SchemaRegistryIndex.get(fields.single.type).getFields().field.type, Number);
  }
}
