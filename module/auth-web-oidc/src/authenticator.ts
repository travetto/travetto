import * as client from 'openid-client';

import { type Authenticator, AuthenticationError, type AuthenticatorState, type Principal } from '@travetto/auth';
import { CodecUtil, JSONUtil } from '@travetto/runtime';
import { CookieJar, type WebFilterContext, type WebRequest, WebResponse } from '@travetto/web';

import type { OidcAuthenticatorOptions, OidcClaims, OidcTransaction, OidcUserInfo, SimplePrincipal } from './types.ts';

const DEFAULT_SCOPES = 'openid profile email';
const DEFAULT_COOKIE_NAME = 'trv_oidc_state';
const DEFAULT_STATE_MAX_AGE_SECONDS = 600;

function defaultToPrincipal(claims: OidcClaims, userInfo: OidcUserInfo | undefined, issuer: string): SimplePrincipal {
  return {
    id: claims.sub,
    issuer,
    details: {
      ...claims,
      ...(userInfo ? { userInfo } : {})
    }
  };
}

function defaultGetReturnTo(context: WebFilterContext): string | undefined {
  return context.request.headers.get('Referer') ?? undefined;
}

/**
 * Web-standard OpenID Connect authenticator backed by openid-client v6
 */
export class OidcAuthenticator implements Authenticator<object, WebFilterContext> {
  #options: OidcAuthenticatorOptions;
  #configurationPromise?: Promise<client.Configuration>;
  #toPrincipal: (claims: OidcClaims, userInfo: OidcUserInfo | undefined, issuer: string) => SimplePrincipal;
  #getReturnTo: (context: WebFilterContext) => string | undefined;
  #scopes: string;
  #cookieName: string;
  #cookieSecure: boolean;
  #maxAgeSeconds: number;

  constructor(options: OidcAuthenticatorOptions) {
    this.#options = options;
    this.#scopes = [options.scopes ?? DEFAULT_SCOPES].flat().join(' ');
    this.#toPrincipal = options.toPrincipal ?? defaultToPrincipal;
    this.#getReturnTo = options.getReturnTo ?? defaultGetReturnTo;
    this.#cookieName = options.cookieName ?? DEFAULT_COOKIE_NAME;
    this.#cookieSecure = options.cookieSecure ?? new URL(options.redirectUri).protocol === 'https:';
    this.#maxAgeSeconds = options.stateMaxAgeSeconds ?? DEFAULT_STATE_MAX_AGE_SECONDS;
    if (options.configuration) {
      this.#configurationPromise = Promise.resolve(options.configuration);
    }
  }

  #createCookieJar(): CookieJar {
    return new CookieJar({ path: '/', httponly: true, sameSite: 'lax', secure: this.#cookieSecure }, [this.#options.stateSecret]);
  }

  #encodeTransaction(transaction: OidcTransaction): string {
    return CodecUtil.toBase64String(JSONUtil.toBinaryArray(transaction), {
      alphabet: 'base64url',
      omitPadding: true
    });
  }

