import assert from 'node:assert/strict';

import { DependencyRegistryIndex } from '@travetto/di';
import { Registry } from '@travetto/registry';
import { BeforeAll, Suite, Test } from '@travetto/test';
import { AsyncContextInterceptor, WebAsyncContext, WebRequest, WebResponse } from '@travetto/web';

@Suite()
class AsyncContextInterceptorSuite {
  @BeforeAll()
  async init() {
    await Registry.init();
  }

  @Test()
  async basicTest() {
    const interceptor = await DependencyRegistryIndex.getInstance(AsyncContextInterceptor);

    const request = new WebRequest({ context: { httpQuery: {}, pathParams: {}, path: '/', httpMethod: 'GET', connection: {} } });
    const response = await interceptor.filter({
      request,
      next: async () => {
        const ctx = await DependencyRegistryIndex.getInstance(WebAsyncContext);
        request.headers.set('Modified', '1');
        return new WebResponse({ body: ctx.request === request }); // We have the same instance
      },
      config: {}
    });

    assert.strictEqual(response.body, true);
    assert.strictEqual(request.headers.get('Modified'), '1');
  }
}
