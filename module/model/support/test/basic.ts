import assert from 'node:assert/strict';

import {
  Model,
  type ModelCrudSupport,
  ModelCrudUtil,
  ModelRegistryIndex,
  ModelStorageUtil,
  NotFoundError,
  TransientField
} from '@travetto/model';
import { SchemaRegistryIndex } from '@travetto/schema';
import { Suite, Test } from '@travetto/test';

import { BaseModelSuite } from './base.ts';

@Model('computed_person')
class ComputedPerson {
  id: string;
  name: string;
  @TransientField()
  get nameUpper(): string {
    return this.name.toUpperCase();
  }
  @TransientField()
  ignoredField?: string;
}

@Model('basic_person')
class Person {
  id: string;
  name: string;
  age: number;
  gender: 'm' | 'f';
}

@Model('basic_person_temp')
export class TempPerson {
  id: string;
}

@Suite()
export abstract class ModelBasicSuite extends BaseModelSuite<ModelCrudSupport> {
  @Test('create, read, delete')
  async create() {
    const service = await this.service;

    const person = await service.create(
      Person,
      Person.from({
        name: 'Bob',
        age: 25,
        gender: 'm'
      })
    );

    const single = await service.get(Person, person.id);
    assert.notStrictEqual(single, undefined);
    assert.strictEqual(single.age, 25);

    await assert.rejects(async () => {
      await service.get(Person, 'randomId');
    }, NotFoundError);

    await service.delete(Person, person.id);

    await assert.rejects(async () => {
      await service.get(Person, person.id);
    }, NotFoundError);
  }

  @Test('create, read, delete')
  async createRaw() {
    const service = await this.service;

    const { id } = await service.create(Person, {
      name: 'Bob',
      age: 25,
      gender: 'm'
    });

    const single = await service.get(Person, id);
    assert.notStrictEqual(single, undefined);
    assert.strictEqual(single.age, 25);
  }

  @Test('Should not persist computed properties')
  async testComputed() {
    const service = await this.service;
    const created = await service.create(
      ComputedPerson,
      ComputedPerson.from({
        name: 'Bob',
        ignoredField: 'secret'
      })
    );

    const retrieved = await service.get(ComputedPerson, created.id);
    assert.strictEqual(retrieved.nameUpper, 'BOB');

    // Verify it wasn't saved in the database holistically:
    // When we fetch the document, the database driver retrieves a raw object and maps it.
    // If the database stored 'nameUpper', trying to map it would set it on the retrieved instance.
    // Since nameUpper is a getter-only property on the instance, we can verify that the persistence
    // preparation (prePersist) recursively stripped the getter property from the stored object.
    const instance = ComputedPerson.from({ id: created.id, name: 'Bob', ignoredField: 'secret' });
    assert.ok(Object.hasOwn(instance, 'nameUpper'));
    assert.strictEqual(instance.ignoredField, 'secret');

    const prepared = await ModelCrudUtil.prePersist(ComputedPerson, instance, 'all');
    assert.strictEqual(prepared.nameUpper, undefined);
    assert.strictEqual(prepared.ignoredField, undefined);
  }

  @Test('deleteModel should not fail when underlying storage item is not found')
  async testDeleteModelNotExists() {
    const service = await this.service;
    if (ModelStorageUtil.isSupported(service)) {
      await service.deleteModel(TempPerson);
      // Run it again now that the storage item is definitely deleted/not found
      await service.deleteModel(TempPerson);
      if (service.upsertModel) {
        await service.upsertModel(TempPerson);
      }
    }
  }

  @Test('deleteStorage should not fail when underlying storage is not found')
  async testDeleteStorageNotExists() {
    const service = await this.service;
    if (ModelStorageUtil.isSupported(service)) {
      await service.deleteStorage();
      // Run it again now that storage has been deleted
      await service.deleteStorage();
      await service.createStorage();
      if (service.upsertModel) {
        for (const modelClass of ModelRegistryIndex.getClasses().filter(model => model === SchemaRegistryIndex.getBaseClass(model))) {
          await service.upsertModel(modelClass);
        }
      }
    }
  }
}
