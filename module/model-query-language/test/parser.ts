import assert from 'node:assert/strict';

import { QueryLanguageParser, QueryLanguageTokenizer } from '@travetto/model-query-language';
import { Suite, Test } from '@travetto/test';

type UserType<R = string> = { user: { address: { state: String; city: string }; role: R } };

@Suite('Query String Tests')
export class QueryStringTest {
  @Test('Tokenizer')
  async tokenize() {
    assert.deepStrictEqual(QueryLanguageTokenizer.tokenize('A(B,C,D)'), [
      { type: 'identifier', value: 'A' },
      { type: 'grouping', value: 'start' },
      { type: 'identifier', value: 'B' },
      { type: 'punctuation', value: ',' },
      { type: 'identifier', value: 'C' },
      { type: 'punctuation', value: ',' },
      { type: 'identifier', value: 'D' },
      { type: 'grouping', value: 'end' }
    ]);
    assert.deepStrictEqual(QueryLanguageTokenizer.tokenize('A.b.c  ==  D'), [
      { type: 'identifier', value: 'A.b.c' },
      { type: 'operator', value: '==' },
      { type: 'identifier', value: 'D' }
    ]);
    assert.deepStrictEqual(QueryLanguageTokenizer.tokenize(`"${'A.b.c'}"   =='  D'`), [
      { type: 'literal', value: 'A.b.c' },
      { type: 'operator', value: '==' },
      { type: 'literal', value: '  D' }
    ]);

    assert.throws(() => {
      QueryLanguageTokenizer.tokenize('"hello');
    }, /Unterminated string literal/);

    assert.doesNotThrow(() => {
      QueryLanguageTokenizer.tokenize('"hello"');
    });

    assert.deepStrictEqual(QueryLanguageTokenizer.tokenize('A ~ /b.c.d/'), [
      { type: 'identifier', value: 'A' },
      { type: 'operator', value: '~' },
      { type: 'literal', value: /b.c.d/ }
    ]);

    assert.deepStrictEqual(QueryLanguageTokenizer.tokenize("title @@ 'PostgreSQL'"), [
      { type: 'identifier', value: 'title' },
      { type: 'operator', value: '@@' },
      { type: 'literal', value: 'PostgreSQL' }
    ]);

    assert.deepStrictEqual(QueryLanguageTokenizer.tokenize("first_name == 'Alice'"), [
      { type: 'identifier', value: 'first_name' },
      { type: 'operator', value: '==' },
      { type: 'literal', value: 'Alice' }
    ]);
  }

  @Test('Parser')
  async parseSimple() {
    const parsed = QueryLanguageParser.parseToQuery('A == 5 and B == 6 or C == -7 and d == 8 or e == 10');
    assert.deepStrictEqual(parsed, {
      $or: [
        {
          $and: [{ A: { $eq: 5 } }, { B: { $eq: 6 } }]
        },
        {
          $and: [{ C: { $eq: -7 } }, { d: { $eq: 8 } }]
        },
        { e: { $eq: 10 } }
      ]
    });
  }

  @Test('Parse Complex Boolean')
  async parseComplexBoolean() {
    const res2 = QueryLanguageParser.parseToQuery('A == 5 and (B == 6 or C == 7 and G == 1) and d == 8 or e == 10');
    assert.deepStrictEqual(res2, {
      $or: [
        {
          $and: [
            {
              $and: [
                { A: { $eq: 5 } },
                {
                  $or: [
                    { B: { $eq: 6 } },
                    {
                      $and: [{ C: { $eq: 7 } }, { G: { $eq: 1 } }]
                    }
                  ]
                }
              ]
            },
            { d: { $eq: 8 } }
          ]
        },
        { e: { $eq: 10 } }
      ]
    });
  }

  @Test('Parse Negation')
  async parseNegation() {
    const res2 = QueryLanguageParser.parseToQuery('A == 5 and NOT B == 6');
    assert.deepStrictEqual(res2, {
      $and: [{ A: { $eq: 5 } }, { $not: { B: { $eq: 6 } } }]
    });
  }

  @Test('Parse Dotted Fields')
  async parseFields() {
    const res2 = QueryLanguageParser.parseToQuery('A.b.c == 5 and (NOT B.z == -6.2 OR c == /a/)');
    assert.deepStrictEqual(res2, {
      $and: [
        { A: { b: { c: { $eq: 5 } } } },
        {
          $or: [{ $not: { B: { z: { $eq: -6.2 } } } }, { c: { $eq: /a/ } }]
        }
      ]
    });
  }

