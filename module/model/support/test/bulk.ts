import assert from 'node:assert/strict';

import { Suite, Test } from '@travetto/test';

import { Model } from '../../src/registry/decorator.ts';
import type { ModelBulkSupport } from '../../src/types/bulk.ts';
import { ModelBulkUtil } from '../../src/util/bulk.ts';
import { BaseModelSuite } from './base.ts';

@Model('bulk-user')
class User {
  id: string;
  name?: string;
}

@Suite()
export abstract class ModelBulkSuite extends BaseModelSuite<ModelBulkSupport> {
  @Test()
  async bulkInsert() {
    const service = await this.service;
    const result = await ModelBulkUtil.collect(
      service.mutateBulk(User, [{ insert: User.from({}) }, { insert: User.from({}) }, { insert: User.from({}) }, { insert: User.from({}) }])
    );

    assert.strictEqual(result.counts.insert, 4);
    assert.strictEqual(result.insertedIds.size, 4);
  }

  @Test()
  async bulkUpsert() {
    const service = await this.service;
    const result = await ModelBulkUtil.collect(
      service.mutateBulk(User, [{ upsert: User.from({}) }, { upsert: User.from({}) }, { upsert: User.from({}) }, { upsert: User.from({}) }])
    );

    assert.strictEqual(result.counts.upsert, 4);
    assert.strictEqual(result.insertedIds.size, 4);
  }

  @Test()
  async bulkUpdate() {
    const service = await this.service;
    const users = [0, 1, 2, 4].map(x => User.from({ name: `name-${x}` }));

    const result = await ModelBulkUtil.collect(
      service.mutateBulk(
        User,
        users.map(u => ({ insert: u }))
      )
    );
    assert.strictEqual(result.counts.insert, 4);
    assert.strictEqual(result.insertedIds.size, 4);

    const res2 = await ModelBulkUtil.collect(
      service.mutateBulk(
        User,
        users.map(u => ({ update: u }))
      )
    );
    assert.strictEqual(res2.counts.update, 4);
    assert.strictEqual(res2.insertedIds.size, 0);
  }

  @Test()
  async bulkDelete() {
    const service = await this.service;
    const users = [0, 1, 2, 4].map(x => User.from({ name: `name-${x}` }));

    const result = await ModelBulkUtil.collect(
      service.mutateBulk(
        User,
        users.map(u => ({ insert: u }))
      )
    );
    assert.strictEqual(result.counts.insert, 4);
    assert.strictEqual(result.insertedIds.size, 4);

    const res2 = await ModelBulkUtil.collect(
      service.mutateBulk(
        User,
        users.map(u => ({ delete: u }))
      )
    );
    assert.strictEqual(res2.counts.delete, 4);
  }

  @Test()
  async bulkUpdateMissingId() {
    const service = await this.service;
    await assert.rejects(() => ModelBulkUtil.collect(service.mutateBulk(User, [{ update: User.from({ name: 'no-id' }) }])));
  }

  @Test()
  async bulkDeleteMissingId() {
    const service = await this.service;
    await assert.rejects(() => ModelBulkUtil.collect(service.mutateBulk(User, [{ delete: User.from({ name: 'no-id' }) }])));
  }

  @Test()
  async bulkAsyncIterable() {
    const service = await this.service;
    async function* operations() {
      for (let i = 0; i < 5; i++) {
        yield { insert: User.from({ name: `stream-${i}` }) };
      }
    }

    const result = await ModelBulkUtil.collect(service.mutateBulk(User, operations(), 2));
    assert.strictEqual(result.counts.insert, 5);
    assert.strictEqual(result.insertedIds.size, 5);
  }

  @Test()
  async bulkImportStream() {
    const service = await this.service;
    async function* objects() {
      for (let i = 0; i < 5; i++) {
        yield { name: `import-${i}` };
      }
    }

    const result = await ModelBulkUtil.collect(service.mutateBulk(User, objects(), 2));
    assert.strictEqual(result.counts.upsert, 5);
    assert.strictEqual(result.insertedIds.size, 5);
  }

  @Test()
  async bulkItemsDirectly() {
    const service = await this.service;
    const users = [0, 1, 2, 3].map(x => User.from({ name: `direct-${x}` }));
    const result = await ModelBulkUtil.collect(service.mutateBulk(User, users));
    assert.strictEqual(result.counts.upsert, 4);
    assert.strictEqual(result.insertedIds.size, 4);
  }

  @Test()
  async bulkItemsAsyncIterableDirectly() {
    const service = await this.service;
    async function* users() {
      for (let i = 0; i < 4; i++) {
        yield User.from({ name: `stream-direct-${i}` });
      }
    }
    const result = await ModelBulkUtil.collect(service.mutateBulk(User, users(), 2));
    assert.strictEqual(result.counts.upsert, 4);
    assert.strictEqual(result.insertedIds.size, 4);
  }
}
