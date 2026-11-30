import assert from 'node:assert';

import { DependencyRegistryIndex } from '@travetto/di';
import { Registry } from '@travetto/registry';
import { BinaryUtil, TimeUtil } from '@travetto/runtime';
import { BeforeAll, Suite, Test } from '@travetto/test';
import { EtagInterceptor, WebRequest, WebResponse } from '@travetto/web';

const makeData = () => BinaryUtil.makeBinaryArray(3000, '123');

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

    const post1 = await interceptor.filter({
      request: new WebRequest({ context: { path: '/', httpMethod: 'POST', connection: {} } }),
      config: interceptor.config,
      next: async () => new WebResponse({ body: data })
    });

    assert(post1.context.httpStatusCode !== 304);
    assert(post1.headers.has('ETag'));
    assert(post1.headers.get('ETag') === `"${interceptor.computeTag(data)}"`);

    const post2 = await interceptor.filter({
      request: new WebRequest({
        context: { path: '/', httpMethod: 'POST', connection: {} },
        headers: {
          'If-None-Match': post1.headers.get('ETag')
        }
      }),
      config: interceptor.config,
      next: async () => new WebResponse({ body: data })
    });

    assert(post2.context.httpStatusCode !== 304);
  }

  @Test()
  async get() {
    const interceptor = await DependencyRegistryIndex.getInstance(EtagInterceptor);
    interceptor.config.applies = true;
    interceptor.config.minimumSize = 1;

    const data = makeData();

    const get1 = await interceptor.filter({
      request: new WebRequest({
        context: { path: '/', httpMethod: 'GET', connection: {} },
        headers: {}
      }),
      config: { ...interceptor.config, cacheable: true },
      next: async () => new WebResponse({ body: data, headers: {} })
    });

    assert(get1.context.httpStatusCode !== 304);
    assert(get1.headers.has('ETag'));
    assert(get1.headers.get('ETag') === `"${interceptor.computeTag(data)}"`);

    const get2 = await interceptor.filter({
      request: new WebRequest({
        context: { path: '/', httpMethod: 'GET', connection: {} },
        headers: {
          'If-None-Match': get1.headers.get('ETag')
        }
      }),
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

    assert(get2.context.httpStatusCode === 304);
    assert(get2.headers.has('Content-Type'));
    assert(get2.headers.has('Etag'));
    assert(!get2.headers.has('Content-Length'));
  }

  @Test()
  async getCacheControl() {
    const interceptor = await DependencyRegistryIndex.getInstance(EtagInterceptor);
    interceptor.config.applies = true;

    const data = makeData();

    const get = await interceptor.filter({
      request: new WebRequest({
        context: { path: '/', httpMethod: 'GET', connection: {} },
        headers: {
          'Cache-Control': 'no-cache',
          Etag: `"${interceptor.computeTag(data)}"`
        }
      }),
      config: { ...interceptor.config, cacheable: true },
      next: async () => new WebResponse({ body: data, headers: {} })
    });

    assert(get.context.httpStatusCode !== 304);
  }

  @Test()
  async testExpires() {
    const interceptor = await DependencyRegistryIndex.getInstance(EtagInterceptor);
    interceptor.config.applies = true;
    interceptor.config.minimumSize = 1;

    const data = makeData();

    const get = await interceptor.filter({
      request: new WebRequest({
        context: { path: '/', httpMethod: 'GET', connection: {} },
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

    assert(get.context.httpStatusCode === 304);

    const get2 = await interceptor.filter({
      request: new WebRequest({
        context: { path: '/', httpMethod: 'GET', connection: {} },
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

    assert(get2.context.httpStatusCode === 304);
  }
}
