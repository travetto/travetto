import assert from 'node:assert/strict';

import { DependencyRegistryIndex } from '@travetto/di';
import { Registry } from '@travetto/registry';
import { BinaryUtil, CodecUtil } from '@travetto/runtime';
import { BeforeAll, Suite, Test, TestFixtures } from '@travetto/test';
import { BodyInterceptor, WebBodyUtil, WebError, WebRequest, WebResponse } from '@travetto/web';

@Suite()
class BodyInterceptorSuite {
  static buildRequest(contentType: string, body: unknown, length = -1): WebRequest {
    return new WebRequest({
      context: {
        path: '/',
        pathParams: {},
        httpQuery: {},
        httpMethod: 'POST',
        connection: {}
      },
      headers: {
        'Content-Type': contentType,
        ...(length >= 0 ? { 'Content-Length': length } : {})
      },
      body
    });
  }

  @BeforeAll()
  async init() {
    await Registry.init();
  }

  @Test()
  async basicJSON() {
    const interceptor = await DependencyRegistryIndex.getInstance(BodyInterceptor);
    const config = { ...interceptor.config, applies: true };

    const request = BodyInterceptorSuite.buildRequest(
      'application/json',
      WebBodyUtil.markRawBinary(CodecUtil.fromUTF8String('{ "hello": "world" }'))
    );

    const response = await interceptor.filter({
      request,
      next: async () => new WebResponse({ body: request.body }),
      config
    });

    assert.deepStrictEqual(response.body, { hello: 'world' });
  }

  @Test()
  async basicText() {
    const interceptor = await DependencyRegistryIndex.getInstance(BodyInterceptor);
    const config = { ...interceptor.config, applies: true };

    const request = BodyInterceptorSuite.buildRequest(
      'text/plain',
      WebBodyUtil.markRawBinary(CodecUtil.fromUTF8String('{ "hello": "world" }'))
    );

    const response = await interceptor.filter({
      request,
      next: async () => new WebResponse({ body: request.body }),
      config
    });

    assert.deepStrictEqual(`${response.body}`, '{ "hello": "world" }');
  }

  @Test()
  async basicBinary() {
    const interceptor = await DependencyRegistryIndex.getInstance(BodyInterceptor);
    const config = { ...interceptor.config, applies: true };

    const stream = BinaryUtil.toReadableStream(BinaryUtil.makeBinaryArray(1000, 'A'));
    const request = BodyInterceptorSuite.buildRequest('image/jpeg', WebBodyUtil.markRawBinary(stream));

    const response = await interceptor.filter({
      request,
      next: async () => new WebResponse({ body: request.body }),
      config
    });

    const responseBuffer = await BinaryUtil.toBinaryArray(WebBodyUtil.toBinaryMessage(response).body!);
    assert.strictEqual(responseBuffer.byteLength, 1000);
    assert(!BinaryUtil.binaryArrayToBuffer(responseBuffer).some(x => x !== 65));
  }

  @Test()
  async basicTextEncoding() {
    const interceptor = await DependencyRegistryIndex.getInstance(BodyInterceptor);
    const config = { ...interceptor.config, applies: true };

    const fixtures = new TestFixtures();
    const koreanInput = await fixtures.readBinaryArray('/korean.eu-ckr.txt');
    const koreanOutput = await fixtures.readBinaryArray('/korean.utf8.txt');

    const request = BodyInterceptorSuite.buildRequest('text/plain; charset=euc-kr', WebBodyUtil.markRawBinary(koreanInput));

    const response = await interceptor.filter({
      request,
      next: async () => new WebResponse({ body: request.body }),
      config
    });

    const responseBuffer = await BinaryUtil.toBinaryArray(WebBodyUtil.toBinaryMessage(response).body!);
    assert.strictEqual(responseBuffer.byteLength, koreanOutput.byteLength);
  }

  @Test()
  async basicTextEncodingSkipped() {
    const interceptor = await DependencyRegistryIndex.getInstance(BodyInterceptor);
    const config = { ...interceptor.config, applies: true };

    const fixtures = new TestFixtures();
    const koreanInput = await fixtures.readBinaryArray('/korean.eu-ckr.txt');

    const request = BodyInterceptorSuite.buildRequest('binary/ignore', WebBodyUtil.markRawBinary(koreanInput));

    const response = await interceptor.filter({
      request,
      next: async () => new WebResponse({ body: request.body }),
      config
    });

    const responseBuffer = await BinaryUtil.toBinaryArray(WebBodyUtil.toBinaryMessage(response).body!);
    assert.strictEqual(responseBuffer.byteLength, koreanInput.byteLength);
  }

  @Test()
  async basicTextEncodingWrong() {
    const interceptor = await DependencyRegistryIndex.getInstance(BodyInterceptor);
    const config = { ...interceptor.config, applies: true };

    const fixtures = new TestFixtures();
    const koreanInput = await fixtures.readBinaryArray('/korean.eu-ckr.txt');

    const request = BodyInterceptorSuite.buildRequest(
      'text/plain', // Will use utf8
      WebBodyUtil.markRawBinary(koreanInput)
    );

    const response = await interceptor.filter({
      request,
      next: async () => new WebResponse({ body: request.body }),
      config
    });

    const responseBuffer = await BinaryUtil.toBinaryArray(WebBodyUtil.toBinaryMessage(response).body!);
    const textDecoder = new TextDecoder('utf8');
    assert.strictEqual(responseBuffer.byteLength, CodecUtil.fromUTF8String(textDecoder.decode(koreanInput)).byteLength);
  }

  @Test()
  async basicTextEncodingInvalid() {
    const interceptor = await DependencyRegistryIndex.getInstance(BodyInterceptor);
    const config = { ...interceptor.config, applies: true };

    const request = BodyInterceptorSuite.buildRequest(
      'text/plain; charset=orange',
      WebBodyUtil.markRawBinary(BinaryUtil.makeBinaryArray(0))
    );

    await assert.rejects(
      () =>
        interceptor.filter({
          request,
          next: async () => new WebResponse({ body: request.body }),
          config
        }),
      e => e instanceof WebError && e.details.statusCode === 415
    );
  }

  @Test()
  async lengthEnforced() {
    const interceptor = await DependencyRegistryIndex.getInstance(BodyInterceptor);
    const config = { ...interceptor.config, applies: true, limit: '10kb' as const };

    await assert.rejects(
      () =>
        interceptor.filter({
          request: BodyInterceptorSuite.buildRequest('text/plain', WebBodyUtil.markRawBinary(BinaryUtil.makeBinaryArray(20000)), 20000),
          next: async () => null!,
          config
        }),
      e => e instanceof WebError && e.details.statusCode === 413
    );

    await assert.rejects(
      () =>
        interceptor.filter({
          request: BodyInterceptorSuite.buildRequest('text/plain', WebBodyUtil.markRawBinary(BinaryUtil.makeBinaryArray(20000))),
          next: async () => null!,
          config
        }),
      e => e instanceof WebError && e.details.statusCode === 413
    );
  }

  @Test()
  async lengthMismatched() {
    const interceptor = await DependencyRegistryIndex.getInstance(BodyInterceptor);
    const config = { ...interceptor.config, applies: true, limit: '50kb' as const };

    await assert.rejects(
      () =>
        interceptor.filter({
          request: BodyInterceptorSuite.buildRequest('text/plain', WebBodyUtil.markRawBinary(BinaryUtil.makeBinaryArray(20001)), 20000),
          next: async () => null!,
          config
        }),
      e => e instanceof WebError && e.details.statusCode === 400 && e.message.includes(' match ')
    );
  }
}
