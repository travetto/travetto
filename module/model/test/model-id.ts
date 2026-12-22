import assert from 'node:assert';

import { Model, ModelCrudUtil, type ModelId, ModelRegistryIndex, type OptionalId, type PartialWithId } from '@travetto/model';
import { Registry } from '@travetto/registry';
import { castTo } from '@travetto/runtime';
import { Generator, Schema, SchemaValidator, ValidationResultError } from '@travetto/schema';
import { Suite, Test } from '@travetto/test';

import { CustomIdModel } from '../support/test/crud.ts';

@Model('model-id-default')
class DefaultModel {
  id: ModelId;
  name: string;
}

@Model('model-id-custom-generator')
class CustomGeneratorModel {
  @Generator((): string => 'custom-id-value')
  identifier: ModelId;
  name: string;
}

@Model('model-id-subclass')
class SubclassCustomModel extends CustomGeneratorModel {
  extra: string;
}

@Model('model-id-auto-discovered')
class AutoDiscoveredIdModel {
  isbn: ModelId;
  title: string;
}

@Schema()
class InvalidMissingIdModel {
  name: string;
}

@Schema()
class PlainIdModel {
  id: string;
}

@Schema()
class BothIdsModel {
  id: string;
  customId: ModelId;
}

@Suite()
export class ModelIdSourceSuite {
  @Test('Verify ModelRegistryIndex integration for default model')
  async testDefaultModel(): Promise<void> {
    await Registry.init();
    const source = ModelRegistryIndex.get(DefaultModel).idSource;
    assert.strictEqual(source.field, 'id');
    assert.strictEqual(source.idField.name, 'id');
    assert.strictEqual(source.idField.class, DefaultModel);

    const generatedId = source.generator();
    assert.strictEqual(typeof generatedId, 'string');
    assert.strictEqual(generatedId.length, 32);

    const item: DefaultModel = { id: 'test-123', name: 'Sample' };
    assert.strictEqual(source.get(item), 'test-123');
    assert.strictEqual(source.get(item, { optional: true }), 'test-123');

    const emptyItem: OptionalId<DefaultModel> = { name: 'No Id' };
    assert.strictEqual(source.get(emptyItem, { optional: true }), undefined);
    assert.throws(() => source.get(emptyItem));

    source.set(emptyItem, 'assigned-id');
    assert.strictEqual(emptyItem.id, 'assigned-id');

    source.clear(emptyItem);
    assert.strictEqual(emptyItem.id, undefined);
  }

  @Test('Verify custom id field')
  async testCustomIdField(): Promise<void> {
    await Registry.init();
    const source = ModelRegistryIndex.get(CustomIdModel).idSource;
    assert.strictEqual(source.field, 'customId');

    const item: CustomIdModel = { customId: 'code-1', name: 'Item' };
    assert.strictEqual(source.get(item), 'code-1');
  }

  @Test('Verify custom generator')
  async testCustomGenerator(): Promise<void> {
    await Registry.init();
    const source = ModelRegistryIndex.get(CustomGeneratorModel).idSource;
    assert.strictEqual(source.field, 'identifier');
    assert.strictEqual(source.generator(), 'custom-id-value');
  }

  @Test('Verify auto-discovered ModelId field')
  async testAutoDiscoveredId(): Promise<void> {
    await Registry.init();
    const source = ModelRegistryIndex.get(AutoDiscoveredIdModel).idSource;
    assert.strictEqual(source.field, 'isbn');
    const generated = source.generator();
    assert.strictEqual(typeof generated, 'string');
    assert.strictEqual(generated.length, 32);
  }

  @Test('Verify OptionalId and PartialWithId type behavior')
  async testOptionalIdTypes(): Promise<void> {
    const optionalItem: OptionalId<AutoDiscoveredIdModel> = { title: 'Dune' };
    assert.strictEqual(optionalItem.title, 'Dune');
    const optionalWithIdItem: OptionalId<AutoDiscoveredIdModel> = { isbn: '978-0441013593', title: 'Dune' };
    assert.strictEqual(optionalWithIdItem.isbn, '978-0441013593');

    const partialItem: PartialWithId<AutoDiscoveredIdModel> = { isbn: '978-0441013593' };
    assert.strictEqual(partialItem.isbn, '978-0441013593');
  }

  @Test('Verify error thrown when model has no id field')
  async testMissingIdFieldThrows(): Promise<void> {
    const adapter = ModelRegistryIndex.getForRegister(InvalidMissingIdModel);
    adapter.register();
    assert.throws(() => adapter.finalize(), /primary identifier/);
  }

  @Test('Verify model with plain id: string succeeds')
  async testPlainIdSucceeds(): Promise<void> {
    const adapter = ModelRegistryIndex.getForRegister(PlainIdModel);
    adapter.register();
    adapter.finalize();
    const source = ModelRegistryIndex.get(PlainIdModel).idSource;
    assert.strictEqual(source.field, 'id');
    assert.strictEqual(typeof source.generator, 'function');
    assert.strictEqual(source.generator().length, 32);

    const emptyItem: OptionalId<PlainIdModel> = {};
    assert.strictEqual(emptyItem.id, undefined);
  }

  @Test('Verify ModelId takes precedence over plain id')
  async testModelIdPrecedence(): Promise<void> {
    const adapter = ModelRegistryIndex.getForRegister(BothIdsModel);
    adapter.register();
    adapter.finalize();
    const source = ModelRegistryIndex.get(BothIdsModel).idSource;
    assert.strictEqual(source.field, 'customId');
  }

  @Test('Verify schema validation with default uuid pattern and custom generator')
  async testSchemaValidation(): Promise<void> {
    await Registry.init();
    const validUuid = '0123456789abcdef0123456789abcdef';
    const validDefault = await SchemaValidator.validate(DefaultModel, { id: validUuid, name: 'Alice' });
    assert.strictEqual(validDefault.id, validUuid);

    // Direct validation without id rejects since id is required
    await assert.rejects(() => SchemaValidator.validate(DefaultModel, castTo({ name: 'Alice' })), ValidationResultError);

    // ModelCrudUtil generates id on preCreate
    const created = await ModelCrudUtil.preCreate(DefaultModel, castTo({ name: 'Alice' }));
    assert(created.id);

    const validCustom = await SchemaValidator.validate(CustomGeneratorModel, { identifier: 'custom-id-value', name: 'Bob' });
    assert.strictEqual(validCustom.identifier, 'custom-id-value');

    const validSubclass = await SchemaValidator.validate(SubclassCustomModel, {
      identifier: 'subclass-custom-id',
      name: 'Charlie',
      extra: 'detail'
    });
    assert.strictEqual(validSubclass.identifier, 'subclass-custom-id');
    assert.strictEqual(ModelRegistryIndex.get(SubclassCustomModel).idSource.generator(), 'custom-id-value');
  }
}
