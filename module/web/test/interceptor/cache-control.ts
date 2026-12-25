import assert from 'node:assert/strict';

import { Suite, Test } from '@travetto/test';
import { CacheControl, Controller, Get, Patch, SetHeaders, WebResponse } from '@travetto/web';

import { LocalRequestDispatcher } from '@travetto/web/support/test/dispatcher.ts';
import { BaseWebSuite } from '@travetto/web/support/test/suite/base.ts';

@CacheControl('1w')
@Controller('/test/response')
class TestResponseCache {
  @CacheControl({ isPrivate: true, cacheableAge: 0 })
  @Get('/uncached')
  getUnCached() {
    return 'hello';
  }

  @CacheControl({ isPrivate: true })
  @Get('/uncached/override')
  getUnCachedOverride() {
    return 'hello-zz';
  }

  @CacheControl('1d', { isPrivate: true })
  @Get('/cached')
  getCached() {
    return 'hello';
  }

  @Patch('/uncached')
  getPatched() {
    return 'hello';
  }

  @Get('/special')
  @SetHeaders({
    'Cache-Control': 'orange'
  })
  getSpecial() {
    return 'hello';
  }

  @Get('/special2')
  getSpecial2() {
    return new WebResponse({
      headers: { 'cache-CONTROL': 'blue' }
    });
  }
}

@Suite()
class CacheControlInterceptorSuite extends BaseWebSuite {
  dispatcherType = LocalRequestDispatcher;

  @Test()
  async testUncachedGet() {
    const response = await this.request({
      context: {
        path: '/test/response/uncached',
        httpMethod: 'GET'
      }
    });

    assert.includes(response.headers, 'Cache-Control');
    assert.match(response.headers.get('Cache-Control')!, /no-store/);
  }

  @Test()
  async testCachedGet() {
    const response = await this.request({
      context: {
        path: '/test/response/cached',
        httpMethod: 'GET'
      }
    });

    assert.includes(response.headers, 'Cache-Control');
    assert.match(response.headers.get('Cache-Control')!, /max-age/);
    assert.match(response.headers.get('Cache-Control')!, /private/);
  }

  @Test()
  async testUncachedPatch() {
    const response = await this.request({
      context: {
        path: '/test/response/uncached',
        httpMethod: 'PATCH'
      }
    });

    assert.doesNotInclude(response.headers, 'Cache-Control');
  }

  @Test()
  async testUncachedGetOverride() {
    const response = await this.request({
      context: {
        path: '/test/response/uncached/override',
        httpMethod: 'GET'
      }
    });

    assert.includes(response.headers, 'Cache-Control');
    assert.strictEqual('private,max-age=604800', response.headers.get('Cache-Control'));
  }

  @Test()
  async testSpecial() {
    const response = await this.request({
      context: {
        path: '/test/response/special',
        httpMethod: 'GET'
      }
    });

    assert.includes(response.headers, 'Cache-Control');
    assert.strictEqual('orange', response.headers.get('Cache-Control'));

    const response2 = await this.request({
      context: {
        path: '/test/response/special2',
        httpMethod: 'GET'
      }
    });

    assert.includes(response2.headers, 'Cache-Control');
    assert.strictEqual('blue', response2.headers.get('Cache-Control'));
  }
}
