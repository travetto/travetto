import { Model } from '@travetto/model';
import type { WhereClause } from '@travetto/model-query';
import { Registry } from '@travetto/registry';
import { isPlainRecord } from '@travetto/runtime';
import { Schema } from '@travetto/schema';
import { assert, BeforeAll, Suite, Test } from '@travetto/test';

import { ElasticsearchQueryUtil } from '@travetto/model-elasticsearch/src/internal/query.ts';

@Model()
class QueryTestUser {
  id: string;
  name: string;
}

@Schema()
class WhereTypeAB {
  c: number;
}

@Schema()
class WhereTypeA {
  d: number;
  b: WhereTypeAB;
}

@Schema()
class WhereTypeD {
  e: boolean;
}

@Schema()
class WhereTypeG {
  z: string[];
}

@Schema()
class WhereType {
  a: WhereTypeA[];
  d: WhereTypeD;
  g: WhereTypeG;
  name: number;
  age: number;
}

type MustType = {
  nested?: {
    path: unknown;
    query: {
      term: Record<string, number>;
    };
  };
  terms: { _id: string };
  ids: { values: string[] };
};

function isBool(o: unknown): o is { bool: { must: [MustType]; must_not: unknown; should_not: unknown } } {
  return isPlainRecord(o) && 'bool' in o;
}

function isRegexp(o: unknown): o is { regexp: { name: { value: string; case_insensitive: boolean } } } {
  return isPlainRecord(o) && 'regexp' in o;
}

@Suite()
export class QueryTest {
  @BeforeAll()
  async beforeAll() {
    await Registry.init();
  }

  @Test()
  async validateQuery() {
    let out = ElasticsearchQueryUtil.extractSimple({ a: { b: { c: 5 } } });
    assert.strictEqual(out['a.b.c'], 5);

    const qry: WhereClause<WhereType> = {
      $and: [
        { a: { b: { c: 5 } } },
        { d: { e: true } },
        {
          $or: [{ name: 5 }, { age: 10 }]
        },
        { g: { z: { $all: ['a', 'b', 'c'] } } },
        { a: { d: { $gt: 20 } } }
      ]
    };

    out = ElasticsearchQueryUtil.extractWhereQuery(WhereType, qry);

    assert.ok(isBool(out));

    if (isBool(out)) {
      assert.exists(out.bool);

      assert.exists(out.bool.must[0]);

      assert.exists(out.bool.must[0].nested);

      assert.strictEqual(out.bool.must[0].nested.path, 'a');

      assert.exists(out.bool.must[0].nested.query);

      assert.exists(out.bool.must[0].nested.query.term);

      assert.exists(out.bool.must[0].nested.query.term['a.b.c']);

      assert.strictEqual(out.bool.must[0].nested.query.term['a.b.c'], 5);
    }
  }

  @Test()
  async translateIds() {
    const out = ElasticsearchQueryUtil.extractWhereQuery(QueryTestUser, {
      $and: [{ id: { $in: ['a'.repeat(24), 'b'.repeat(24), 'c'.repeat(24)] } }]
    });

    assert.ok(isBool(out));

    if (isBool(out)) {
      assert.ok(!!out.bool.must[0].ids.values);
    }
  }

  @Test()
  async testRegEx() {
    const out = ElasticsearchQueryUtil.extractWhereQuery(QueryTestUser, {
      name: {
        $regex: '/google.$/'
      }
    });

    assert.ok(isRegexp(out));

    assert.ok(isRegexp(out));
    assert.strictEqual(out.regexp.name.value, 'google.$');
    assert.strictEqual(out.regexp.name.case_insensitive, false);
  }

  @Test()
  async testRegExCaseInsensitive() {
    const out = ElasticsearchQueryUtil.extractWhereQuery(QueryTestUser, {
      name: {
        $regex: '/google.$/i'
      }
    });

    assert.ok(isRegexp(out));

    assert.ok(isRegexp(out));
    assert.strictEqual(out.regexp.name.value, 'google.$');
    assert.strictEqual(out.regexp.name.case_insensitive, true);
  }
}
