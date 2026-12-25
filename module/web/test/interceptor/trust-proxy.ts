import assert from 'node:assert/strict';

import { DependencyRegistryIndex } from '@travetto/di';
import { Registry } from '@travetto/registry';
import { BeforeAll, Suite, Test } from '@travetto/test';
import { TrustProxyInterceptor, WebRequest, WebResponse } from '@travetto/web';

const makeContext = () =>
  ({ httpMethod: 'GET', path: '/', httpQuery: {}, pathParams: {}, connection: { ip: 'green', httpProtocol: 'http' } }) as const;

@Suite()
class TrustProxyInterceptorSuite {
  @BeforeAll()
  async init() {
    await Registry.init();
  }

  @Test()
  async simpleTest() {
    const interceptor = await DependencyRegistryIndex.getInstance(TrustProxyInterceptor);
    interceptor.config.applies = true;

    const request = new WebRequest({
      context: makeContext(),
      headers: { 'X-Forwarded-Proto': 'blah' }
    });

    await interceptor.filter({
      request,
      config: interceptor.config,
      next: async () => new WebResponse()
    });

    assert.strictEqual(request.context.connection.ip, 'green');
    assert.doesNotInclude(request.headers, 'X-Forwarded-Proto');
  }

  @Test()
  async overrideFail() {
    const interceptor = await DependencyRegistryIndex.getInstance(TrustProxyInterceptor);
    interceptor.config.applies = true;
    const request = new WebRequest({
      context: makeContext(),
      headers: {
        'X-Forwarded-For': 'blue',
        'X-Forwarded-Proto': 'blah'
      }
    });

    await interceptor.filter({
      request,
      config: interceptor.config,
      next: async () => new WebResponse()
    });

    assert.strictEqual(request.context.connection.ip, 'green');
    assert.doesNotInclude(request.headers, 'X-Forwarded-For');
    assert.doesNotInclude(request.headers, 'X-Forwarded-Proto');
  }

  @Test()
  async overrideSuccess() {
    const interceptor = await DependencyRegistryIndex.getInstance(TrustProxyInterceptor);
    interceptor.config.applies = true;
    const request = new WebRequest({
      context: makeContext(),
      headers: {
        'X-Forwarded-For': 'blue',
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-Host': 'google.com'
      }
    });

    await interceptor.filter({
      request,
      config: { ...interceptor.config, ips: ['green'] },
      next: async () => new WebResponse()
    });

    assert.strictEqual(request.context.connection.ip, 'blue');
    assert.strictEqual(request.context.connection.host, 'google.com');
    assert.strictEqual(request.context.connection.httpProtocol, 'https');
    assert.doesNotInclude(request.headers, 'X-Forwarded-For');
    assert.doesNotInclude(request.headers, 'X-Forwarded-Proto');
    assert.doesNotInclude(request.headers, 'X-Forwarded-Host');
  }

  @Test()
  async wildcard() {
    const interceptor = await DependencyRegistryIndex.getInstance(TrustProxyInterceptor);
    interceptor.config.applies = true;
    const request = new WebRequest({
      context: makeContext(),
      headers: {
        'X-Forwarded-For': 'blue'
      }
    });

    await interceptor.filter({
      request,
      config: { ...interceptor.config, ips: ['*'] },
      next: async () => new WebResponse()
    });

    assert.strictEqual(request.context.connection.ip, 'blue');
    assert.doesNotInclude(request.headers, 'X-Forwarded-For');
  }
}
