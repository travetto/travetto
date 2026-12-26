import { brotliDecompressSync, createGunzip, gunzipSync, inflateSync } from 'node:zlib';

import { DependencyRegistryIndex } from '@travetto/di';
import { Registry } from '@travetto/registry';
import { type BinaryType, BinaryUtil, CodecUtil } from '@travetto/runtime';
import { assert, BeforeAll, Suite, Test } from '@travetto/test';
import { CompressInterceptor, WebRequest, WebResponse } from '@travetto/web';

@Suite()
class CompressInterceptorSuite {
  @BeforeAll()
  async init() {
    await Registry.init();
  }

  async compress({
    size,
    stream,
    requestHeaders,
    responseHeaders
  }: {
    size: number;
    requestHeaders?: Record<string, string>;
    responseHeaders?: Record<string, string>;
    stream?: boolean;
  }): Promise<WebResponse> {
    const interceptor = await DependencyRegistryIndex.getInstance(CompressInterceptor);
    interceptor.config.applies = true;

    let data: BinaryType = CodecUtil.fromUTF8String('A'.repeat(size));
    if (stream) {
      data = BinaryUtil.toBinaryStream(data);
    }

    try {
      return await interceptor.filter({
        request: new WebRequest({
          context: {
            path: '/',
            httpQuery: {},
            pathParams: {},
            httpMethod: 'POST',
            connection: {}
          },
          headers: requestHeaders
        }),
        next: async () => new WebResponse({ body: data, headers: responseHeaders }),
        config: interceptor.config
      });
    } catch (err) {
      if (err instanceof WebResponse) {
        throw err.body;
      } else {
        throw err;
      }
    }
  }

  @Test()
  async basicSmall() {
    const response = await this.compress({
      size: 3000,
      requestHeaders: { 'Accept-Encoding': 'gzip ' }
    });
    assert.ok(BinaryUtil.isBinaryArray(response.body));
    assert.strictEqual(response.body.byteLength, 3000);
  }

  @Test()
  async basic() {
    const response = await this.compress({
      size: 50000,
      requestHeaders: { 'Accept-Encoding': 'gzip' }
    });
    assert.ok(BinaryUtil.isBinaryArray(response.body));
    assert.lessThan(response.body.byteLength, 50000);
  }

  @Test()
  async basicNoCache() {
    const response = await this.compress({
      size: 50000,
      requestHeaders: { 'Accept-Encoding': 'gzip' },
      responseHeaders: { 'Cache-Control': 'no-transform' }
    });
    assert.ok(BinaryUtil.isBinaryArray(response.body));
    assert.strictEqual(response.body.byteLength, 50000);

    const response2 = await this.compress({
      size: 50000,
      requestHeaders: { 'Accept-Encoding': 'identity' }
    });
    assert.ok(BinaryUtil.isBinaryArray(response2.body));
    assert.strictEqual(response2.body.byteLength, 50000);
  }

  @Test()
  async basicUnknown() {
    await assert.rejects(
      () =>
        this.compress({
          size: 50000,
          requestHeaders: { 'Accept-Encoding': 'nonsense' }
        }),
      /nonsense is not supported/
    );
  }

  @Test()
  async basicBrotliNegotiate() {
    const response = await this.compress({
      size: 50000,
      requestHeaders: { 'Accept-Encoding': 'br,gzip' }
    });

    const body = response.body;
    assert.exists(body);
    assert.ok(BinaryUtil.isBinaryArray(body));
    assert.lessThan(body.byteLength, 50000);

    assert.doesNotThrow(() => brotliDecompressSync(body));

    assert.strictEqual(brotliDecompressSync(body).byteLength, 50000);
  }

  @Test()
  async basicGzipNegotiate() {
    const response = await this.compress({
      size: 50000,
      requestHeaders: { 'Accept-Encoding': 'gzip,br' }
    });

    const body = response.body;
    assert.exists(body);
    assert.ok(BinaryUtil.isBinaryArray(body));
    assert.lessThan(body.byteLength, 50000);

    assert.doesNotThrow(() => gunzipSync(body));

    assert.strictEqual(gunzipSync(body).byteLength, 50000);
  }

  @Test()
  async basicDeflateNegotiate() {
    const response = await this.compress({
      size: 50000,
      requestHeaders: { 'Accept-Encoding': 'deflate,gzip,br' }
    });

    const body = response.body;
    assert.exists(body);
    assert.ok(BinaryUtil.isBinaryArray(body));
    assert.lessThan(body.byteLength, 50000);

    assert.doesNotThrow(() => inflateSync(body));

    assert.strictEqual(inflateSync(body).byteLength, 50000);
  }

  @Test()
  async basicWeightedNegotiate() {
    const response = await this.compress({
      size: 50000,
      requestHeaders: { 'Accept-Encoding': 'deflate;q=0.1,gzip;q=0.1,br;q=2' }
    });

    const body = response.body;
    assert.exists(body);
    assert.ok(BinaryUtil.isBinaryArray(body));
    assert.lessThan(body.byteLength, 50000);

    assert.doesNotThrow(() => brotliDecompressSync(body));

    assert.strictEqual(brotliDecompressSync(body).byteLength, 50000);
  }

  @Test()
  async basicStream() {
    const response = await this.compress({
      size: 50000,
      stream: true,
      requestHeaders: { 'Accept-Encoding': 'deflate;q=0.1,gzip;q=3,br;q=1' }
    });

    assert.exists(response.body);
    assert.ok(BinaryUtil.isBinaryStream(response.body));

    const stream = createGunzip();
    BinaryUtil.pipeline(response.body, stream);
    const data = await BinaryUtil.toBinaryArray(stream);
    assert.strictEqual(data.byteLength, 50000);
  }
}
