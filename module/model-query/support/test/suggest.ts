import assert from 'node:assert/strict';

import type { ModelCrudSupport } from '@travetto/model';
import { Suite, Test } from '@travetto/test';

import { BaseModelSuite } from '@travetto/model/support/test/base.ts';

import type { ModelQuerySuggestSupport } from '../../src/types/suggest.ts';
import { Person, WithNestedLists, WithNestedNestedLists } from './model.ts';

@Suite()
export abstract class ModelQuerySuggestSuite extends BaseModelSuite<ModelQuerySuggestSupport & ModelCrudSupport> {
  async #loadPeople() {
    const names = ['Bob', 'Bo', 'Barry', 'Rob', 'Robert', 'Robbie'];
    const people = [0, 1, 2, 3, 4, 5].map(x =>
      Person.from({
        name: names[x],
        age: 20 + x,
        gender: 'm',
        address: {
          street1: 'a',
          ...(x === 1 ? { street2: 'b' } : {})
        }
      })
    );

    await this.saveAll(Person, people);
  }

  async #loadNestedLists() {
    await this.saveAll(WithNestedLists, [
      WithNestedLists.from({ tags: ['apple', 'banana', 'apricot'], names: ['alex', 'amber'] }),
      WithNestedLists.from({ tags: ['blueberry', 'avocado'], names: ['bob', 'bill'] }),
      WithNestedLists.from({ tags: ['cherry', 'date'], names: ['charlie'] })
    ]);
  }

  async #loadNestedNestedLists() {
    await this.saveAll(WithNestedNestedLists, [
      WithNestedNestedLists.from({ tags: ['apple', 'banana'], sub: { names: ['alex', 'amber'] } }),
      WithNestedNestedLists.from({ tags: ['blueberry'], sub: { names: ['avocado', 'bill'] } }),
      WithNestedNestedLists.from({ tags: ['cherry'], sub: { names: ['charlie'] } }),
      WithNestedNestedLists.from({ tags: ['date'] })
    ]);
  }

  @Test('Verify value suggestion')
  async testSuggestion() {
    const service = await this.service;

    await this.#loadPeople();

    let suggested = await service.suggestValuesByQuery(Person, 'name', 'bo');
    assert.strictEqual(suggested.length, 2);

    suggested = await service.suggestValuesByQuery(Person, 'name', 'b');
    assert.strictEqual(suggested.length, 3);

    suggested = await service.suggestValuesByQuery(Person, 'name', 'b', {
      where: {
        address: {
          street2: {
            $exists: true
          }
        }
      }
    });
    assert.strictEqual(suggested.length, 1);
  }

  @Test('Verify case insensitivity option')
  async testCaseSensitivity() {
    const service = await this.service;

    await this.#loadPeople();

    // Default is case-insensitive
    let suggested = await service.suggestValuesByQuery(Person, 'name', 'bo');
    assert.strictEqual(suggested.length, 2);

    // Explicitly case-insensitive
    suggested = await service.suggestValuesByQuery(Person, 'name', 'bo', { caseInsensitive: true });
    assert.strictEqual(suggested.length, 2);

    // Case-sensitive mismatch
    suggested = await service.suggestValuesByQuery(Person, 'name', 'bo', { caseInsensitive: false });
    assert.strictEqual(suggested.length, 0);

    // Case-sensitive match
    suggested = await service.suggestValuesByQuery(Person, 'name', 'Bo', { caseInsensitive: false });
    assert.strictEqual(suggested.length, 2);
    assert.strictEqual(suggested[0], 'Bo');
    assert.strictEqual(suggested[1], 'Bob');

    // Case-sensitive entities mismatch
    let suggestedEntities = await service.suggestByQuery(Person, 'name', 'bo', { caseInsensitive: false });
    assert.strictEqual(suggestedEntities.length, 0);

    // Case-sensitive entities match
    suggestedEntities = await service.suggestByQuery(Person, 'name', 'Bo', { caseInsensitive: false });
    assert.strictEqual(suggestedEntities.length, 2);
    assert.strictEqual(suggestedEntities[0].name, 'Bo');
    assert.strictEqual(suggestedEntities[1].name, 'Bob');

    // Case-insensitive entities match
    suggestedEntities = await service.suggestByQuery(Person, 'name', 'bo', { caseInsensitive: true });
    assert.strictEqual(suggestedEntities.length, 2);
  }

  @Test('Verify suggested entities')
  async verifyEntities() {
    const service = await this.service;

    await this.#loadPeople();

    const suggestedEntities = await service.suggestByQuery(Person, 'name', 'bo');

    assert.strictEqual(suggestedEntities.length, 2);
    assert.strictEqual(suggestedEntities[0].name, 'Bo');
    assert.strictEqual(suggestedEntities[1].name, 'Bob');
    assert(suggestedEntities[0] instanceof Person);
    assert(suggestedEntities[1] instanceof Person);
  }

  @Test('Verify suggestion on string arrays')
  async verifyStringArraySuggestions() {
    const service = await this.service;

    await this.#loadNestedLists();

    const suggestedValues = await service.suggestValuesByQuery(WithNestedLists, 'tags', 'ap');
    assert.strictEqual(suggestedValues.length, 2);
    assert.strictEqual(suggestedValues[0], 'apple');
    assert.strictEqual(suggestedValues[1], 'apricot');

    const suggestedEntities = await service.suggestByQuery(WithNestedLists, 'tags', 'ap');
    assert.strictEqual(suggestedEntities.length, 1);
    assert(suggestedEntities[0] instanceof WithNestedLists);
    assert.ok(suggestedEntities[0].tags);
    assert(suggestedEntities[0].tags.includes('apple'));

    // Case-sensitive mismatch on array
    const caseSensitiveValues = await service.suggestValuesByQuery(WithNestedLists, 'tags', 'AP', { caseInsensitive: false });
    assert.strictEqual(caseSensitiveValues.length, 0);

    // Case-insensitive match on array
    const caseInsensitiveValues = await service.suggestValuesByQuery(WithNestedLists, 'tags', 'AP', { caseInsensitive: true });
    assert.strictEqual(caseInsensitiveValues.length, 2);
  }

  @Test('Verify suggestion on nested string arrays')
  async verifyNestedStringArraySuggestions() {
    const service = await this.service;

    await this.#loadNestedNestedLists();

    const suggestedValues = await service.suggestValuesByQuery(WithNestedNestedLists, 'sub.names', 'a');
    assert.strictEqual(suggestedValues.length, 3);
    assert.strictEqual(suggestedValues[0], 'alex');
    assert.strictEqual(suggestedValues[1], 'amber');
    assert.strictEqual(suggestedValues[2], 'avocado');

    const suggestedEntities = await service.suggestByQuery(WithNestedNestedLists, 'sub.names', 'al');
    assert.strictEqual(suggestedEntities.length, 1);
    assert(suggestedEntities[0] instanceof WithNestedNestedLists);
    assert.ok(suggestedEntities[0].sub?.names);
    assert(suggestedEntities[0].sub.names.includes('alex'));
  }
}
