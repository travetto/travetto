import assert from 'node:assert/strict';

import { Registry } from '@travetto/registry';
import type { Class } from '@travetto/runtime';
import { BeforeAll, Suite, Test } from '@travetto/test';
import { CacheControl, Controller, ControllerRegistryIndex, Patch, SetHeaders } from '@travetto/web';

@Controller('/test')
class TestController {
  @CacheControl('1s')
  @Patch('/a')
  async patch() {}

  @SetHeaders({ 'Content-Type': '20' })
  @CacheControl('500ms')
  @Patch('/b')
  async patchSmaller() {}
}

@Suite()
export class ConfigureTest {
  @BeforeAll()
  async init() {
    await Registry.init();
  }

  getEndpoint(cls: Class, idx: number) {
    return ControllerRegistryIndex.getConfig(cls).endpoints[idx];
  }

  @Test()
  async verifyMaxAge() {
    const endpoint = this.getEndpoint(TestController, 0);
    assert.strictEqual(endpoint.responseContext?.cacheableAge, 1);
    assert.notStrictEqual(endpoint.responseContext?.isPrivate, true);
    assert.notOk(endpoint.finalizedResponseHeaders?.has('Cache-Control'));
  }

  @Test()
  async verifyBadMaxAge() {
    const endpoint = this.getEndpoint(TestController, 1);
    assert.doesNotInclude(endpoint.finalizedResponseHeaders, 'Cache-Control');
    assert.strictEqual(endpoint.responseContext?.cacheableAge, 0);
  }

  @Test()
  async setMultipleHeaderS() {
    const { finalizedResponseHeaders: headers } = this.getEndpoint(TestController, 1);
    assert.doesNotInclude(headers, 'Cache-Control');
    assert.includes(headers, 'Content-Type');
    assert.strictEqual(headers?.get('Content-Type'), '20');
  }
}
