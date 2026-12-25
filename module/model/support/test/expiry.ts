import assert from 'node:assert/strict';
import timers from 'node:timers/promises';

import { type TimeSpan, TimeUtil } from '@travetto/runtime';
import { Suite, Test } from '@travetto/test';

import { NotFoundError } from '../../src/error/not-found.ts';
import { ExpiresAt, Model } from '../../src/registry/decorator.ts';
import type { ModelExpirySupport } from '../../src/types/expiry.ts';
import { ModelExpiryUtil } from '../../src/util/expiry.ts';
import { BaseModelSuite } from './base.ts';

@Model('expiry-user')
export class ExpiryUser {
  id: string;
  @ExpiresAt()
  expiresAt?: Date;
  payload?: string;
}

const TEN_ITEMS = Array(10).fill(0);

@Suite()
export abstract class ModelExpirySuite extends BaseModelSuite<ModelExpirySupport> {
  delayFactor: number = 1;

  async wait(input: TimeSpan | number | string) {
    await timers.setTimeout(TimeUtil.duration(input, 'ms') * this.delayFactor);
  }

  timeFromNow(input: TimeSpan | number | string) {
    return TimeUtil.fromNow(TimeUtil.duration(input, 'ms') * this.delayFactor);
  }

  @Test()
  async basic() {
    const service = await this.service;
    const result = await service.upsert(
      ExpiryUser,
      ExpiryUser.from({
        expiresAt: this.timeFromNow('2s')
      })
    );
    assert.instanceOf(result, ExpiryUser);

    const expiry = ModelExpiryUtil.getExpiryState(ExpiryUser, await service.get(ExpiryUser, result.id));
    assert.isNotOk(expiry.expired);
  }

  @Test()
  async aging() {
    const service = await this.service;
    const result = await service.upsert(
      ExpiryUser,
      ExpiryUser.from({
        expiresAt: this.timeFromNow(100)
      })
    );

    assert.instanceOf(result, ExpiryUser);

    await this.wait(200);

    await assert.rejects(() => service.get(ExpiryUser, result.id), NotFoundError);
  }

  @Test()
  async updateExpired() {
    const service = await this.service;
    const result = await service.upsert(
      ExpiryUser,
      ExpiryUser.from({
        expiresAt: this.timeFromNow(100)
      })
    );

    assert.instanceOf(result, ExpiryUser);

    await this.wait(200);

    await assert.rejects(() => service.update(ExpiryUser, ExpiryUser.from({ id: result.id })), NotFoundError);
  }

  @Test()
  async ageWithExtension() {
    const service = await this.service;
    const result = await service.upsert(
      ExpiryUser,
      ExpiryUser.from({
        expiresAt: this.timeFromNow('2s')
      })
    );
    assert.instanceOf(result, ExpiryUser);

    await this.wait(50);

    assert.isNotOk(ModelExpiryUtil.getExpiryState(ExpiryUser, await service.get(ExpiryUser, result.id)).expired);

    await service.updatePartial(ExpiryUser, {
      id: result.id,
      expiresAt: this.timeFromNow(100)
    });

    await this.wait(200);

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

    assert.instanceOf(result, ExpiryUser);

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

  @Test()
  async updatePartialImmediateExpiry() {
    const service = await this.service;
    const result = await service.upsert(
      ExpiryUser,
      ExpiryUser.from({
        expiresAt: this.timeFromNow('2s')
      })
    );
    assert.instanceOf(result, ExpiryUser);

    const targetExpiry = this.timeFromNow(-100);
    const updated = await service.updatePartial(ExpiryUser, {
      id: result.id,
      expiresAt: targetExpiry
    });

    assert.instanceOf(updated, ExpiryUser);
    assert.strictEqual(updated.id, result.id);
    assert.strictEqual(updated.expiresAt?.getTime(), targetExpiry.getTime());

    await this.wait(50);

    await assert.rejects(() => service.get(ExpiryUser, result.id), NotFoundError);
  }

  @Test()
  async culling() {
    const service = await this.service;

    let total: number;

    total = await this.getSize(ExpiryUser);
    assert.strictEqual(total, 0);

    // Create
    await this.saveAll(
      ExpiryUser,
      TEN_ITEMS.map((_, i) => ExpiryUser.from({ expiresAt: this.timeFromNow(300 + i * this.delayFactor) }))
    );

    // Let expire
    await this.wait(1);

    total = await this.getSize(ExpiryUser);
    assert.strictEqual(total, 10);

    // Let expire
    await this.wait(400);

    total = await this.getSize(ExpiryUser);
    assert.strictEqual(total, 0);

    total = await this.getSize(ExpiryUser);
    assert.strictEqual(total, 0);
  }
}
