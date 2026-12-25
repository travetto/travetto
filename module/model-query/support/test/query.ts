import assert from 'node:assert/strict';

import { type ModelCrudSupport, NotFoundError } from '@travetto/model';
import { TimeUtil } from '@travetto/runtime';
import { SkipUnless, Suite, Test } from '@travetto/test';

import { BaseModelSuite } from '@travetto/model/support/test/base.ts';

import type { ModelQuerySupport } from '../../src/types/query.ts';
import { Aged, Location, Names, Note, Person, PersonFamily, Recipe, SimpleList, WithNestedLists, WithNestedNestedLists } from './model.ts';

@Suite()
export abstract class ModelQuerySuite extends BaseModelSuite<ModelQuerySupport & ModelCrudSupport> {
  supportsGeo = true;

  @Test()
  async testIds() {
    const svc = await this.service;

    const people = [1, 2, 3, 8].map(x =>
      Person.from({
        name: 'Bob Omber',
        age: 20 + x,
        gender: 'm',
        address: {
          street1: 'a',
          ...(x === 1 ? { street2: 'b' } : {})
        }
      })
    );

    await this.saveAll(Person, people);

    const one = await svc.getByQuery(Person, { where: { id: people[0].id } });
    assert.strictEqual(one.id, people[0].id);

    const one2 = await svc.getByQuery(Person, { where: { id: { $eq: people[0].id } } });
    assert.strictEqual(one2.id, people[0].id);

    const none = await svc.countByQuery(Person, { where: { id: { $ne: people[0].id } } });
    assert.strictEqual(none, 3);

    const noneIds = await svc.query(Person, { where: { id: { $ne: people[0].id } } });
    assert(noneIds.every(x => x.id !== people[0].id));
  }

  @Test('verify word boundary')
  async testWordBoundary() {
    const service = await this.service;
    await this.saveAll(
      Person,
      [1, 2, 3, 8].map(x =>
        Person.from({
          name: 'Bob Omber',
          age: 20 + x,
          gender: 'm',
          address: {
            street1: 'a',
            ...(x === 1 ? { street2: 'b' } : {})
          }
        })
      )
    );

    const results = await service.query(Person, { where: { name: { $regex: /\bomb.*/i } } });
    assert.strictEqual(results.length, 4);

    const results2 = await service.query(Person, { where: { name: { $regex: /\b.?mbo.*/i } } });
    assert.strictEqual(results2.length, 0);

    const results3 = await service.query(Person, { where: { name: { $regex: /\bomb.*/ } } });
    assert.strictEqual(results3.length, 0);
  }

  @Test('verify query one behavior')
  async testQueryOne() {
    const service = await this.service;
    await this.saveAll(
      Person,
      [1, 2, 3, 8].map(x =>
        Person.from({
          name: 'Bob Omber',
          age: 20 + x,
          gender: 'm',
          address: {
            street1: 'a',
            ...(x === 1 ? { street2: 'b' } : {})
          }
        })
      )
    );

    await assert.rejects(() => service.getByQuery(Person, { where: { gender: 'm' } }), /Invalid number of results/);
    await assert.rejects(() => service.getByQuery(Person, { where: { gender: 'z' } }), NotFoundError);
    await assert.rejects(() => service.getByQuery(Person, { where: { gender: 'z' } }), /No results found for query/);
    await assert.rejects(() => service.getByQuery(Person, { where: { id: 'orange' } }), NotFoundError);
    await assert.rejects(() => service.getByQuery(Person, { where: { id: 'orange' } }), /orange/);
  }

  @Test('Verify array $in queries work properly')
  async testArrayContains() {
    const svc = await this.service;
    const first = await svc.create(
      SimpleList,
      SimpleList.from({
        names: ['a', 'b', 'c']
      })
    );

    const second = await svc.create(
      SimpleList,
      SimpleList.from({
        names: ['b', 'c', 'd']
      })
    );

    const single = await svc.query(SimpleList, {
      where: {
        names: {
          $in: ['a']
        }
      }
    });
    assert.strictEqual(single.length, 1);

    const multi = await svc.query(SimpleList, {
      where: {
        names: {
          $in: ['a', 'd']
        }
      }
    });
    assert.strictEqual(multi.length, 2);

    const multiIntersect = await svc.query(SimpleList, {
      where: {
        names: {
          $in: ['b', 'c']
        }
      }
    });
    assert.strictEqual(multiIntersect.length, 2);

    const none = await svc.query(SimpleList, {
      where: {
        names: {
          $in: ['z', 'w']
        }
      }
    });
    assert.strictEqual(none.length, 0);

    const ids = await svc.query(SimpleList, {
      where: {
        id: {
          $in: [first.id, second.id]
        }
      }
    });
    assert.strictEqual(ids.length, 2);

    const idNin = await svc.query(SimpleList, {
      where: {
        id: {
          $nin: ['a', 'b']
        }
      }
    });
    assert.strictEqual(idNin.length, 2);
  }

