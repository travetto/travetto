import assert from 'node:assert/strict';

import * as client from 'openid-client';

import { AuthenticationError } from '@travetto/auth';
import { OidcAuthenticator, type OidcAuthenticatorOptions } from '@travetto/auth-web-oidc';
import { Suite, Test } from '@travetto/test';
import { type WebFilterContext, WebRequest, WebResponse } from '@travetto/web';

function createContext(
  httpQuery: Record<string, string> = {},
  cookieHeader?: string,
  extraHeaders: Record<string, string> = {}
): WebFilterContext {
  const headers: Record<string, string> = { ...extraHeaders };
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

function createAuthenticator(overrides: Partial<OidcAuthenticatorOptions> = {}): OidcAuthenticator {
  return new OidcAuthenticator({
    name: 'example',
    issuerUrl: 'https://issuer.example.com',
    clientId: 'client-id',
    redirectUri: 'http://localhost:3000/auth/oidc/callback',
    stateSecret: 'test-secret',
    ...overrides
  });
}

async function captureRedirectResponse(authenticator: OidcAuthenticator, context: WebFilterContext): Promise<WebResponse> {
  try {
    await authenticator.authenticate({}, context);
  } catch (error) {
    if (error instanceof WebResponse) {
      return error;
    }
    throw error;
  }
  assert.fail('Expected authenticate to throw a WebResponse redirect');
}

function mockDiscoveryFetch(): () => void {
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
  return () => {
    globalThis.fetch = originalFetch;
  };
}

@Suite()
class OidcAuthenticatorSuite {
  @Test()
  async verifyErrorQueryThrowsAuthenticationError() {
    const authenticator = createAuthenticator();
    const context = createContext({ error: 'access_denied', error_description: 'User cancelled' });
    await assert.rejects(() => authenticator.authenticate({}, context), /access_denied.*User cancelled/);
  }

  @Test()
  async verifyMissingStateOnCallbackThrows() {
    const authenticator = createAuthenticator();
    const context = createContext({ code: 'auth-code', state: 'state-value' });
    await assert.rejects(() => authenticator.authenticate({}, context), /Missing or invalid OIDC transaction state/);
  }

  @Test()
  async verifyAuthorizationRedirectAndStateCookieRoundTrip() {
    const restoreFetch = mockDiscoveryFetch();
    try {
      const authenticator = createAuthenticator({
        scopes: ['openid', 'email'],
        getReturnTo: () => '/home'
      });

      const response = await captureRedirectResponse(authenticator, createContext());
      assert.strictEqual(response.context.httpStatusCode, 302);

      const location = response.headers.get('Location');
      assert.ok(location);
      const parsedLocation = new URL(location);
      assert.strictEqual(parsedLocation.origin + parsedLocation.pathname, 'https://issuer.example.com/authorize');
      assert.strictEqual(parsedLocation.searchParams.get('client_id'), 'client-id');
      assert.strictEqual(parsedLocation.searchParams.get('scope'), 'openid email');
      assert.strictEqual(parsedLocation.searchParams.get('code_challenge_method'), 'S256');
      assert.ok(parsedLocation.searchParams.get('state'));
      assert.ok(parsedLocation.searchParams.get('nonce'));

      const setCookie = response.headers.get('Set-Cookie');
      assert.ok(setCookie);
      assert(setCookie.includes('trv_oidc_state='));
      assert(setCookie.includes('httponly'));
      assert(setCookie.includes('samesite=lax'));
      assert(setCookie.includes('trv_oidc_state.sig='));

      const cookieHeader = setCookie
        .split(/,\s*(?=[^;]+=)/)
        .map(header => header.split(';')[0])
        .join('; ');
      const state = await authenticator.getState(createContext({}, cookieHeader));
      assert.deepStrictEqual(state, {
        state: parsedLocation.searchParams.get('state'),
        returnTo: '/home'
      });

      const tamperedState = await authenticator.getState(createContext({}, `${cookieHeader}tampered`));
      assert.strictEqual(tamperedState, undefined);
      assert.strictEqual(await authenticator.getState(), undefined);
    } finally {
      restoreFetch();
    }
  }

  @Test()
  async verifyDefaultReturnToUsesRefererHeader() {
    const restoreFetch = mockDiscoveryFetch();
    try {
      const authenticator = createAuthenticator();
      const response = await captureRedirectResponse(
        authenticator,
        createContext({}, undefined, { Referer: 'https://app.example.com/recipes' })
      );
      const setCookie = response.headers.get('Set-Cookie');
      assert.ok(setCookie);
      const cookieHeader = setCookie
        .split(/,\s*(?=[^;]+=)/)
        .map(header => header.split(';')[0])
        .join('; ');
      const state = await authenticator.getState(createContext({}, cookieHeader));
      assert.strictEqual(state?.returnTo, 'https://app.example.com/recipes');

      const optedOut = createAuthenticator({ getReturnTo: () => undefined });
      const optOutResponse = await captureRedirectResponse(
        optedOut,
        createContext({}, undefined, { Referer: 'https://app.example.com/recipes' })
      );
      const optOutCookie = optOutResponse.headers.get('Set-Cookie')!;
      const optOutHeader = optOutCookie
        .split(/,\s*(?=[^;]+=)/)
        .map(header => header.split(';')[0])
        .join('; ');
      const optOutState = await optedOut.getState(createContext({}, optOutHeader));
      assert.strictEqual(optOutState?.returnTo, undefined);
    } finally {
      restoreFetch();
    }
  }

  @Test()
  async verifySecureCookieForHttpsRedirect() {
    const restoreFetch = mockDiscoveryFetch();
    try {
      const authenticator = createAuthenticator({
        redirectUri: 'https://app.example.com/auth/oidc/callback'
      });

      const response = await captureRedirectResponse(authenticator, createContext());
      const setCookie = response.headers.get('Set-Cookie');
      assert.ok(setCookie);
      assert(setCookie.includes('secure'));
    } finally {
      restoreFetch();
    }
  }

  @Test()
  async verifyExpiredStateCookieIsRejected() {
    const restoreFetch = mockDiscoveryFetch();
    const originalNow = Date.now;
    try {
      const authenticator = createAuthenticator({ stateMaxAgeSeconds: 60 });
      const response = await captureRedirectResponse(authenticator, createContext());
      const setCookie = response.headers.get('Set-Cookie');
      assert.ok(setCookie);
      const cookieHeader = setCookie
        .split(/,\s*(?=[^;]+=)/)
        .map(header => header.split(';')[0])
        .join('; ');

      Date.now = () => originalNow() + 120_000;
      assert.strictEqual(await authenticator.getState(createContext({}, cookieHeader)), undefined);
    } finally {
      Date.now = originalNow;
      restoreFetch();
    }
  }

  @Test()
  async verifyOidcGrantErrorsAreRethrownAsAuthenticationError() {
    const restoreFetch = mockDiscoveryFetch();
    try {
      const authenticator = createAuthenticator();
      const response = await captureRedirectResponse(authenticator, createContext());
      const setCookie = response.headers.get('Set-Cookie');
      assert.ok(setCookie);
      const cookieHeader = setCookie
        .split(/,\s*(?=[^;]+=)/)
        .map(header => header.split(';')[0])
        .join('; ');

      const callbackContext = createContext({ code: 'auth-code', state: 'wrong-state' }, cookieHeader);
      await assert.rejects(
        () => authenticator.authenticate({}, callbackContext),
        error => {
          assert(error instanceof AuthenticationError);
          assert.strictEqual(error.category, 'authentication');
          assert(error.cause instanceof client.ClientError);
          return true;
        }
      );
    } finally {
      restoreFetch();
    }
  }

  @Test()
  async verifyFailedDiscoveryIsRetried() {
    const originalFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      if (calls === 1) {
        return new Response('unavailable', { status: 503 });
      }
      return new Response(
        JSON.stringify({
          issuer: 'https://issuer.example.com',
          authorization_endpoint: 'https://issuer.example.com/authorize',
          token_endpoint: 'https://issuer.example.com/token',
          jwks_uri: 'https://issuer.example.com/jwks'
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };
    try {
      const authenticator = createAuthenticator();
      await assert.rejects(() => authenticator.authenticate({}, createContext()));
      const response = await captureRedirectResponse(authenticator, createContext());
      assert.strictEqual(response.context.httpStatusCode, 302);
      assert.strictEqual(calls, 2);
    } finally {
      globalThis.fetch = originalFetch;
    }
  }
}
