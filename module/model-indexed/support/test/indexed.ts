import assert from 'node:assert/strict';
import timers from 'node:timers/promises';

import { ModelBulkUtil, NotFoundError, UniqueError } from '@travetto/model';
import { TimeUtil } from '@travetto/runtime';
import { SkipUnless, Suite, Test } from '@travetto/test';

import { BaseModelSuite } from '@travetto/model/support/test/base.ts';

import { IndexedFieldError } from '../../src/types/error.ts';
import type { ModelIndexedSupport } from '../../src/types/service.ts';
import {
  ComputedIndexedUser,
  childAgeIndex,
  computedNameIndex,
  nameCreatedIndex,
  TransientIndexedUser,
  transientNameIndex,
  UniqueUser,
  User,
  User2,
  User3,
  User4,
  userAgeIndex,
  userAgeNoKeyIndex,
  userAgeReversedIndex,
  userNameIndex,
  userUniqueNameIndex
} from './models/indexed.ts';
import { SUGGEST_DATA, SuggestItem, suggestSort } from './models/suggest.ts';

@Suite()
export abstract class ModelIndexedSuite extends BaseModelSuite<ModelIndexedSupport> {
  indexLimitSkew = 0;
  supportsDeepIndexes = true;
  supportsUniqueIndexes = true;

