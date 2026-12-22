import assert from 'node:assert';

import { OidcAuthenticator, OidcStateCodec, type OidcTransaction } from '@travetto/auth-web-oidc';
import { Suite, Test } from '@travetto/test';
import { type WebFilterContext, WebRequest, WebResponse } from '@travetto/web';

function createContext(httpQuery: Record<string, string> = {}, cookieHeader?: string): WebFilterContext {
  const headers: Record<string, string> = {};
  if (cookieHeader) {
    headers.Cookie = cookieHeader;
  }
  const request = new WebRequest({
    headers,
    context: {
      path: '/auth/oidc',
      pathParams: {},
      httpQuery,
      httpMethod: 'GET',
      connection: { host: 'localhost', port: 3000, httpProtocol: 'http' }
    }
  });
  return { request };
}

@Suite()
class OidcStateCodecSuite {
  @Test()
  async verifyEncodeDecode() {
    const codec = new OidcStateCodec({
      secret: 'test-secret',
      cookieName: 'trv_oidc_state',
      cookieSecure: false,
      maxAgeSeconds: 600
    });

    const transaction: OidcTransaction = {
      state: 'state-value',
      nonce: 'nonce-value',
      codeVerifier: 'verifier-value',
      createdAt: Date.now(),
      returnTo: '/dashboard'
    };

    const encoded = await codec.encode(transaction);
    const decoded = await codec.decode(encoded);
    assert.deepStrictEqual(decoded, transaction);
  }

  @Test()
  async verifyRejectsTamperedOrExpired() {
    const codec = new OidcStateCodec({
      secret: 'test-secret',
      cookieName: 'trv_oidc_state',
      cookieSecure: false,
      maxAgeSeconds: 60
    });

    const transaction: OidcTransaction = {
      state: 'state-value',
      nonce: 'nonce-value',
      codeVerifier: 'verifier-value',
      createdAt: Date.now()
    };

    const encoded = await codec.encode(transaction);
    assert.strictEqual(await codec.decode(`${encoded}tampered`), undefined);

    const expired = await codec.encode({ ...transaction, createdAt: Date.now() - 120_000 });
    assert.strictEqual(await codec.decode(expired), undefined);
  }

  @Test()
  async verifyCookieHelpers() {
    const codec = new OidcStateCodec({
      secret: 'test-secret',
      cookieName: 'trv_oidc_state',
      cookieSecure: true,
      maxAgeSeconds: 300
    });

    const setHeader = codec.buildSetCookieHeader('payload.signature');
    assert(setHeader.includes('trv_oidc_state=payload.signature'));
    assert(setHeader.includes('HttpOnly'));
    assert(setHeader.includes('SameSite=Lax'));
    assert(setHeader.includes('Secure'));
    assert(setHeader.includes('Max-Age=300'));

    const clearHeader = codec.buildClearCookieHeader();
    assert(clearHeader.includes('Max-Age=0'));

    const context = createContext({}, 'other=1; trv_oidc_state=payload.signature');
    assert.strictEqual(codec.readCookie(context.request), 'payload.signature');
  }
}

@Suite()
class OidcAuthenticatorSuite {
  @Test()
  async verifyCallbackUrlConstruction() {
    const authenticator = new OidcAuthenticator({
      name: 'example',
      issuerUrl: 'https://issuer.example.com',
      clientId: 'client-id',
      redirectUri: 'http://localhost:3000/auth/oidc/callback',
      stateSecret: 'test-secret'
    });

    const context = createContext({ code: 'abc123', state: 'xyz789' });
    const callbackUrl = authenticator.buildCallbackUrl(context);
    assert.strictEqual(callbackUrl.toString(), 'http://localhost:3000/auth/oidc/callback?code=abc123&state=xyz789');
  }

  @Test()
  async verifyErrorQueryThrowsAuthenticationError() {
    const authenticator = new OidcAuthenticator({
      name: 'example',
      issuerUrl: 'https://issuer.example.com',
      clientId: 'client-id',
      redirectUri: 'http://localhost:3000/auth/oidc/callback',
      stateSecret: 'test-secret'
    });

    const context = createContext({ error: 'access_denied', error_description: 'User cancelled' });
    await assert.rejects(() => authenticator.authenticate({}, context), /access_denied.*User cancelled/);
  }

  @Test()
  async verifyMissingStateOnCallbackThrows() {
    const authenticator = new OidcAuthenticator({
      name: 'example',
      issuerUrl: 'https://issuer.example.com',
      clientId: 'client-id',
      redirectUri: 'http://localhost:3000/auth/oidc/callback',
      stateSecret: 'test-secret'
    });

    const context = createContext({ code: 'auth-code', state: 'state-value' });
    await assert.rejects(() => authenticator.authenticate({}, context), /Missing or invalid OIDC transaction state/);
  }

  @Test()
  async verifyAuthorizationRedirectResponse() {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          issuer: 'https://issuer.example.com',
          authorization_endpoint: 'https://issuer.example.com/authorize',
          token_endpoint: 'https://issuer.example.com/token',
          jwks_uri: 'https://issuer.example.com/jwks'
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    try {
      const authenticator = new OidcAuthenticator({
        name: 'example',
        issuerUrl: 'https://issuer.example.com',
        clientId: 'client-id',
        redirectUri: 'http://localhost:3000/auth/oidc/callback',
        stateSecret: 'test-secret',
        scopes: ['openid', 'email'],
        getReturnTo: () => '/home'
      });

      const context = createContext();
      const transaction = await authenticator.createTransaction(context);
      assert.strictEqual(transaction.returnTo, '/home');
      assert(transaction.state.length > 0);
      assert(transaction.nonce.length > 0);
      assert(transaction.codeVerifier.length > 0);

      const response = await authenticator.buildAuthorizationResponse(transaction, context);
      assert(response instanceof WebResponse);
      assert.strictEqual(response.context.httpStatusCode, 302);
      const location = response.headers.get('Location');
      assert(location);
      const parsedLocation = new URL(location);
      assert.strictEqual(parsedLocation.origin + parsedLocation.pathname, 'https://issuer.example.com/authorize');
      assert.strictEqual(parsedLocation.searchParams.get('client_id'), 'client-id');
      assert.strictEqual(parsedLocation.searchParams.get('scope'), 'openid email');
      assert.strictEqual(parsedLocation.searchParams.get('state'), transaction.state);
      assert.strictEqual(parsedLocation.searchParams.get('nonce'), transaction.nonce);
      assert.strictEqual(parsedLocation.searchParams.get('code_challenge_method'), 'S256');
      assert(response.headers.get('Set-Cookie')?.includes('trv_oidc_state='));
    } finally {
      globalThis.fetch = originalFetch;
    }
  }
}
