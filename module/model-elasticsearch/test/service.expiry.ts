import assert from 'node:assert';

import { NotFoundError } from '@travetto/model';
import { ElasticsearchModelConfig, ElasticsearchModelService } from '@travetto/model-elasticsearch';
import { Suite, Test } from '@travetto/test';

import { ExpiryUser, ModelExpirySuite } from '@travetto/model/support/test/expiry.ts';

@Suite()
class ElasticsearchExpirySuite extends ModelExpirySuite {
  serviceClass = ElasticsearchModelService;
  configClass = ElasticsearchModelConfig;

  @Test()
  async updatePartialImmediateExpiry() {
    const service = await this.service;
    const result = await service.upsert(
      ExpiryUser,
      ExpiryUser.from({
        expiresAt: this.timeFromNow('2s')
      })
    );
    assert(result instanceof ExpiryUser);

    const targetExpiry = this.timeFromNow(-100);
    const updated = await service.updatePartial(ExpiryUser, {
      id: result.id,
      expiresAt: targetExpiry
    });

    assert(updated instanceof ExpiryUser);
    assert.strictEqual(updated.id, result.id);
    assert.strictEqual(updated.expiresAt?.getTime(), targetExpiry.getTime());

    await assert.rejects(() => service.get(ExpiryUser, result.id), NotFoundError);
  }

  @Test()
  async updatePartialExpired() {
    const service = await this.service;
    const result = await service.upsert(
      ExpiryUser,
      ExpiryUser.from({
        expiresAt: this.timeFromNow(100)
      })
    );
    assert(result instanceof ExpiryUser);

    await this.wait(200);

    await assert.rejects(
      () =>
        service.updatePartial(ExpiryUser, {
          id: result.id,
          payload: 'updated'
        }),
      NotFoundError
    );
  }
}
