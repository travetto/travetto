import assert from 'node:assert/strict';
import timers from 'node:timers/promises';

import { DependencyRegistryIndex } from '@travetto/di';
import {
  ExistsError,
  Model,
  type ModelCrudSupport,
  type ModelId,
  ModelRegistryIndex,
  NotFoundError,
  PersistValue,
  PrePersist
} from '@travetto/model';
import { castTo } from '@travetto/runtime';
import { Generator, Match, Precision, Required, Schema, Text, ValidationResultError } from '@travetto/schema';
import { SkipUnless, Suite, Test } from '@travetto/test';

import { BaseModelSuite } from './base.ts';

@Model('crud-custom-id')
export class CustomIdModel {
  customId: ModelId;
  name: string;
}

let skuSequence = 0;

@Model('crud-sku')
export class SkuModel {
  @Generator(() => `SKU-${++skuSequence}`)
  @Match(/^SKU-\d+$/)
  sku: ModelId;
  title: string;
}

@Schema()
class Address {
  @Text() street1: string;
  @Text() street2?: string;
}

@Model('crud-person')
class Person {
  id: string;
  @Text() name: string;
  @Precision(3, 0)
  age: number;
  gender: 'm' | 'f';
  address: Address;
}

@Model()
class Simple {
  id: string;
  name: string;
}

@Schema()
class SimpleItem {
  name: string;
}

@Model()
class SimpleList {
  id: string;
  names: string[];
  simples?: SimpleItem[];
}

@Model()
@PrePersist(item => {
  item.name = `${item.name}-suffix`;
})
class User2 {
  id: string;
  address?: Address;
  name: string;
}

@Model()
class Dated {
  id: string;

  value?: string;

  @PersistValue(v => v ?? new Date(), 'full')
  @Required(false)
  createdDate: Date;

  @PersistValue(v => new Date())
  @Required(false)
  updatedDate: Date;
}

@Model()
class BigIntModel {
  id: string;
  largeNumber: bigint;
  optionalBigInt?: bigint;
}

@Suite()
export abstract class ModelCrudSuite extends BaseModelSuite<ModelCrudSupport> {
  indexLimitSkew = 0;

  @Test('save it')
  async save() {
    const service = await this.service;
    const people = [1, 2, 3, 8].map(x =>
      Person.from({
        name: 'Bob',
        age: 20 + x,
        gender: 'm',
        address: {
          street1: 'a',
          ...(x === 1 ? { street2: 'b' } : {})
        }
      })
    );
    await this.saveAll(Person, people);
    const single = await service.get(Person, people[2].id);
    assert.notStrictEqual(single, undefined);
    assert.strictEqual(single.age, 23);

    await assert.rejects(async () => {
      await service.get(Person, 'randomId');
    }, NotFoundError);
  }

  @Test('Verify update')
  async testUpdate() {
    const service = await this.service;
    const o = await service.create(Simple, Simple.from({ name: 'bob' }));
    o.name = 'roger';
    const b = await service.update(Simple, o);
    const id = b.id;

    const z = await service.get(Simple, id);

    assert.strictEqual(z.name, 'roger');
  }

  @Test('Verify partial update with field removal')
  async testPartialUpdate() {
    const service = await this.service;
    const o = await service.create(
      Person,
      Person.from({
        name: 'bob',
        age: 20,
        gender: 'm',
        address: {
          street1: 'road',
          street2: 'roader'
        }
      })
    );
    assert(o.id);
    assert.strictEqual(o.name, 'bob');

    const o2 = await service.updatePartial(Person, {
      id: o.id,
      name: 'oscar'
    });

    assert.strictEqual(o2.name, 'oscar');
    assert.strictEqual(o2.age, 20);
    assert.strictEqual(o2.address.street2, 'roader');

    await service.updatePartial(Person, {
      id: o2.id,
      gender: 'f',
      address: {
        street1: 'changed\n'
      }
    });

    const o3 = await service.get(Person, o.id);

    assert.strictEqual(o3.name, 'oscar');
    assert.strictEqual(o3.age, 20);
    assert.strictEqual(o3.gender, 'f');
    assert.strictEqual(o3.address.street1, 'changed\n');
    assert.isNotOk('street2' in o3.address);
  }

