import assert from 'node:assert/strict';
import timers from 'node:timers/promises';

import { Model, type ModelCrudSupport, NotFoundError, PersistValue, SubTypeNotSupportedError } from '@travetto/model';
import { castTo } from '@travetto/runtime';
import { DiscriminatorField, Schema, Text, TypeMismatchError } from '@travetto/schema';
import { Suite, Test } from '@travetto/test';

import { ExistsError } from '../../src/error/exists.ts';
import { BaseModelSuite } from './base.ts';

@Schema()
@Model()
export abstract class Worker {
  id: string;
  @DiscriminatorField()
  _type: string;
  @Text()
  name: string;
  age?: number;

  @PersistValue(() => new Date())
  updatedDate?: Date;
}

@Model()
export class Doctor extends Worker {
  specialty: string;
}

@Model()
export class Firefighter extends Worker {
  firehouse: number;
}

@Model()
export class Engineer extends Worker {
  major: string;
}

@Suite()
export abstract class ModelPolymorphismSuite extends BaseModelSuite<ModelCrudSupport> {
  @Test('Polymorphic create and find')
  async polymorphicCreateAndFind() {
    const service = await this.service;
    const people = [
      Doctor.from({ name: 'bob', specialty: 'feet' }),
      Firefighter.from({ name: 'rob', firehouse: 20 }),
      Engineer.from({ name: 'cob', major: 'oranges' })
    ];
    await this.saveAll(Worker, people);
    const [doc, fire, eng] = people;

    assert.instanceOf(doc, Doctor);
    assert.notStrictEqual(doc.updatedDate, undefined);

    await assert.rejects(() => service.get(Engineer, doc.id), NotFoundError);

    assert.instanceOf(doc, Doctor);
    assert.instanceOf(fire, Firefighter);
    assert.instanceOf(eng, Engineer);

    const doc2 = await service.get(Worker, doc.id);
    assert.instanceOf(doc2, Doctor);
    const fire2 = await service.get(Worker, fire.id);
    assert.instanceOf(fire2, Firefighter);

    const all = await this.listAll(Worker);
    assert.strictEqual(all.length, 3);

    const doc3 = all.find(x => x instanceof Doctor);
    assert.instanceOf(doc3, Doctor);
    assert.strictEqual(doc3.specialty, 'feet');
    assert.strictEqual(doc3.name, 'bob');

    const fire3 = all.find(x => x instanceof Firefighter);
    assert.instanceOf(fire3, Firefighter);
    assert.strictEqual(fire3.firehouse, 20);
    assert.strictEqual(fire3.name, 'rob');

    const eng3 = all.find(x => x instanceof Engineer);
    assert.instanceOf(eng3, Engineer);
    assert.strictEqual(eng3.major, 'oranges');
    assert.strictEqual(eng3.name, 'cob');

    const engineers = await this.listAll(Engineer);
    assert.strictEqual(engineers.length, 1);

    await service.create(
      Engineer,
      Engineer.from({
        major: 'foodService',
        name: 'bob2'
      })
    );

    const all2 = await this.listAll(Worker);
    assert.strictEqual(all2.length, 4);

    const engineers2 = await this.listAll(Engineer);
    assert.strictEqual(engineers2.length, 2);
  }

  @Test('Polymorphic upsert and delete')
  async polymorphicUpsertAndDelete() {
    const service = await this.service;
    const [doc, fire, eng] = [
      Doctor.from({ name: 'bob', specialty: 'feet' }),
      Firefighter.from({ name: 'rob', firehouse: 20 }),
      Engineer.from({ name: 'cob', major: 'oranges' })
    ];

    await this.saveAll(Worker, [doc, fire, eng]);

    assert.instanceOf(await service.get(Worker, doc.id), Doctor);
    assert.instanceOf(await service.get(Worker, fire.id), Firefighter);

    const update = new Date();

    await assert.rejects(
      () =>
        service.upsert(
          Doctor,
          Doctor.from({
            id: fire.id,
            name: 'gob',
            specialty: 'eyes'
          })
        ),
      e => e instanceof SubTypeNotSupportedError || e instanceof ExistsError
    );

    await assert.rejects(
      () => service.update(Engineer, castTo(Doctor.from({ ...doc }))),
      e => e instanceof NotFoundError || e instanceof SubTypeNotSupportedError || e instanceof TypeMismatchError
    );
    await timers.setTimeout(15);

    try {
      const result = await service.upsert(
        Doctor,
        Doctor.from({
          id: doc.id,
          name: 'gob',
          specialty: 'eyes'
        })
      );

      assert(result.updatedDate!.getTime() > update.getTime());
    } catch (err) {
      assert.instanceOf(err, SubTypeNotSupportedError);
    }

    const resAlt = await service.upsert(
      Worker,
      Doctor.from({
        id: doc.id,
        name: 'gob',
        specialty: 'eyes'
      })
    );

    assert(resAlt.updatedDate!.getTime() > update.getTime());

    // Delete by wrong class
    await assert.rejects(
      () => service.delete(Doctor, fire.id),
      e => e instanceof SubTypeNotSupportedError || e instanceof NotFoundError
    );

    // Delete by base class
    await service.delete(Worker, fire.id);

    await assert.rejects(() => service.delete(Worker, fire.id), NotFoundError);

    // Delete by any subtype when id is missing
    await assert.rejects(
      () => service.delete(Firefighter, doc.id),
      e => e instanceof SubTypeNotSupportedError || e instanceof NotFoundError
    );
  }
}