  @Test('Verify list intersection queries')
  async testListIntersection() {
    const service = await this.service;

    await this.saveAll(SimpleList, [
      SimpleList.from({
        names: ['apple', 'banana']
      }),
      SimpleList.from({
        names: ['banana', 'cherry']
      }),
      SimpleList.from({
        names: ['cherry', 'date']
      }),
      SimpleList.from({
        names: ['elderberry']
      })
    ]);

    const singleMatch = await service.query(SimpleList, {
      where: {
        names: {
          $in: ['apple']
        }
      }
    });
    assert.strictEqual(singleMatch.length, 1);

    const intersectionMatch = await service.query(SimpleList, {
      where: {
        names: {
          $in: ['banana', 'cherry']
        }
      }
    });
    assert.strictEqual(intersectionMatch.length, 3);

    const disjointIntersectionMatch = await service.query(SimpleList, {
      where: {
        names: {
          $in: ['apple', 'date']
        }
      }
    });
    assert.strictEqual(disjointIntersectionMatch.length, 2);

    const noIntersectionMatch = await service.query(SimpleList, {
      where: {
        names: {
          $in: ['fig', 'grape']
        }
      }
    });
    assert.strictEqual(noIntersectionMatch.length, 0);
  }

  @Test('verify all operators')
  async testArrayAll() {
    const service = await this.service;

    await this.saveAll(Names, [
      Names.from({ values: ['a', 'b', 'c'] }),
      Names.from({ values: ['a', 'b'] }),
      Names.from({ values: ['b', 'c'] })
    ]);

    const results = await service.query(Names, {});
    assert.strictEqual(results.length, 3);

    const results2 = await service.query(Names, {
      where: {
        values: {
          $all: ['a', 'b', 'c']
        }
      }
    });

    assert.strictEqual(results2.length, 1);

    const results3 = await service.query(Names, {
      where: {
        values: {
          $all: ['a', 'b']
        }
      }
    });

    assert.strictEqual(results3.length, 2);

    const results4 = await service.query(Names, {
      where: {
        values: {
          $all: ['a', 'a', 'b']
        }
      }
    });

    assert.strictEqual(results4.length, 2);

    const results5 = await service.query(Names, {
      where: {
        values: {
          $all: ['b', 'b', 'b']
        }
      }
    });

    assert.strictEqual(results5.length, 3);
  }

  @Test('verify sorting')
  async testSorting() {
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

    const all = await service.query(Person, {
      sort: [
        {
          age: -1
        }
      ]
    });
    assert(all[0].age >= all[1].age);
  }

  @Test('Test within')
  @SkipUnless((instance: ModelQuerySuite) => instance.supportsGeo)
  async testWithin() {
    const svc = await this.service;

    const toAdd = [];

    for (let i = 0; i < 5; i += 1) {
      for (let j = 0; j < 5; j += 1) {
        toAdd.push(
          Location.from({
            point: [i, j]
          })
        );
      }
    }

    await this.saveAll(Location, toAdd);

    assert.strictEqual(await svc.countByQuery(Location, {}), 25);

    const result = await svc.query(Location, {
      limit: 100,
      where: {
        point: {
          $geoWithin: [
            [-1, -1],
            [-1, 6],
            [6, 6],
            [6, -1]
          ]
        }
      }
    });

    assert.strictEqual(result.length, 25);

    const rad = await svc.query(Location, {
      limit: 100,
      where: {
        point: {
          $near: [3, 3],
          $maxDistance: 100,
          $unit: 'km'
        }
      }
    });
    assert.lessThan(rad.length, 25);
    assert.greaterThan(rad.length, 0);
  }