  @Test('Verify update partial on missing item fails')
  async testMissingUpdatePartial() {
    const service = await this.service;
    await assert.rejects(() => service.updatePartial(User2, { id: '-1', name: 'bob' }), NotFoundError);
  }

  @Test('Verify update without id fails validation')
  async testUpdateWithoutIdFails() {
    const service = await this.service;
    await assert.rejects(() => service.update(Simple, castTo(Simple.from({ name: 'bob' }))), ValidationResultError);
    await assert.rejects(() => service.updatePartial(Simple, castTo({ name: 'bob' })), ValidationResultError);
  }

  @Test('Verify update and delete on missing item fails with NotFoundError')
  async testMissingItemFails() {
    const service = await this.service;
    const nonExistentId = ModelRegistryIndex.get(CustomIdModel).idSource.generator();
    await assert.rejects(() => service.update(Simple, Simple.from({ id: nonExistentId, name: 'bob' })), NotFoundError);
    await assert.rejects(() => service.updatePartial(Simple, { id: nonExistentId, name: 'bob' }), NotFoundError);
    await assert.rejects(() => service.delete(Simple, nonExistentId), NotFoundError);
  }

  @Test('Verify create with duplicate id fails with ExistsError')
  async testDuplicateCreateFails() {
    const service = await this.service;
    const created = await service.create(Simple, Simple.from({ name: 'bob' }));
    await assert.rejects(() => service.create(Simple, Simple.from({ id: created.id, name: 'bob2' })), ExistsError);
  }

  @Test('Verify partial update with field removal and lists')
  async testPartialUpdateList() {
    const service = await this.service;
    const o = await service.create(
      SimpleList,
      SimpleList.from({
        names: ['a', 'b', 'c'],
        simples: [
          {
            name: 'a'
          },
          {
            name: 'b'
          },
          {
            name: 'c'
          }
        ]
      })
    );

    const o2 = await service.updatePartial(SimpleList, {
      id: o.id,
      names: ['a', 'd'],
      simples: [{ name: 'd' }]
    });

    assert.deepStrictEqual(o2.names, ['a', 'd']);
    assert.deepStrictEqual(o2.simples, [SimpleItem.from({ name: 'd' })]);
  }

  @Test('Verify partial update with field removal and lists')
  async testBlankPartialUpdate() {
    const service = await this.service;
    const o = await service.create(
      User2,
      User2.from({
        name: 'bob'
      })
    );

    assert.strictEqual(o.address, undefined);
    assert.strictEqual(o.name, 'bob-suffix');

    await service.updatePartial(User2, {
      id: o.id,
      address: {
        street1: 'blue'
      }
    });

    const o3 = await service.get(User2, o.id);

    assert(o3.address);
    assert.strictEqual(o3.address.street1, 'blue');
    assert.strictEqual(o3.address.street2, undefined);
  }

  @Test('verify dates')
  async testDates() {
    const service = await this.service;
    const result = await service.create(Dated, Dated.from({ createdDate: new Date() }));

    assert.instanceOf(result.createdDate, Date);
  }

  @Test('verify pre-persist on create/update')
  async testPrePersist() {
    const service = await this.service;
    const result = await service.create(Dated, Dated.from({}));
    const created = result.createdDate;
    assert.instanceOf(result.createdDate, Date);
    assert.instanceOf(result.updatedDate, Date);

    await timers.setTimeout(100);

    const final = await service.updatePartial(Dated, { id: result.id, value: 'random' });
    assert.instanceOf(final.createdDate, Date);
    assert.strictEqual(final.createdDate.getTime(), created?.getTime());
    assert.instanceOf(final.updatedDate, Date);
    assert.isBelow(final.createdDate.getTime(), final.updatedDate?.getTime());
  }

