import assert from 'node:assert/strict';

import { Registry } from '@travetto/registry';
import { BeforeAll, Suite, Test } from '@travetto/test';
import { CorsConfig, CorsInterceptor, HTTP_METHODS, WebRequest, WebResponse } from '@travetto/web';

@Suite()
class CorsInterceptorSuite {
  @BeforeAll()
  async init() {
    await Registry.init();
  }

  @Test()
  async basicTest() {
    const interceptor = new CorsInterceptor();
    interceptor.config = CorsConfig.from({});
    interceptor.finalizeConfig({ config: interceptor.config, endpoint: undefined! });

    const response = await interceptor.filter({
      request: new WebRequest(),
      next: async () => new WebResponse(),
      config: interceptor.config
    });

    assert.includes(response.headers, 'Access-Control-Allow-Origin');
    assert.strictEqual(response.headers.get('Access-Control-Allow-Origin'), '*');

    assert.includes(response.headers, 'Access-Control-Allow-Methods');
    assert.deepStrictEqual(response.headers.getList('Access-Control-Allow-Methods'), Object.keys(HTTP_METHODS));

    assert.includes(response.headers, 'Access-Control-Allow-Headers');
    assert.strictEqual(response.headers.get('Access-Control-Allow-Headers'), '*');

    assert.includes(response.headers, 'Access-Control-Allow-Credentials');
    assert.strictEqual(response.headers.get('Access-Control-Allow-Credentials'), 'false');

    const res2 = await interceptor.filter({
      request: new WebRequest({
        headers: {
          'Access-Control-Request-Headers': ['ETag', 'BTag']
        }
      }),
      next: async () => new WebResponse(),
      config: interceptor.config
    });

    assert.includes(res2.headers, 'Access-Control-Allow-Headers');
    assert.deepStrictEqual(res2.headers.getList('Access-Control-Allow-Headers'), ['ETag', 'BTag']);
  }

  @Test()
  async customized() {
    const interceptor = new CorsInterceptor();
    interceptor.config = CorsConfig.from({
      methods: ['GET', 'PATCH'],
      origins: ['google.com', 'google-fake.com'],
      headers: ['Content-Type', 'Accept'],
      credentials: true
    });
    interceptor.finalizeConfig({ config: interceptor.config, endpoint: undefined! });

    const response = await interceptor.filter({
      request: new WebRequest({
        headers: {
          Origin: 'google.com'
        }
      }),
      next: async () => new WebResponse(),
      config: interceptor.config
    });

    assert.includes(response.headers, 'Access-Control-Allow-Origin');
    assert.deepStrictEqual(response.headers.getList('Access-Control-Allow-Origin'), ['google.com']);

    assert.includes(response.headers, 'Access-Control-Allow-Methods');
    assert.deepStrictEqual(response.headers.getList('Access-Control-Allow-Methods'), ['GET', 'PATCH']);

    assert.includes(response.headers, 'Access-Control-Allow-Headers');
    assert.deepStrictEqual(response.headers.getList('Access-Control-Allow-Headers'), ['Content-Type', 'Accept']);

    assert.includes(response.headers, 'Access-Control-Allow-Credentials');
    assert.strictEqual(response.headers.get('Access-Control-Allow-Credentials'), 'true');
  }

  @Test()
  async unsupportedOrigin() {
    const interceptor = new CorsInterceptor();
    interceptor.config = CorsConfig.from({
      methods: ['GET', 'PATCH'],
      origins: ['google.com', 'google-fake.com'],
      headers: ['Content-Type', 'Accept'],
      credentials: true
    });
    interceptor.finalizeConfig({ config: interceptor.config, endpoint: undefined! });

    const response = await interceptor.filter({
      request: new WebRequest({
        headers: {
          Origin: 'google2.com'
        }
      }),
      next: async () => new WebResponse(),
      config: interceptor.config
    });

    assert.doesNotInclude(response.headers, 'Access-Control-Allow-Origin');
    assert.doesNotInclude(response.headers, 'Access-Control-Allow-Methods');
    assert.doesNotInclude(response.headers, 'Access-Control-Allow-Headers');
    assert.doesNotInclude(response.headers, 'Access-Control-Allow-Credentials');
  }
}
