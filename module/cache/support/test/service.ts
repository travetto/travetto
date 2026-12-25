import assert from 'node:assert/strict';
import timers from 'node:timers/promises';

import { Inject, Injectable } from '@travetto/di';
import type { ModelExpirySupport } from '@travetto/model';
import { ModelIndexedUtil } from '@travetto/model-indexed';
import { type Class, castTo } from '@travetto/runtime';
import { Schema } from '@travetto/schema';
import { Suite, Test } from '@travetto/test';

import { InjectableSuite } from '@travetto/di/support/test/suite.ts';
import { ModelSuite } from '@travetto/model/support/test/suite.ts';

import { Cache, EvictCache } from '../../src/decorator.ts';
import type { CacheService } from '../../src/service.ts';
import { CacheModelSymbol } from '../../src/types.ts';

@Schema()
class User {}

@Injectable()
class SampleService {
  @Inject()
  source: CacheService;

  @Cache('source', { maxAge: 10 })
  async cullable(num: number) {
    return num * 2;
  }

  @Cache('source')
  async basic(num: number) {
    await timers.setTimeout(100);
    return num * 2;
  }

  @Cache('source', '500ms')
  async agesQuickly(num: number) {
    await timers.setTimeout(100);
    return num * 3;
  }

  @Cache('source', 200, { extendOnAccess: true })
  async ageExtension(num: number) {
    await timers.setTimeout(100);
    return num * 3;
  }

  @Cache('source')
  async complexInput(config: object, size: number) {
    await timers.setTimeout(100);
    return { length: Object.keys(config).length, size };
  }

  @Cache('source', { key: config => config.a })
  async customKey(config: object, size: number) {
    await timers.setTimeout(100);
    return { length: Object.keys(config).length, size };
  }

  @Cache('source', { keySpace: 'user.id', reinstate: x => User.from(castTo(x)) })
  async getUser(userId: string) {
    await timers.setTimeout(105);

    return {
      id: userId,
      date: Date.now()
    };
  }

  @EvictCache('source', { keySpace: 'user.id' })
  async deleteUser(userId: string) {
    await timers.setTimeout(100);
    return true;
  }

  async deleteAllUsers() {
    this.source.deleteAll('user.id');
    await timers.setTimeout(100);
    return true;
  }
}

@Suite()
@ModelSuite(CacheModelSymbol)
@InjectableSuite()
export abstract class CacheServiceSuite {
  serviceClass: Class<ModelExpirySupport>;
  configClass: Class;

  baseLatency = 10;

  @Inject()
  testService: SampleService;

  @Test()
  async basic() {
    const service = this.testService;
    let start = Date.now();
    let res = await service.basic(10);
    let diff = Date.now() - start;
    assert.greaterThan(diff, 75);
    assert.strictEqual(res, 20);

    start = Date.now();
    res = await service.basic(10);
    diff = Date.now() - start;
    assert.lessThan(diff, 100 + this.baseLatency);
    assert.strictEqual(res, 20);
  }

  @Test()
  async aging() {
    const service = this.testService;

    let start = Date.now();
    let res = await service.agesQuickly(10);
    let diff = Date.now() - start;
    assert.greaterThan(diff, 75);
    assert.strictEqual(res, 30);

    await timers.setTimeout(510);

    start = Date.now();
    res = await service.agesQuickly(10);
    diff = Date.now() - start;
    assert.greaterThan(diff, 75);
    assert.strictEqual(res, 30);
  }

  @Test()
  async ageWithExtension() {
    const service = this.testService;

    let start = Date.now();
    let res = await service.ageExtension(10);
    let diff = Date.now() - start;
    assert.greaterThan(diff, 75);
    assert.strictEqual(res, 30);

    for (let i = 0; i < 2; i += 1) {
      await timers.setTimeout(55);

      start = Date.now();
      res = await service.ageExtension(10);
      diff = Date.now() - start;
      assert.lessThan(diff, 100 + this.baseLatency);
      assert.strictEqual(res, 30);
    }

    await timers.setTimeout(210);
    start = Date.now();
    res = await service.ageExtension(10);
    diff = Date.now() - start;
    assert.greaterThan(diff, 75);
    assert.strictEqual(res, 30);
  }

  @Test()
  async complex() {
    const service = this.testService;

    const val = await service.complexInput({ a: 5, b: 20 }, 20);
    const val2 = await service.complexInput({ a: 5, b: 20 }, 20);
    assert.deepStrictEqual(val, val2);

    const val3 = await service.complexInput({ a: /abc/ }, 20);
    const val4 = await service.complexInput({ a: /cde/ }, 20);
    const val5 = await service.complexInput({ a: /abc/ }, 20);
    assert.notStrictEqual(val3, val4);
    assert.deepStrictEqual(val3, val5);
  }

  @Test()
  async customKey() {
    const service = this.testService;

    const val4 = await service.customKey({ a: 5, b: 20 }, 20);
    const val5 = await service.customKey({ b: 5, a: 20 }, 30);
    assert.notStrictEqual(val4, val5);

    const val6 = await service.customKey({ a: 5, b: 100 }, 50);
    assert.deepStrictEqual(val4, val6);
  }

  @Test()
  async reinstating() {
    const service = this.testService;

    const user = await service.getUser('200');
    assert.instanceOf(user, User);
    const user2 = await service.getUser('200');
    assert.instanceOf(user2, User);
    assert.notStrictEqual(user, user2);
  }

  @Test()
  async eviction() {
    const service = this.testService;

    await service.getUser('200');
    const start = Date.now();
    await service.getUser('200');
    assert.lessThanOrEqual(Date.now() - start, this.baseLatency + 100);

    await service.deleteUser('200');
    const start2 = Date.now();
    await service.getUser('200');
    assert.greaterThanOrEqual(Date.now() - start2, 100);

    // First time is free
    await service.deleteUser('200');

    await assert.doesNotReject(() => service.deleteUser('200'));
  }

  @Test()
  async allEviction() {
    if (!ModelIndexedUtil.isSupported(this.serviceClass.prototype)) {
      return;
    }

    const service = this.testService;

    // Prime cache
    for (let i = 0; i < 10; i += 1) {
      const start = Date.now();
      await service.getUser(`${i}`);
      assert.greaterThanOrEqual(Date.now() - start, 100);
    }

    // Read cache
    for (let i = 0; i < 10; i += 1) {
      const start = Date.now();
      await service.getUser(`${i}`);
      assert.lessThanOrEqual(Date.now() - start, this.baseLatency + 100);
    }

    await service.deleteAllUsers();

    // Prime cache
    for (let i = 0; i < 10; i += 1) {
      const start = Date.now();
      await service.getUser(`${i}`);
      assert.greaterThanOrEqual(Date.now() - start, 100);
    }

    // Read cache
    for (let i = 0; i < 10; i += 1) {
      const start = Date.now();
      await service.getUser(`${i}`);
      assert.lessThanOrEqual(Date.now() - start, this.baseLatency + 100);
    }
  }
}