  @Test('verify list')
  async list() {
    const people = [1, 2, 3].map(x =>
      Person.from({
        name: 'Bob',
        age: 20 + x,
        gender: 'm',
        address: {
          street1: 'a',
          ...(x === 1 ? { street2: 'b' } : {})
        }
      })
    );
    await this.saveAll(Person, people);

    const found = (await this.listAll(Person)).toSorted((a, b) => a.age - b.age);

    assert.strictEqual(found[0].age, people[0].age);
    assert.strictEqual(found[1].age, people[1].age);
    assert.strictEqual(found[2].age, people[2].age);
  }

  @Test('verify list abort signal')
  async listAbortSignal() {
    const service = await this.service;

    await this.saveAll(
      Person,
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(x =>
        Person.from({
          name: 'Bob',
          age: 20 + x,
          gender: 'm',
          address: {
            street1: 'a',
            ...(x === 1 ? { street2: 'b' } : {})
          }
        })
      )
    );

    const controller = new AbortController();
    const found: Person[] = [];

    for await (const item of service.list(Person, { abort: controller.signal, batchSizeHint: 1 })) {
      found.push(item);
      controller.abort();
      await timers.setTimeout(10);
    }

    if (this.indexLimitSkew) {
      assert(found.length > 0 && found.length < this.indexLimitSkew);
    } else {
      assert.strictEqual(found.length, 1);
    }
  }

  @Test('save it')
  async verifyRaw() {
    const service = await this.service;

    const people = await Promise.all(
      [1, 2, 3, 8].map((x, i) =>
        service[i % 2 === 0 ? 'upsert' : 'create'](Person, {
          name: 'Bob',
          age: 20 + x,
          gender: 'm',
          address: {
            street1: 'a',
            ...(x === 1 ? { street2: 'b' } : {})
          }
        })
      )
    );

    const single = await service.get(Person, people[2].id);
    assert.notStrictEqual(single, undefined);
    assert.strictEqual(single.age, 23);
  }

  @Test('Verify update')
  async testRawUpdate() {
    const service = await this.service;
    const o = await service.create(Simple, { name: 'bob' });
    const b = await service.update(Simple, { id: o.id, name: 'roger' });
    const id = b.id;

    const z = await service.get(Simple, id);

    assert.strictEqual(z.name, 'roger');
  }

  @Test('Verify partial update with field removal')
  async testRawPartialUpdate() {
    const service = await this.service;
    const o = await service.create(Person, {
      name: 'bob',
      age: 20,
      gender: 'm',
      address: {
        street1: 'road',
        street2: 'roader'
      }
    });
    assert(o.id);
    assert.strictEqual(o.name, 'bob');

    const o2 = await service.updatePartial(Person, {
      id: o.id,
      name: 'oscar'
    });

    assert.strictEqual(o2.name, 'oscar');
    assert.strictEqual(o2.age, 20);
    assert.strictEqual(o2.address.street2, 'roader');
  }

  @Test('Verify nested list in partial update')
  async testPartialUpdateOnLists() {
    const service = await this.service;
    const o = await service.create(SimpleList, {
      names: ['rob', 'tom'],
      simples: [{ name: 'roger' }, { name: 'dodger' }]
    });
    assert.strictEqual(o.names.length, 2);
    assert(o.simples);
    assert.strictEqual(o.simples.length, 2);

    const o2 = await service.updatePartial(SimpleList, {
      id: o.id,
      names: ['dawn'],
      simples: [{ name: 'jim' }]
    });

    assert.strictEqual(o2.names.length, 1);
    assert(o2.simples);
    assert.strictEqual(o2.simples.length, 1);
  }

