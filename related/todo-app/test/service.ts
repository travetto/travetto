import assert from 'node:assert/strict';

import { Inject } from '@travetto/di';
import { MongoModelConfig, MongoModelService } from '@travetto/model-mongo';
import { Suite, Test } from '@travetto/test';

import { InjectableSuite } from '@travetto/di/support/test/suite.ts';
import { ModelSuite } from '@travetto/model/support/test/suite.ts';

import { Todo } from '../src/model.ts';
import type { TodoService } from '../src/service.ts';

@Suite()
@ModelSuite()
@InjectableSuite()
export class TodoTest {
  serviceClass = MongoModelService;
  configClass = MongoModelConfig;

  @Inject()
  service: TodoService;

  @Test('Create todo')
  async create() {
    const test = Todo.from({
      text: 'Sample Task'
    });

    const saved = await this.service.add(test);

    assert.ok(saved.id);
  }

  @Test('Complete todo')
  async complete() {
    const test = Todo.from({
      text: 'Sample Task'
    });

    const saved = await this.service.add(test);
    assert.ok(saved.id);

    let updated = await this.service.complete(saved.id);
    assert.strictEqual(updated.completed, true);

    updated = await this.service.complete(saved.id, false);
    assert.strictEqual(updated.completed, false);
  }

  @Test('Delete todo')
  async remove() {
    const test = Todo.from({
      text: 'Sample Task'
    });

    const saved = await this.service.add(test);
    assert.ok(saved.id);
    assert.strictEqual(test.text, 'Sample Task');

    await this.service.remove(saved.id);

    await assert.rejects(() => this.service.get(saved.id), /Todo with id .* not found/);
  }
}