  #decodeTransaction(value: string | undefined): OidcTransaction | undefined {
    if (!value) {
      return undefined;
    }
    try {
      const jsonBytes = CodecUtil.fromBase64String(value, { alphabet: 'base64url' });
      const transaction: OidcTransaction = JSONUtil.fromBinaryArray(jsonBytes);
      if (Date.now() - transaction.createdAt <= this.#maxAgeSeconds * 1000) {
        return transaction;
      }
    } catch {}
    return undefined;
  }

  async #readTransaction(request: WebRequest): Promise<OidcTransaction | undefined> {
    const jar = this.#createCookieJar();
    await jar.importCookieHeader(request.headers.get('Cookie'));
    return this.#decodeTransaction(jar.get(this.#cookieName));
  }

  async #buildSetCookieHeaders(transaction: OidcTransaction): Promise<string[]> {
    const jar = this.#createCookieJar();
    jar.set({
      name: this.#cookieName,
      value: this.#encodeTransaction(transaction),
      maxAge: this.#maxAgeSeconds * 1000
    });
    return await jar.exportSetCookieHeader();
  }

  async #getConfiguration(): Promise<client.Configuration> {
    if (!this.#configurationPromise) {
      const issuerUrl = typeof this.#options.issuerUrl === 'string' ? new URL(this.#options.issuerUrl) : this.#options.issuerUrl;
      this.#configurationPromise = client.discovery(issuerUrl, this.#options.clientId, this.#options.clientSecret).catch(error => {
        this.#configurationPromise = undefined;
        throw error;
      });
    }
    return this.#configurationPromise;
  }

  #buildCallbackUrl(context: WebFilterContext): URL {
    const callbackUrl = new URL(this.#options.redirectUri);
    for (const [key, value] of Object.entries(context.request.context.httpQuery)) {
      if (Array.isArray(value)) {
        callbackUrl.searchParams.delete(key);
        for (const item of value) {
          callbackUrl.searchParams.append(key, `${item}`);
        }
      } else {
        callbackUrl.searchParams.set(key, `${value}`);
      }
    }
    return callbackUrl;
  }

  async #buildAuthorizationResponse(context: WebFilterContext): Promise<WebResponse> {
    const returnTo = this.#getReturnTo(context);
    const transaction: OidcTransaction = {
      state: client.randomState(),
      nonce: client.randomNonce(),
      codeVerifier: client.randomPKCECodeVerifier(),
      createdAt: Date.now(),
      ...(returnTo ? { returnTo } : {})
    };
    const configuration = await this.#getConfiguration();
    const codeChallenge = await client.calculatePKCECodeChallenge(transaction.codeVerifier);
    const extraParameters = this.#options.authorizationParameters?.(context) ?? {};
    const authorizationUrl = client.buildAuthorizationUrl(configuration, {
      redirect_uri: this.#options.redirectUri,
      scope: this.#scopes,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      state: transaction.state,
      nonce: transaction.nonce,
      ...extraParameters
    });

    const response = WebResponse.redirect(authorizationUrl);
    for (const header of await this.#buildSetCookieHeaders(transaction)) {
      response.headers.append('Set-Cookie', header);
    }
    return response;
  }

  /**
   * Expose authenticator state decoded from the transient transaction cookie
   */
  async getState(context?: WebFilterContext): Promise<AuthenticatorState | undefined> {
    if (!context) {
      return undefined;
    }
    const transaction = await this.#readTransaction(context.request);
    if (!transaction) {
      return undefined;
    }
    return {
      state: transaction.state,
      ...(transaction.returnTo ? { returnTo: transaction.returnTo } : {})
    };
  }

  /**
   * Execute either the authorization redirect step or the callback verification step.
   *
   * On the initial login request (no `code` or `error` query parameter), this throws a
   * `WebResponse.redirect(...)` carrying the signed transaction cookie so Travetto's
   * web dispatcher redirects the client without requiring `@travetto/web-connect`.
   */
  async authenticate(_input: object, context: WebFilterContext): Promise<Principal | undefined> {
    const query = context.request.context.httpQuery;

    if (typeof query.error === 'string') {
      const description = typeof query.error_description === 'string' ? `: ${query.error_description}` : '';
      throw new AuthenticationError(`OIDC authentication error (${query.error})${description}`);
    }

    if (typeof query.code !== 'string') {
      throw await this.#buildAuthorizationResponse(context);
    }

    const transaction = await this.#readTransaction(context.request);
    if (!transaction) {
      throw new AuthenticationError('Missing or invalid OIDC transaction state');
    }

    const configuration = await this.#getConfiguration();
    const callbackUrl = this.#buildCallbackUrl(context);
    try {
      const tokenResponse = await client.authorizationCodeGrant(configuration, callbackUrl, {
        pkceCodeVerifier: transaction.codeVerifier,
        expectedState: transaction.state,
        expectedNonce: transaction.nonce,
        idTokenExpected: true
      });

      const claims = tokenResponse.claims();
      if (!claims?.sub) {
        throw new AuthenticationError('OIDC ID token is missing required sub claim');
      }

      let userInfo: OidcUserInfo | undefined;
      if (this.#options.fetchUserInfo && tokenResponse.access_token) {
        userInfo = await client.fetchUserInfo(configuration, tokenResponse.access_token, claims.sub);
      }

      return this.#toPrincipal(claims, userInfo, this.#options.name);
    } catch (error) {
      if (
        error instanceof client.AuthorizationResponseError ||
        error instanceof client.ResponseBodyError ||
        error instanceof client.WWWAuthenticateChallengeError ||
        error instanceof client.ClientError
      ) {
        throw new AuthenticationError(error.message, { cause: error });
      }
      throw error;
    }
  }
}
