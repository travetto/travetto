import assert from 'node:assert/strict';

import { Model } from '@travetto/model';
import { MongoModelConfig, MongoModelService } from '@travetto/model-mongo';
import { castTo } from '@travetto/runtime';
import { LongText } from '@travetto/schema';
import { Suite, Test } from '@travetto/test';

import { ModelQuerySuite } from '@travetto/model-query/support/test/query.ts';

@Model()
class TextModel {
  id: string;

  @LongText()
  document: string;
}

@Suite()
class MongoQuerySuite extends ModelQuerySuite {
  serviceClass = MongoModelService;
  configClass = MongoModelConfig;

  @Test()
  async validateTextSearch() {
    await this.saveAll(TextModel, [
      TextModel.from({ document: 'Roger dodger' }),
      TextModel.from({ document: 'Roger dodger2' }),
      TextModel.from({ document: 'Roger2 dodger' }),
      TextModel.from({ document: 'Roger2 dodger2' })
    ]);
    const svc: MongoModelService = castTo(await this.service);

    for (const item of ['roger', 'dodger', 'roger2', 'dodger2']) {
      const all = await svc.queryText(TextModel, item);
      assert.hasSize(all, 2);
    }
    const one = await svc.queryText(TextModel, '"roger dodger" -dodger2');
    assert.hasSize(one, 1);

    const all2 = await svc.queryText(TextModel, 'roger dodger');
    assert.hasSize(all2, 3);

    const all3 = await svc.queryText(TextModel, 'roger dodger2 roger2 dodger');
    assert.hasSize(all3, 4);

    const all4 = await svc.queryText(TextModel, 'roger2 roger');
    assert.hasSize(all4, 4);
  }

  @Test()
  async validateStemming() {
    await this.saveAll(TextModel, [
      TextModel.from({ document: 'I was running from bear that was running as well' }),
      TextModel.from({ document: 'I ran at a bear, ferociously' }),
      TextModel.from({ document: 'We run from Bears fans on the weekend' })
    ]);
    const svc: MongoModelService = castTo(await this.service);

    const all4 = await svc.queryText(TextModel, 'run');
    assert.hasSize(all4, 2);
    assert.includes(all4[0].document, 'running as well');

    const all5 = await svc.queryText(TextModel, 'ran');
    assert.hasSize(all5, 1);

    const all6 = await svc.queryText(TextModel, 'bear');
    assert.hasSize(all6, 3);

    const all7 = await svc.queryText(TextModel, 'bear run');
    assert.hasSize(all7, 3);

    const all8 = await svc.queryText(TextModel, 'run from bear -ferocious');
    assert.hasSize(all8, 2);
  }
}