  @Test('Parse Unique Outputs')
  async parseUnique() {
    const parsed = QueryLanguageParser.parseToQuery('a.b.c in [1,2,-3]');
    assert.deepStrictEqual(parsed, {
      a: { b: { c: { $in: [1, 2, -3] } } }
    });

    const res3 = QueryLanguageParser.parseToQuery('a.b.c not-in [1,2,3]');
    assert.deepStrictEqual(res3, {
      a: { b: { c: { $nin: [1, 2, 3] } } }
    });

    const res1 = QueryLanguageParser.parseToQuery('a.b.c == null');
    assert.deepStrictEqual(res1, {
      a: { b: { c: { $exists: false } } }
    });

    const res2 = QueryLanguageParser.parseToQuery('a.b.c != null');
    assert.deepStrictEqual(res2, {
      a: { b: { c: { $exists: true } } }
    });
  }

  @Test('Parse complex')
  async parseComplex() {
    const parsed = QueryLanguageParser.parseToQuery<UserType>(
      "user.role in ['admin', 'root'] && (user.address.state == 'VA' || user.address.city == 'Springfield')"
    );
    assert.deepStrictEqual(parsed, {
      $and: [
        { user: { role: { $in: ['admin', 'root'] } } },
        {
          $or: [{ user: { address: { state: { $eq: 'VA' } } } }, { user: { address: { city: { $eq: 'Springfield' } } } }]
        }
      ]
    });
  }

  @Test('Parse Regex')
  async parseRegex() {
    const parsed = QueryLanguageParser.parseToQuery<UserType<{ $regex: RegExp }>>('user.role ~ /^admin/');
    assert.deepStrictEqual(parsed, { user: { role: { $regex: /^admin/ } } });
    assert.instanceOf(parsed.user!.role!.$regex, RegExp);
    assert.strictEqual(parsed.user!.role!.$regex.toString(), '/^admin/');

    const res2 = QueryLanguageParser.parseToQuery<UserType<{ $regex: RegExp }>>("user.role ~ 'admin'");
    assert.deepStrictEqual(res2, { user: { role: { $regex: /^admin/ } } });
    assert.instanceOf(res2.user!.role!.$regex, RegExp);
    assert.strictEqual(res2.user!.role!.$regex.toString(), '/^admin/');
  }

  @Test('Parse Regex with flags')
  async parseRegexWithFlags() {
    const parsed = QueryLanguageParser.parseToQuery<UserType<{ $regex: RegExp }>>('user.role ~ /\badmin\b/i');
    assert.instanceOf(parsed.user!.role!.$regex, RegExp);
    assert.strictEqual(parsed.user!.role!.$regex.toString(), '/\badmin\b/i');
  }

  @Test('Parse Regex with word boundaries')
  async parseRegexWithWordBoundaries() {
    const parsed = QueryLanguageParser.parseToQuery<UserType<{ $regex: RegExp }>>('user.role ~ /\badmin\b/i');
    assert.instanceOf(parsed.user!.role!.$regex, RegExp);
    assert.strictEqual(parsed.user!.role!.$regex.toString(), '/\badmin\b/i');
  }

  @Test('Relative date ranges')
  async parseRelativeDateRanges() {
    const parsed = QueryLanguageParser.parseToQuery<{ createdAt: { $gt: string }; deleteAt: { $gt: string } }>(
      'createdAt > -7d AND deleteAt > 0d'
    );
    assert.deepStrictEqual(parsed, { $and: [{ createdAt: { $gt: '-7d' } }, { deleteAt: { $gt: '0d' } }] });
  }

  @Test('Parse Field Text Search')
  async parseFieldTextSearch() {
    const parsedSimple = QueryLanguageParser.parseToQuery("title @@ 'PostgreSQL'");
    assert.deepStrictEqual(parsedSimple, { title: { $text: 'PostgreSQL' } });

    const parsedNested = QueryLanguageParser.parseToQuery("user.bio @@ 'architect'");
    assert.deepStrictEqual(parsedNested, { user: { bio: { $text: 'architect' } } });
  }

  @Test('Parse Multi-Field Text Search')
  async parseMultiFieldTextSearch() {
    const parsed = QueryLanguageParser.parseToQuery("title @@ 'database' or body @@ 'database'");
    assert.deepStrictEqual(parsed, {
      $or: [{ title: { $text: 'database' } }, { body: { $text: 'database' } }]
    });
  }

  @Test('Parse Combined Text Search')
  async parseCombinedTextSearch() {
    const parsed = QueryLanguageParser.parseToQuery("title @@ 'database' and price < 100");
    assert.deepStrictEqual(parsed, {
      $and: [{ title: { $text: 'database' } }, { price: { $lt: 100 } }]
    });
  }

  @Test('Parse Exact Phrase and Exclusion Text Search')
  async parseExactPhraseAndExclusionTextSearch() {
    const parsed = QueryLanguageParser.parseToQuery('title @@ \'"relational database" -oracle\'');
    assert.deepStrictEqual(parsed, {
      title: { $text: '"relational database" -oracle' }
    });
  }

  @Test('Parse Negated Text Search')
  async parseNegatedTextSearch() {
    const parsed = QueryLanguageParser.parseToQuery("not (title @@ 'draft')");
    assert.deepStrictEqual(parsed, {
      $not: { title: { $text: 'draft' } }
    });
  }
}
