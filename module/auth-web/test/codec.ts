import assert from 'node:assert/strict';

import { type AuthContextInterceptor, CommonPrincipalCodecSymbol, type JWTPrincipalCodec, type WebAuthConfig } from '@travetto/auth-web';
import { Inject } from '@travetto/di';
import { JSONUtil } from '@travetto/runtime';
import { Suite, Test } from '@travetto/test';
import { WebResponse } from '@travetto/web';

import { InjectableSuite } from '@travetto/di/support/test/suite.ts';

@Suite()
@InjectableSuite()
export class CodecTest {
  @Inject()
  interceptor: AuthContextInterceptor;

  @Inject(CommonPrincipalCodecSymbol)
  codec: JWTPrincipalCodec;

  @Inject()
  config: WebAuthConfig;

  @Test()
  async testHeader() {
    const response = new WebResponse();
    this.interceptor.config.mode = 'header';

    await this.interceptor.codec.encode(response, {
      id: 'true',
      details: {
        data: 'hello'
      }
    });

    assert.includes(response.headers, 'Authorization');
  }

  @Test()
  async testHeaderMissing() {
    const response = new WebResponse();
    this.interceptor.config.mode = 'header';

    await this.interceptor.codec.encode(response, undefined);

    assert.doesNotInclude(response.headers, 'Authorization');
  }

  @Test()
  async keyRotation() {
    this.interceptor.config.keyMap.orange = {
      id: 'orange',
      key: 'green',
      binaryKey: new TextEncoder().encode('green')
    };

    const token = await this.codec.create(
      {
        id: 'bob',
        details: {}
      },
      'orange'
    );

    await assert.doesNotReject(() => this.codec.verify(token));

    await assert.rejects(() =>
      this.codec.create(
        {
          id: 'bob',
          details: {}
        },
        'orange2'
      )
    );

    const token1 = await this.codec.create(
      {
        id: 'bob',
        details: {}
      },
      'orange'
    );

    const token2 = await this.codec.create({
      id: 'bob',
      details: {}
    });

    const sig1: { kid: string } = JSONUtil.fromBase64(token1.split('.')[0]);
    const sig2: { kid: string } = JSONUtil.fromBase64(token2.split('.')[0]);
    assert.notStrictEqual(sig1.kid, sig2.kid);
    assert.strictEqual(sig1.kid, 'orange');
  }
}
