import assert from 'node:assert/strict';

import { DependencyRegistryIndex } from '@travetto/di';
import { Registry } from '@travetto/registry';
import { BinaryUtil, TimeUtil } from '@travetto/runtime';
import { BeforeAll, Suite, Test } from '@travetto/test';
import { EtagInterceptor, WebRequest, WebResponse } from '@travetto/web';

const makeData = () => BinaryUtil.makeBinaryArray(3000, '123');
const makeContext = () => ({ httpQuery: {}, pathParams: {}, path: '/', httpMethod: 'POST', connection: {} }) as const;

@Suite()
class EtagInterceptorSuite {
  @BeforeAll()
  async init() {
    await Registry.init();
  }

  @Test()
  async post() {
    const interceptor = await DependencyRegistryIndex.getInstance(EtagInterceptor);
    interceptor.config.applies = true;
    interceptor.config.minimumSize = 1;

    const data = makeData();
    const context = makeContext();

    const post1 = await interceptor.filter({
      request: new WebRequest({ context }),
      config: interceptor.config,
      next: async () => new WebResponse({ body: data })
    });

    assert.notStrictEqual(post1.context.httpStatusCode, 304);
    assert.includes(post1.headers, 'ETag');
    assert.strictEqual(post1.headers.get('ETag'), `"${interceptor.computeTag(data)}"`);

    const post2 = await interceptor.filter({
      request: new WebRequest({ context, headers: { 'If-None-Match': post1.headers.get('ETag') } }),
      config: interceptor.config,
      next: async () => new WebResponse({ body: data })
    });

    assert.notStrictEqual(post2.context.httpStatusCode, 304);
  }

  @Test()
  async get() {
    const interceptor = await DependencyRegistryIndex.getInstance(EtagInterceptor);
    interceptor.config.applies = true;
    interceptor.config.minimumSize = 1;

    const data = makeData();
    const context = makeContext();

    const get1 = await interceptor.filter({
      request: new WebRequest({ context, headers: {} }),
      config: { ...interceptor.config, cacheable: true },
      next: async () => new WebResponse({ body: data, headers: {} })
    });

    assert.notStrictEqual(get1.context.httpStatusCode, 304);
    assert.includes(get1.headers, 'ETag');
    assert.strictEqual(get1.headers.get('ETag'), `"${interceptor.computeTag(data)}"`);

    const get2 = await interceptor.filter({
      request: new WebRequest({ context: makeContext(), headers: { 'If-None-Match': get1.headers.get('ETag') } }),
      config: { ...interceptor.config, cacheable: true },
      next: async () =>
        new WebResponse({
          body: data,
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': '1000'
          }
        })
    });

    assert.strictEqual(get2.context.httpStatusCode, 304);
    assert.includes(get2.headers, 'Content-Type');
    assert.includes(get2.headers, 'Etag');
    assert.doesNotInclude(get2.headers, 'Content-Length');
  }

  @Test()
  async getCacheControl() {
    const interceptor = await DependencyRegistryIndex.getInstance(EtagInterceptor);
    interceptor.config.applies = true;

    const data = makeData();
    const context = makeContext();

    const get = await interceptor.filter({
      request: new WebRequest({
        context,
        headers: {
          'Cache-Control': 'no-cache',
          Etag: `"${interceptor.computeTag(data)}"`
        }
      }),
      config: { ...interceptor.config, cacheable: true },
      next: async () => new WebResponse({ body: data, headers: {} })
    });

    assert.notStrictEqual(get.context.httpStatusCode, 304);
  }

  @Test()
  async testExpires() {
    const interceptor = await DependencyRegistryIndex.getInstance(EtagInterceptor);
    interceptor.config.applies = true;
    interceptor.config.minimumSize = 1;

    const data = makeData();
    const context = makeContext();

    const get = await interceptor.filter({
      request: new WebRequest({
        context,
        headers: {
          'If-Modified-Since': TimeUtil.fromNow('1y').toUTCString(),
          'If-None-Match': `"${interceptor.computeTag(data)}"`
        }
      }),
      config: { ...interceptor.config, cacheable: true },
      next: async () =>
        new WebResponse({
          body: data,
          headers: {
            'Last-Modified': TimeUtil.fromNow('-1y').toUTCString()
          }
        })
    });

    assert.strictEqual(get.context.httpStatusCode, 304);

    const get2 = await interceptor.filter({
      request: new WebRequest({
        context,
        headers: {
          'If-Modified-Since': TimeUtil.fromNow('-1y').toUTCString(),
          'If-None-Match': `"${interceptor.computeTag(data)}"`
        }
      }),
      config: { ...interceptor.config, cacheable: true },
      next: async () =>
        new WebResponse({
          body: data,
          headers: {
            'Last-Modified': TimeUtil.fromNow('1y').toUTCString()
          }
        })
    });

    assert.strictEqual(get2.context.httpStatusCode, 304);
  }
}
