import assert from 'node:assert/strict';

import type { ModelCrudSupport } from '@travetto/model';
import { Suite, Test } from '@travetto/test';

import { BaseModelSuite } from '@travetto/model/support/test/base.ts';

import type { DateFieldAggregateResult, ModelQueryAggregateSupport, NumberFieldAggregateResult } from '../../src/types/aggregate.ts';
import { Aged, BigIntModel, MultiFieldModel, Person } from './model.ts';

@Suite()
export abstract class ModelQueryAggregateSuite extends BaseModelSuite<ModelQueryAggregateSupport & ModelCrudSupport> {
  @Test('verify date field aggregate')
  async testDateFieldAggregate() {
    const service = await this.service;

    const firstDate = new Date(2020, 0, 1);
    const secondDate = new Date(2021, 0, 1);
    const thirdDate = new Date(2022, 0, 1);

    await this.saveAll(Aged, [
      Aged.from({ createdAt: firstDate }),
      Aged.from({ createdAt: secondDate }),
      Aged.from({ createdAt: thirdDate })
    ]);

    const aggregate = await service.aggregateFieldByQuery(Aged, 'createdAt');
    assert.strictEqual(aggregate.count, 3);
    assert.instanceOf(aggregate.min, Date);
    assert.strictEqual(aggregate.min.getTime(), firstDate.getTime());
    assert.instanceOf(aggregate.max, Date);
    assert.strictEqual(aggregate.max.getTime(), thirdDate.getTime());
  }

  @Test('verify model with multiple field types aggregate')
  async testMultiFieldModelAggregate() {
    const service = await this.service;
    const now = new Date();
    await this.saveAll(MultiFieldModel, [
      MultiFieldModel.from({ createdAt: now, score: 10 }),
      MultiFieldModel.from({ createdAt: now, score: 20 })
    ]);

    const dateStats = await service.aggregateFieldByQuery(MultiFieldModel, 'createdAt');
    const dateCheck: DateFieldAggregateResult = dateStats;
    assert.strictEqual(dateCheck.count, 2);
    assert.instanceOf(dateCheck.min, Date);

    const numberStats = await service.aggregateFieldByQuery(MultiFieldModel, 'score');
    const numberCheck: NumberFieldAggregateResult = numberStats;
    assert.strictEqual(numberCheck.count, 2);
    assert.strictEqual(numberCheck.min, 10);
    assert.strictEqual(numberCheck.avg, 15);
  }

  @Test('verify field aggregate')
  async testFieldAggregate() {
    const people = [
      Person.from({ name: 'Bob', age: 20, gender: 'm', address: { street1: '1st St' } }),
      Person.from({ name: 'Alice', age: 30, gender: 'f', address: { street1: '2nd St' } }),
      Person.from({ name: 'Charlie', age: 40, gender: 'm', address: { street1: '3rd St' } }),
      Person.from({ name: 'Dana', age: 50, gender: 'f', address: { street1: '4th St' } })
    ];

    const service = await this.service;
    const saved = await this.saveAll(Person, people);
    assert.strictEqual(saved, 4);

    const aggregate = await service.aggregateFieldByQuery(Person, 'age');
    assert.strictEqual(aggregate.count, 4);
    assert.strictEqual(aggregate.min, 20);
    assert.strictEqual(aggregate.max, 50);
    assert.strictEqual(aggregate.avg, 35);
    assert.strictEqual(aggregate.sum, 140);

    const filteredAggregate = await service.aggregateFieldByQuery(Person, 'age', {
      where: {
        age: { $gte: 30 }
      }
    });
    assert.strictEqual(filteredAggregate.count, 3);
    assert.strictEqual(filteredAggregate.min, 30);
    assert.strictEqual(filteredAggregate.max, 50);
    assert.strictEqual(filteredAggregate.avg, 40);
    assert.strictEqual(filteredAggregate.sum, 120);

    const emptyAggregate = await service.aggregateFieldByQuery(Person, 'age', {
      where: {
        age: { $gt: 1000 }
      }
    });
    assert.strictEqual(emptyAggregate.count, 0);
    assert.strictEqual(emptyAggregate.min, undefined);
    assert.strictEqual(emptyAggregate.max, undefined);
    assert.strictEqual(emptyAggregate.avg, undefined);
    assert.strictEqual(emptyAggregate.sum, undefined);
  }

  @Test('verify bigint field aggregate')
  async testBigIntFieldAggregate() {
    const service = await this.service;

    await this.saveAll(BigIntModel, [
      BigIntModel.from({ largeNumber: 100n }),
      BigIntModel.from({ largeNumber: 200n }),
      BigIntModel.from({ largeNumber: 300n })
    ]);

    const aggregate = await service.aggregateFieldByQuery(BigIntModel, 'largeNumber');
    assert.strictEqual(aggregate.count, 3);
    assert.strictEqual(aggregate.min, 100n);
    assert.strictEqual(aggregate.max, 300n);
    assert.strictEqual(aggregate.avg, 200n);
    assert.strictEqual(aggregate.sum, 600n);
  }
}