  @Test()
  async verifyNestedQuery() {
    const service = await this.service;

    const entityId = 'nested-entity-id';

    await service.create(
      Note,
      Note.from({
        entities: [
          {
            label: 'hi',
            id: entityId
          }
        ]
      })
    );

    const out = await service.countByQuery(Note, {
      where: {
        entities: {
          id: entityId
        }
      }
    });

    assert.strictEqual(out, 1);

    const out2 = await service.query(Note, {
      where: {
        entities: {
          id: entityId
        }
      }
    });

    assert.strictEqual(out2.length, 1);
  }

  @Test()
  async verifyDateRange() {
    const service = await this.service;
    await this.saveAll(
      Aged,
      (['-5d', '-4d', '-3d', '-2d', '-1d', '0d', '1d', '2d', '3d', '4d', '5d'] as const).map(delta =>
        Aged.from({ createdAt: TimeUtil.fromNow(delta) })
      )
    );

    const simple = await service.countByQuery(Aged, {
      where: {
        createdAt: {
          $gt: new Date()
        }
      }
    });
    assert.strictEqual(simple, 5);

    const simple2 = await service.countByQuery(Aged, {
      where: {
        createdAt: {
          $gt: '-1d'
        }
      }
    });
    assert.strictEqual(simple2, 6);

    const simple3 = await service.countByQuery(Aged, {
      where: {
        createdAt: {
          $gt: '-1296m', // -1.9d
          $lt: '4176m' // 2.9d
        }
      }
    });
    assert.strictEqual(simple3, 3);

    const simple4 = await service.countByQuery(Aged, {
      where: {
        createdAt: {
          $gt: TimeUtil.fromNow('-144m'), // -0.1d
          $lt: TimeUtil.fromNow('4176m') // 2.9d
        }
      }
    });
    assert.strictEqual(simple4, 3);
  }

  @Test()
  async verifyArrayEmptyVsNot() {
    const service = await this.service;
    await this.saveAll(WithNestedLists, [
      WithNestedLists.from({ tags: ['a', 'b'] }),
      WithNestedLists.from({ names: ['c', 'd'] }),
      WithNestedLists.from({ names: ['c', 'd'], tags: ['e', 'f'] }),
      WithNestedLists.from({ names: ['g', 'h'], tags: [] }),
      WithNestedLists.from({ names: [], tags: [] })
    ]);

    let total = await service.countByQuery(WithNestedLists, {
      where: {
        names: { $exists: true }
      }
    });
    assert.strictEqual(total, 3);

    total = await service.countByQuery(WithNestedLists, {
      where: {
        names: { $exists: false }
      }
    });
    assert.strictEqual(total, 2);

    total = await service.countByQuery(WithNestedLists, {
      where: {
        tags: { $exists: false }
      }
    });
    assert.strictEqual(total, 3);

    total = await service.countByQuery(WithNestedLists, {
      where: {
        tags: { $exists: true }
      }
    });
    assert.strictEqual(total, 2);

    total = await service.countByQuery(WithNestedLists, {
      where: {
        tags: { $exists: false },
        names: { $exists: false }
      }
    });
    assert.strictEqual(total, 1);

    total = await service.countByQuery(WithNestedLists, {
      where: {
        tags: { $exists: true },
        names: { $exists: true }
      }
    });
    assert.strictEqual(total, 1);
  }

  @Test()
  async verifyNestedArrayEmptyVsNot() {
    const service = await this.service;

    await this.saveAll(WithNestedNestedLists, [
      WithNestedNestedLists.from({ tags: ['a', 'b'] }),
      WithNestedNestedLists.from({ sub: { names: ['c', 'd'] } }),
      WithNestedNestedLists.from({ sub: { names: ['c', 'd'] }, tags: ['e', 'f'] }),
      WithNestedNestedLists.from({ sub: { names: ['g', 'h'] }, tags: [] }),
      WithNestedNestedLists.from({ sub: {}, tags: [] })
    ]);

    let total = await service.countByQuery(WithNestedNestedLists, {
      where: {
        sub: { names: { $exists: true } }
      }
    });
    assert.strictEqual(total, 3);

    total = await service.countByQuery(WithNestedNestedLists, {
      where: {
        sub: { names: { $exists: false } }
      }
    });
    assert.strictEqual(total, 2);

    total = await service.countByQuery(WithNestedNestedLists, {
      where: {
        tags: { $exists: false }
      }
    });
    assert.strictEqual(total, 3);

    total = await service.countByQuery(WithNestedNestedLists, {
      where: {
        tags: { $exists: true }
      }
    });
    assert.strictEqual(total, 2);

    total = await service.countByQuery(WithNestedNestedLists, {
      where: {
        tags: { $exists: false },
        sub: { names: { $exists: false } }
      }
    });
    assert.strictEqual(total, 1);

    total = await service.countByQuery(WithNestedNestedLists, {
      where: {
        tags: { $exists: true },
        sub: { names: { $exists: true } }
      }
    });

    assert.strictEqual(total, 1);
  }

