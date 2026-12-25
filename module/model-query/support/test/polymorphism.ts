import assert from 'node:assert/strict';

import { type ModelCrudSupport, NotFoundError } from '@travetto/model';
import { castTo } from '@travetto/runtime';
import { SkipUnless, Suite, Test } from '@travetto/test';

import { BaseModelSuite } from '@travetto/model/support/test/base.ts';
import { Doctor, Engineer, Firefighter, Worker } from '@travetto/model/support/test/polymorphism.ts';

import type { ModelQueryAggregateSupport } from '../../src/types/aggregate.ts';
import type { ModelQueryCrudSupport } from '../../src/types/crud.ts';
import type { ModelQueryFacetSupport } from '../../src/types/facet.ts';
import type { ModelQuerySupport } from '../../src/types/query.ts';
import type { ModelQuerySuggestSupport } from '../../src/types/suggest.ts';
import { ModelQueryAggregateUtil } from '../../src/util/aggregate.ts';
import { ModelQueryCrudUtil } from '../../src/util/crud.ts';
import { ModelQueryFacetUtil } from '../../src/util/facet.ts';
import { ModelQuerySuggestUtil } from '../../src/util/suggest.ts';

@Suite()
export abstract class ModelQueryPolymorphismSuite extends BaseModelSuite<ModelQuerySupport & ModelCrudSupport> {
  @Test()
  async testQuery() {
    const svc = await this.service;
    const [doc, doc2, fire, eng] = [
      Doctor.from({ name: 'bob', specialty: 'feet' }),
      Doctor.from({ name: 'nob', specialty: 'eyes' }),
      Firefighter.from({ name: 'rob', firehouse: 20 }),
      Engineer.from({ name: 'cob', major: 'oranges' })
    ];

    await this.saveAll(Worker, [doc, doc2, fire, eng]);

    assert.strictEqual((await svc.query(Worker, {})).length, 4);
    assert.strictEqual((await svc.query(Firefighter, {})).length, 1);
    assert.strictEqual((await svc.query(Doctor, {})).length, 2);
    assert.strictEqual((await svc.query(Engineer, {})).length, 1);

    assert.strictEqual(await svc.countByQuery(Worker, { where: { name: 'bob' } }), 1);
    assert.strictEqual(await svc.countByQuery(Doctor, { where: { name: 'bob' } }), 1);
    assert.strictEqual(await svc.countByQuery(Engineer, { where: { name: 'bob' } }), 0);

    assert((await svc.getByQuery(Worker, { where: { name: 'bob' } })) instanceof Doctor);
    await assert.rejects(() => svc.getByQuery(Firefighter, { where: { name: 'bob' } }), NotFoundError);
  }

  @Test()
  @SkipUnless(ModelQueryCrudUtil.isSupported)
  async testCrudQuery() {
    const svc: ModelQueryCrudSupport & ModelQuerySupport = castTo(await this.service);
    const [doc, doc2, fire, eng] = [
      Doctor.from({ name: 'bob', specialty: 'feet' }),
      Doctor.from({ name: 'nob', specialty: 'eyes' }),
      Firefighter.from({ name: 'rob', firehouse: 20 }),
      Engineer.from({ name: 'cob', major: 'oranges' })
    ];

    await this.saveAll(Worker, [doc, doc2, fire, eng]);
    assert.strictEqual(await this.getSize(Worker), 4);

    const c = await svc.updatePartialByQuery(Doctor, { where: { specialty: 'feet' } }, { specialty: 'eyes' });
    assert.strictEqual(c, 1);

    assert.strictEqual(await svc.countByQuery(Doctor, { where: { specialty: 'eyes' } }), 2);

    const removed = await svc.deleteByQuery(Worker, { where: { name: 'rob' } });

    assert.strictEqual(removed, 1);

    assert.strictEqual(await this.getSize(Worker), 3);
    assert.strictEqual(await this.getSize(Firefighter), 0);
  }

  @Test()
  @SkipUnless(ModelQuerySuggestUtil.isSupported)
  async testSuggestQuery() {
    const svc: ModelQuerySuggestSupport & ModelQuerySupport = castTo(await this.service);
    const [doc, doc2, fire, eng] = [
      Doctor.from({ name: 'bob', specialty: 'eyes' }),
      Doctor.from({ name: 'nob', specialty: 'eyes' }),
      Firefighter.from({ name: 'rob', firehouse: 20 }),
      Engineer.from({ name: 'cob', major: 'oranges' })
    ];

    await this.saveAll(Worker, [doc, doc2, fire, eng]);
    assert.strictEqual(await this.getSize(Worker), 4);

    assert.strictEqual((await svc.suggestByQuery(Worker, 'name', '')).length, 4);
    assert.strictEqual((await svc.suggestValuesByQuery(Worker, 'name', '')).length, 4);
    assert.strictEqual((await svc.suggestByQuery(Worker, 'name', 'r')).length, 1);
    assert((await svc.suggestByQuery(Worker, 'name', 'r'))[0] instanceof Firefighter);
    assert.strictEqual((await svc.suggestByQuery(Doctor, 'name', 'r')).length, 0);
    assert.strictEqual((await svc.suggestByQuery(Firefighter, 'name', 'r')).length, 1);

    assert.strictEqual((await svc.suggestValuesByQuery(Firefighter, 'name', 'r')).length, 1);
    assert.strictEqual((await svc.suggestValuesByQuery(Firefighter, 'name', 'r'))[0], 'rob');
  }

  @Test()
  @SkipUnless(ModelQueryFacetUtil.isSupported)
  async testFacetQuery() {
    const svc: ModelQueryFacetSupport & ModelQuerySupport = castTo(await this.service);
    const [doc, doc2, fire, eng] = [
      Doctor.from({ name: 'bob', specialty: 'eyes' }),
      Doctor.from({ name: 'nob', specialty: 'eyes' }),
      Firefighter.from({ name: 'rob', firehouse: 20 }),
      Engineer.from({ name: 'cob', major: 'oranges' })
    ];

    await this.saveAll(Worker, [doc, doc2, fire, eng]);
    assert.strictEqual(await this.getSize(Worker), 4);

    assert.strictEqual((await svc.facetByQuery(Worker, 'name')).length, 4);
    const docFacet = await svc.facetByQuery(Doctor, 'specialty');
    assert.deepStrictEqual(docFacet, [{ count: 2, key: 'eyes' }]);
  }

  @Test()
  @SkipUnless(ModelQueryAggregateUtil.isSupported)
  async testAggregateQuery() {
    const service: ModelQueryAggregateSupport & ModelQuerySupport = castTo(await this.service);
    const [doctorOne, doctorTwo, firefighterOne, firefighterTwo] = [
      Doctor.from({ name: 'bob', specialty: 'eyes' }),
      Doctor.from({ name: 'nob', specialty: 'eyes' }),
      Firefighter.from({ name: 'rob', firehouse: 20 }),
      Firefighter.from({ name: 'fob', firehouse: 30 })
    ];

    await this.saveAll(Worker, [doctorOne, doctorTwo, firefighterOne, firefighterTwo]);
    assert.strictEqual(await this.getSize(Worker), 4);

    const aggregate = await service.aggregateFieldByQuery(Firefighter, 'firehouse');
    assert.strictEqual(aggregate.count, 2);
    assert.strictEqual(aggregate.min, 20);
    assert.strictEqual(aggregate.max, 30);
    assert.strictEqual(aggregate.avg, 25);
    assert.strictEqual(aggregate.sum, 50);
  }
}