  @Test('Verify bigint storage and retrieval')
  async testBigIntReadWrite() {
    const service = await this.service;

    // Create with bigint values
    const created = await service.create(
      BigIntModel,
      BigIntModel.from({
        largeNumber: 9007199254740991n, // Number.MAX_SAFE_INTEGER as bigint
        optionalBigInt: 1234567890123456789n
      })
    );

    assert(created.id);
    assert.strictEqual(created.largeNumber, 9007199254740991n);
    assert.strictEqual(created.optionalBigInt, 1234567890123456789n);

    // Retrieve and verify
    const retrieved = await service.get(BigIntModel, created.id);
    assert.strictEqual(retrieved.largeNumber, 9007199254740991n);
    assert.strictEqual(retrieved.optionalBigInt, 1234567890123456789n);

    // Update with new bigint value
    const updated = await service.update(
      BigIntModel,
      BigIntModel.from({
        id: created.id,
        largeNumber: 18014398509481982n,
        optionalBigInt: undefined
      })
    );

    assert.strictEqual(updated.largeNumber, 18014398509481982n);
    assert.strictEqual(updated.optionalBigInt, undefined);

    // Verify update persisted
    const final = await service.get(BigIntModel, created.id);
    assert.strictEqual(final.largeNumber, 18014398509481982n);
    assert.isNotOk(final.optionalBigInt);
  }

  @Test('Verify custom id field name with default UUID generation')
  async testCustomIdField() {
    const service = await this.service;
    const created = await service.create(CustomIdModel, CustomIdModel.from({ name: 'custom-id-test' }));

    assert(created.customId);
    assert.strictEqual(created.name, 'custom-id-test');

    const retrieved = await service.get(CustomIdModel, created.customId);
    assert.strictEqual(retrieved.customId, created.customId);
    assert.strictEqual(retrieved.name, 'custom-id-test');

    const updated = await service.updatePartial(CustomIdModel, {
      customId: created.customId,
      name: 'updated-custom-id-test'
    });
    assert.strictEqual(updated.name, 'updated-custom-id-test');

    const retrievedUpdated = await service.get(CustomIdModel, created.customId);
    assert.strictEqual(retrievedUpdated.name, 'updated-custom-id-test');

    await service.delete(CustomIdModel, created.customId);
    await assert.rejects(() => service.get(CustomIdModel, created.customId), NotFoundError);

    // Fails on update without id
    await assert.rejects(() => service.update(CustomIdModel, CustomIdModel.from({ name: 'no-id' })), ValidationResultError);

    // Fails on updatePartial without id
    await assert.rejects(() => service.updatePartial(CustomIdModel, castTo({ name: 'no-id' })), ValidationResultError);
  }

  @Test('Verify custom id generator function and match validation')
  async testCustomIdGenerator() {
    const service = await this.service;
    const created = await service.create(SkuModel, SkuModel.from({ title: 'Item 1' }));

    assert(created.sku);
    assert.match(created.sku, /^SKU-\d+$/);
    assert.strictEqual(created.title, 'Item 1');

    const retrieved = await service.get(SkuModel, created.sku);
    assert.strictEqual(retrieved.sku, created.sku);
    assert.strictEqual(retrieved.title, 'Item 1');

    await service.delete(SkuModel, created.sku);
    await assert.rejects(() => service.get(SkuModel, created.sku), NotFoundError);
  }

  @SkipUnless(async (self: ModelCrudSuite) => {
    const config = await DependencyRegistryIndex.getInstance(self.configClass);
    return 'readBeforeUpdate' in config && config.readBeforeUpdate === true;
  })
  @Test('Verify update creates when readBeforeUpdate is false')
  async testUpdateWithoutReadBeforeUpdate() {
    const service = await this.service;
    const config = await DependencyRegistryIndex.getInstance(this.configClass);
    try {
      config.readBeforeUpdate = false;
      const nonExistentId = ModelRegistryIndex.get(CustomIdModel).idSource.generator();
      const result = await service.update(CustomIdModel, CustomIdModel.from({ customId: nonExistentId, name: 'bob' }));
      assert.strictEqual(result.customId, nonExistentId);
      const fetched = await service.get(CustomIdModel, nonExistentId);
      assert.strictEqual(fetched.name, 'bob');
    } finally {
      config.readBeforeUpdate = true;
    }
  }
}