  @Test('Verify queries on nested arrays of schemas')
  async verifyNestedArraySchemaQuery() {
    const service = await this.service;

    await this.saveAll(Recipe, [
      Recipe.from({
        sections: [{ ingredients: [{ name: 'garlic' }, { name: 'onion' }] }]
      }),
      Recipe.from({
        sections: [{ ingredients: [{ name: 'paprika' }, { name: 'salt' }] }]
      }),
      Recipe.from({
        sections: [{ ingredients: [{ name: 'garlic' }, { name: 'thyme' }] }]
      })
    ]);

    const matchSingle = await service.query(Recipe, {
      where: {
        sections: { ingredients: { name: 'garlic' } }
      }
    });
    assert.strictEqual(matchSingle.length, 2);

    const matchIn = await service.query(Recipe, {
      where: {
        sections: { ingredients: { name: { $in: ['onion', 'salt'] } } }
      }
    });
    assert.strictEqual(matchIn.length, 2);

    const matchNotEqual = await service.query(Recipe, {
      where: {
        sections: { ingredients: { name: { $ne: 'garlic' } } }
      }
    });
    assert.strictEqual(matchNotEqual.length, 1);
  }

  @Test('Verify array of objects property queries')
  async verifyArrayOfObjectsProperty() {
    const service = await this.service;

    await this.saveAll(Note, [
      Note.from({
        entities: [
          { id: '1', label: 'one' },
          { id: '2', label: 'two' }
        ]
      }),
      Note.from({
        entities: [
          { id: '3', label: 'three' },
          { id: '4', label: 'four' }
        ]
      }),
      Note.from({
        entities: [{ id: '5', label: 'five' }]
      })
    ]);

    const inResults = await service.query(Note, {
      where: {
        entities: {
          label: {
            $in: ['one', 'four', 'missing']
          }
        }
      }
    });
    assert.strictEqual(inResults.length, 2);

    const eqResults = await service.query(Note, {
      where: {
        entities: {
          label: 'five'
        }
      }
    });
    assert.strictEqual(eqResults.length, 1);
  }

  @Test('Verify nested object array property queries')
  async verifyNestedObjectArrayProperty() {
    const service = await this.service;

    await this.saveAll(PersonFamily, [
      PersonFamily.from({
        family: { children: [{ name: 'one' }, { name: 'two' }] }
      }),
      PersonFamily.from({
        family: { children: [{ name: 'three' }, { name: 'four' }] }
      }),
      PersonFamily.from({
        family: { children: [{ name: 'five' }] }
      })
    ]);

    const inResults = await service.query(PersonFamily, {
      where: {
        family: {
          children: {
            name: {
              $in: ['one', 'two', 'three']
            }
          }
        }
      }
    });
    assert.strictEqual(inResults.length, 2);

    const eqResults = await service.query(PersonFamily, {
      where: {
        family: {
          children: {
            name: 'five'
          }
        }
      }
    });
    assert.strictEqual(eqResults.length, 1);

    const neResults = await service.query(PersonFamily, {
      where: {
        family: {
          children: {
            name: {
              $ne: 'five'
            }
          }
        }
      }
    });
    assert.strictEqual(neResults.length, 2);

    const ninResults = await service.query(PersonFamily, {
      where: {
        family: {
          children: {
            name: {
              $nin: ['one', 'two']
            }
          }
        }
      }
    });
    assert.strictEqual(ninResults.length, 2);

    const allResults = await service.query(PersonFamily, {
      where: {
        family: {
          children: {
            name: {
              $all: ['one', 'two']
            }
          }
        }
      }
    });
    assert.strictEqual(allResults.length, 1);

    const existsResults = await service.query(PersonFamily, {
      where: {
        family: {
          children: {
            name: {
              $exists: true
            }
          }
        }
      }
    });
    assert.strictEqual(existsResults.length, 3);
  }
}
