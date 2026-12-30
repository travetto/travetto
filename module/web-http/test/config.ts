import assert from 'node:assert/strict';

import { RuntimeError } from '@travetto/runtime';
import { Suite, Test } from '@travetto/test';
import { WebHttpConfig } from '@travetto/web-http';

@Suite()
export class WebHttpConfigTest {
  @Test()
  async verifyIpv4Endpoint() {
    const config = new WebHttpConfig();
    config.endpoint = '127.0.0.1:8080';
    await config.finalizeConfig();

    assert.strictEqual(config.host, '127.0.0.1');
    assert.strictEqual(config.port, 8080);
    assert.strictEqual(config.url, 'http://127.0.0.1:8080');
  }

  @Test()
  async verifyIpv6Endpoint() {
    const config = new WebHttpConfig();
    config.endpoint = '[::1]:8443';
    await config.finalizeConfig();

    assert.strictEqual(config.host, '::1');
    assert.strictEqual(config.port, 8443);
    assert.strictEqual(config.url, 'http://[::1]:8443');
  }

  @Test()
  async verifyEmptyHostEndpoint() {
    const config = new WebHttpConfig();
    config.endpoint = ':8080';
    await config.finalizeConfig();

    assert.ok(config.host);
    assert.strictEqual(config.port, 8080);
    assert.strictEqual(config.endpoint, `${config.host.includes(':') ? `[${config.host}]` : config.host}:8080`);
    assert.match(config.url, /^http:\/\/(127\.0\.0\.1|\[::1\]):8080$/);
  }

  @Test()
  async verifyInvalidEndpoints() {
    for (const invalid of ['127.0.0.1', '127.0.0.1:abc', 'not a valid endpoint']) {
      const config = new WebHttpConfig();
      config.endpoint = invalid;
      await assert.rejects(() => config.finalizeConfig(), RuntimeError);
    }
  }
}