  async #seed(names: string[]): Promise<void> {
    const service = await this.service;
    if (ModelBulkUtil.isSupported(service)) {
      await ModelBulkUtil.collect(
        service.mutateBulk(
          SuggestItem,
          names.map(name => ({ name }))
        )
      );
    } else {
      for (const item of names) {
        await service.create(SuggestItem, SuggestItem.from({ name: item }));
      }
    }
  }

  @Test()
  async writeAndRead() {
    const service = await this.service;

    await service.create(User, User.from({ name: 'bob1' }));
    await service.create(User, User.from({ name: 'bob2' }));

    const found1 = await service.getByIndex(User, userNameIndex, {
      name: 'bob1'
    });

    assert.strictEqual(found1.name, 'bob1');

    const found2 = await service.getByIndex(User, userNameIndex, {
      name: 'bob2'
    });

    assert.strictEqual(found2.name, 'bob2');
  }

  @Test()
  @SkipUnless((self: ModelIndexedSuite) => self.supportsUniqueIndexes)
  async writeRejectsDuplicateUniqueIndex() {
    const service = await this.service;

    const created = await service.create(UniqueUser, UniqueUser.from({ name: 'sam' }));

    await assert.rejects(
      () => service.create(UniqueUser, UniqueUser.from({ name: 'sam' })),
      err => err instanceof UniqueError
    );

    const found = await service.getByIndex(UniqueUser, userUniqueNameIndex, { name: 'sam' });
    assert.strictEqual(found.id, created.id);
    assert.strictEqual(found.name, 'sam');
  }

  @Test()
  async readByKeyedIndexUsingId() {
    const service = await this.service;

    const first = await service.create(User, User.from({ name: 'sam' }));
    const second = await service.create(User, User.from({ name: 'bob' }));

    const found = await service.getByIndex(User, userNameIndex, {
      name: 'bob',
      id: second.id
    });

    assert.strictEqual(found.id, second.id);

    await assert.rejects(() => service.getByIndex(User, userNameIndex, { name: 'bob', id: first.id }), NotFoundError);

    await service.deleteByIndex(User, userNameIndex, { name: 'sam', id: first.id });

    await assert.rejects(() => service.get(User, first.id), NotFoundError);

    const remaining = await service.getByIndex(User, userNameIndex, { name: 'bob', id: second.id });
    assert.strictEqual(remaining.id, second.id);
  }

  @Test()
  async readMissingValue() {
    const service = await this.service;
    await assert.rejects(() => service.getByIndex(User, userNameIndex, { name: 'jim' }), NotFoundError);
  }

  @Test()
  async readDifferentType() {
    const service = await this.service;
    await assert.rejects(() => service.getByIndex(User2, userNameIndex, { name: 'jim' }), NotFoundError);
  }

  @Test()
  async queryMultiple() {
    const service = await this.service;

    await service.create(User3, User3.from({ name: 'bob', age: 20 }));
    await service.create(User3, User3.from({ name: 'bob', age: 30, color: 'green' }));

    const found = await service.getByIndex(User3, userAgeIndex, { name: 'bob', age: 30 });

    assert.strictEqual(found.color, 'green');

    const found2 = await service.getByIndex(User3, userAgeIndex, { name: 'bob', age: 20 });

    assert(!found2.color);

    // @ts-expect-error
    await assert.rejects(() => service.getByIndex(User3, userAgeIndex, { name: 'bob' }), IndexedFieldError);
  }

  @Test()
  async readBySortedIndexUsingId() {
    const service = await this.service;

    const first = await service.create(User3, User3.from({ name: 'bob', age: 40, color: 'blue' }));
    const second = await service.create(User3, User3.from({ name: 'bob', age: 40, color: 'green' }));

    const found = await service.getByIndex(User3, userAgeIndex, {
      name: 'bob',
      age: 40,
      id: second.id
    });

    assert.strictEqual(found.id, second.id);
    assert.strictEqual(found.color, 'green');

    await service.deleteByIndex(User3, userAgeIndex, { name: 'bob', age: 40, id: first.id });

    await assert.rejects(() => service.get(User3, first.id), NotFoundError);

    const remaining = await service.getByIndex(User3, userAgeIndex, { name: 'bob', age: 40, id: second.id });
    assert.strictEqual(remaining.id, second.id);
  }

  @Test()
  async queryList() {
    const service = await this.service;

    await service.create(User3, User3.from({ name: 'bob', age: 40, color: 'blue' }));
    await service.create(User3, User3.from({ name: 'bob', age: 30, color: 'red' }));
    await service.create(User3, User3.from({ name: 'bob', age: 50, color: 'green' }));

    const { items: arr } = await service.pageByIndex(User3, userAgeIndex, { name: 'bob' });

    console.error(arr);

    assert.strictEqual(arr[0].color, 'red');
    assert.strictEqual(arr[0].name, 'bob');
    assert.strictEqual(arr[1].color, 'blue');
    assert.strictEqual(arr[1].name, 'bob');
    assert.strictEqual(arr[2].color, 'green');
    assert.strictEqual(arr[2].name, 'bob');

    // @ts-expect-error
    await assert.rejects(() => service.pageByIndex(User3, userAgeIndex, {}), IndexedFieldError);
  }

  @Test()
  async queryListNoSelectedKeys() {
    const service = await this.service;

    await service.create(User3, User3.from({ name: 'charlie', age: 40, color: 'blue' }));
    await service.create(User3, User3.from({ name: 'alice', age: 30, color: 'red' }));
    await service.create(User3, User3.from({ name: 'bob', age: 50, color: 'green' }));

    const { items: arr } = await service.pageByIndex(User3, userAgeNoKeyIndex, {});

    assert.ok(arr[0].name === 'alice' && arr[0].age === 30);
    assert.ok(arr[1].name === 'charlie' && arr[1].age === 40);
    assert.ok(arr[2].name === 'bob' && arr[2].age === 50);

    const found = await service.getByIndex(User3, userAgeNoKeyIndex, { age: 40 });
    assert.strictEqual(found.name, 'charlie');

    // @ts-expect-error
    await assert.rejects(() => service.getByIndex(User3, userAgeNoKeyIndex, {}), IndexedFieldError);
  }

  @Test()
  @SkipUnless((self: ModelIndexedSuite) => self.supportsDeepIndexes)
  async queryDeepList() {
    const service = await this.service;

    await service.create(User4, User4.from({ child: { name: 'bob', age: 40 }, color: 'blue' }));
    await service.create(User4, User4.from({ child: { name: 'bob', age: 30 }, color: 'red' }));
    await service.create(User4, User4.from({ child: { name: 'bob', age: 50 }, color: 'green' }));

    const { items: arr } = await service.pageByIndex(User4, childAgeIndex, { child: { name: 'bob' } });
    assert.ok(arr[0].color === 'red' && arr[0].child.name === 'bob' && arr[0].child.age === 30);
    assert.ok(arr[1].color === 'blue' && arr[1].child.name === 'bob' && arr[1].child.age === 40);
    assert.ok(arr[2].color === 'green' && arr[2].child.name === 'bob' && arr[2].child.age === 50);

    // @ts-expect-error
    await assert.rejects(() => service.pageByIndex(User4, childAgeIndex, {}), IndexedFieldError);
  }

  @Test()
  @SkipUnless((self: ModelIndexedSuite) => self.supportsDeepIndexes)
  async queryComplexDateList() {
    const service = await this.service;

    await service.create(User4, User4.from({ child: { name: 'bob', age: 40 }, createdDate: TimeUtil.fromNow('3d'), color: 'blue' }));
    await service.create(User4, User4.from({ child: { name: 'bob', age: 30 }, createdDate: TimeUtil.fromNow('2d'), color: 'red' }));
    await service.create(User4, User4.from({ child: { name: 'bob', age: 50 }, createdDate: TimeUtil.fromNow('-1d'), color: 'green' }));

    const { items: arr } = await service.pageByIndex(User4, nameCreatedIndex, { child: { name: 'bob' } });

    assert.ok(arr[0].color === 'green' && arr[0].child.name === 'bob' && arr[0].child.age === 50);
    assert.ok(arr[1].color === 'red' && arr[1].child.name === 'bob' && arr[1].child.age === 30);
    assert.ok(arr[2].color === 'blue' && arr[2].child.name === 'bob' && arr[2].child.age === 40);

    // @ts-expect-error
    await assert.rejects(() => service.pageByIndex(User4, nameCreatedIndex, {}), IndexedFieldError);
  }

  @Test()
  async upsertByIndex() {
    const service = await this.service;

    const user1 = await service.upsertByIndex(User3, userAgeIndex, { name: 'bob', age: 40, color: 'blue' });
    const user2 = await service.upsertByIndex(User3, userAgeIndex, { name: 'bob', age: 40, color: 'green' });
    const user3 = await service.upsertByIndex(User3, userAgeIndex, { name: 'bob', age: 40, color: 'red' });

    const { items: arr } = await service.pageByIndex(User3, userAgeIndex, { name: 'bob' });
    assert.strictEqual(arr.length, 1);

    assert.strictEqual(user1.id, user2.id);
    assert.strictEqual(user2.id, user3.id);
    assert.strictEqual(user1.color, 'blue');
    assert.strictEqual(user3.color, 'red');

    const user4 = await service.upsertByIndex(User3, userAgeIndex, { name: 'bob', age: 30, color: 'red' });
    const { items: arr2 } = await service.pageByIndex(User3, userAgeIndex, { name: 'bob' });
    assert.strictEqual(arr2.length, 2);

    await service.deleteByIndex(User3, userAgeIndex, user1);

    const { items: arr3 } = await service.pageByIndex(User3, userAgeIndex, { name: 'bob' });
    assert.strictEqual(arr3.length, 1);
    assert.strictEqual(arr3[0].id, user4.id);
  }

  @Test()
  async updateByIndex() {
    const service = await this.service;

    const created = await service.create(User3, User3.from({ name: 'alice', age: 25, color: 'blue' }));

    const updated = await service.updateByIndex(User3, userAgeIndex, { ...created, color: 'red' });

    assert.strictEqual(updated.id, created.id);
    assert.strictEqual(updated.name, 'alice');
    assert.strictEqual(updated.age, 25);
    assert.strictEqual(updated.color, 'red');

    const found = await service.getByIndex(User3, userAgeIndex, { name: 'alice', age: 25 });
    assert.strictEqual(found.color, 'red');
  }

  @Test()
  async updatePartialByIndex() {
    const service = await this.service;

    const created = await service.create(User3, User3.from({ name: 'carol', age: 35, color: 'green' }));

    const updated = await service.updatePartialByIndex(User3, userAgeIndex, { name: 'carol', age: 35, color: 'yellow' });

    assert.strictEqual(updated.id, created.id);
    assert.strictEqual(updated.name, 'carol');
    assert.strictEqual(updated.age, 35);
    assert.strictEqual(updated.color, 'yellow');

    const found = await service.getByIndex(User3, userAgeIndex, { name: 'carol', age: 35 });
    assert.strictEqual(found.color, 'yellow');
  }

  @Test()
  async paginateByIndex() {
    const service = await this.service;

    const allColors = 'abcdefghijklmnopqrstuvwxyzABCDEFGHJIJKLMNOPQRSTUVWXYZ_0123456789!@#$%^&*()-_=+,<.>/?;:\'"[{]}|`~'
      .repeat(2)
      .split('');

    for (const [i, color] of allColors.entries()) {
      await service.create(User3, User3.from({ name: 'page', age: (i + 1) * 10, color }));
    }

    const limit = 7;
    const items: string[] = [];
    let offset: string | undefined;

    do {
      const page = await service.pageByIndex(User3, userAgeIndex, { name: 'page' }, { limit, offset });
      items.push(...page.items.map(u => u.color!));
      offset = page.nextOffset;
    } while (offset);

    assert.strictEqual(items.length, allColors.length);
    assert.deepStrictEqual(items, allColors);
  }

  @Test()
  async paginateByIndexReverse() {
    const service = await this.service;

    const allColors = 'abcdefghijklmnopqrstuvwxyzABCDEFGHJIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*()-_=+,<.>/?;:\'"[{]}|`~'.repeat(2).split('');

    for (const [i, color] of allColors.entries()) {
      await service.create(User3, User3.from({ name: 'page', age: (i + 1) * 10, color }));
    }

    const limit = 7;
    const items: string[] = [];
    let offset: string | undefined;

    do {
      const page = await service.pageByIndex(User3, userAgeReversedIndex, { name: 'page' }, { limit, offset });
      items.push(...page.items.map(u => u.color!));
      offset = page.nextOffset;
    } while (offset);

    assert.strictEqual(items.length, allColors.length);
    assert.deepStrictEqual(items, allColors.toReversed());
  }

  @Test()
  async listByIndexAbortSignal() {
    const service = await this.service;

    await this.saveAll(
      User3,
      [20, 30, 40].map(age => User3.from({ name: 'page', age, color: `${age}` }))
    );

    const controller = new AbortController();
    const found: User3[] = [];

    for await (const item of service.listByIndex(User3, userAgeIndex, { name: 'page' }, { abort: controller.signal, batchSizeHint: 1 })) {
      found.push(item);
      controller.abort();
      await timers.setTimeout(10);
    }

    if (this.indexLimitSkew) {
      assert(found.length >= 1 && found.length <= this.indexLimitSkew - 1);
    } else {
      assert.strictEqual(found.length, 1);
    }
  }

  @Test('suggestByIndex returns items matching prefix')
  async testSuggestSearchBasic() {
    const service = await this.service;

    await this.#seed(SUGGEST_DATA);

    const results = await service.suggestByIndex(SuggestItem, suggestSort, {}, 'ap', { limit: 10 });

    assert.strictEqual(results.length, 10);
    assert(results.every(r => r.name.startsWith('ap')));
  }

  @Test('suggestByIndex returns empty array when no items match prefix')
  async testSuggestSearchNoMatch() {
    const service = await this.service;

    await this.#seed(SUGGEST_DATA);

    const results = await service.suggestByIndex(SuggestItem, suggestSort, {}, 'zzz');

    assert.strictEqual(results.length, 0);
  }

  @Test('suggestByIndex respects limit option')
  async testSuggestSearchLimit() {
    const service = await this.service;

    await this.#seed(SUGGEST_DATA);

    const results = await service.suggestByIndex(SuggestItem, suggestSort, {}, 'ba', { limit: 5 });

    assert.strictEqual(results.length, 5);
    assert(/^ba/.test(results[0].name));
    assert(results.every(r => r.name.startsWith('ba')));
  }

  @Test('Verify computed fields (aka getters) are searchable via indexes')
  async queryComputedField() {
    const service = await this.service;

    await service.create(ComputedIndexedUser, ComputedIndexedUser.from({ name: 'bob' }));
    await service.create(ComputedIndexedUser, ComputedIndexedUser.from({ name: 'alice' }));

    const foundUser = await service.getByIndex(ComputedIndexedUser, computedNameIndex, {
      nameUppercase: 'BOB'
    });

    assert.strictEqual(foundUser.name, 'bob');
    assert.strictEqual(foundUser.nameUppercase, 'BOB');

    const anotherUser = await service.getByIndex(ComputedIndexedUser, computedNameIndex, {
      nameUppercase: 'ALICE'
    });

    assert.strictEqual(anotherUser.name, 'alice');
    assert.strictEqual(anotherUser.nameUppercase, 'ALICE');
  }

  @Test('Verify transient fields are not searchable via indexes')
  async queryTransientFieldFails() {
    const service = await this.service;

    await service.create(TransientIndexedUser, TransientIndexedUser.from({ name: 'bob' }));

    await assert.rejects(() => service.getByIndex(TransientIndexedUser, transientNameIndex, { name: 'bob' }), NotFoundError);
  }
}
