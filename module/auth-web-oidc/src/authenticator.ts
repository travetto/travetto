import * as client from 'openid-client';

import { type Authenticator, AuthenticationError, type AuthenticatorState, type Principal } from '@travetto/auth';
import type { UnknownRecord } from '@travetto/runtime';
import { type WebFilterContext, WebResponse } from '@travetto/web';

import { OidcStateCodec } from './state.ts';
import type { OidcAuthenticatorOptions, OidcClaims, OidcTransaction, SimplePrincipal } from './types.ts';

const DEFAULT_SCOPES = 'openid profile email';
const DEFAULT_COOKIE_NAME = 'trv_oidc_state';
const DEFAULT_STATE_MAX_AGE_SECONDS = 600;

function defaultToPrincipal(claims: OidcClaims, userInfo: UnknownRecord | undefined, issuer: string): SimplePrincipal {
  return {
    id: claims.sub,
    issuer,
    details: {
      ...claims,
      ...(userInfo ? { userInfo } : {})
    }
  };
}

function normalizeScopes(scopes?: string | string[]): string {
  if (!scopes) {
    return DEFAULT_SCOPES;
  }
  return Array.isArray(scopes) ? scopes.join(' ') : scopes;
}

/**
 * Web-standard OpenID Connect authenticator backed by openid-client v6
 */
export class OidcAuthenticator implements Authenticator<object, WebFilterContext> {
  #options: OidcAuthenticatorOptions;
  #configurationPromise?: Promise<client.Configuration>;
  #stateCodec: OidcStateCodec;
  #toPrincipal: (claims: OidcClaims, userInfo: UnknownRecord | undefined, issuer: string) => SimplePrincipal;
  #scopes: string;

  constructor(options: OidcAuthenticatorOptions) {
    this.#options = options;
    this.#scopes = normalizeScopes(options.scopes);
    this.#toPrincipal = options.toPrincipal ?? defaultToPrincipal;
    const cookieSecure = options.cookieSecure ?? options.redirectUri.startsWith('https://');
    this.#stateCodec = new OidcStateCodec({
      secret: options.stateSecret,
      cookieName: options.cookieName ?? DEFAULT_COOKIE_NAME,
      cookieSecure,
      maxAgeSeconds: options.stateMaxAgeSeconds ?? DEFAULT_STATE_MAX_AGE_SECONDS
    });
    if (options.configuration) {
      this.#configurationPromise = Promise.resolve(options.configuration);
    }
  }

  /**
   * Expose the underlying state codec for transaction cookie management
   */
  get stateCodec(): OidcStateCodec {
    return this.#stateCodec;
  }

  /**
   * Lazily discover and cache the OpenID Connect provider configuration
   */
  async getConfiguration(): Promise<client.Configuration> {
    if (!this.#configurationPromise) {
      const issuerUrl = typeof this.#options.issuerUrl === 'string' ? new URL(this.#options.issuerUrl) : this.#options.issuerUrl;
      this.#configurationPromise = client.discovery(issuerUrl, this.#options.clientId, this.#options.clientSecret);
    }
    return await this.#configurationPromise;
  }

  /**
   * Generate a new OIDC authorization transaction containing PKCE verifier, state, and nonce
   */
  async createTransaction(context?: WebFilterContext): Promise<OidcTransaction> {
    const returnTo = context ? this.#options.getReturnTo?.(context) : undefined;
    return {
      state: client.randomState(),
      nonce: client.randomNonce(),
      codeVerifier: client.randomPKCECodeVerifier(),
      createdAt: Date.now(),
      ...(returnTo ? { returnTo } : {})
    };
  }

  /**
   * Build the authorization endpoint redirect response with a signed transaction cookie
   */
  async buildAuthorizationResponse(transaction: OidcTransaction, context?: WebFilterContext): Promise<WebResponse<undefined>> {
    const configuration = await this.getConfiguration();
    const codeChallenge = await client.calculatePKCECodeChallenge(transaction.codeVerifier);
    const extraParameters = context ? (this.#options.authorizationParameters?.(context) ?? {}) : {};
    const authorizationUrl = client.buildAuthorizationUrl(configuration, {
      redirect_uri: this.#options.redirectUri,
      scope: this.#scopes,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      state: transaction.state,
      nonce: transaction.nonce,
      ...extraParameters
    });

    const signedTransaction = await this.#stateCodec.encode(transaction);
    const response = WebResponse.redirect(authorizationUrl);
    response.headers.append('Set-Cookie', this.#stateCodec.buildSetCookieHeader(signedTransaction));
    return response;
  }

  /**
   * Build the callback URL from the configured redirect URI and incoming request query parameters
   */
  buildCallbackUrl(context: WebFilterContext): URL {
    const callbackUrl = new URL(this.#options.redirectUri);
    for (const [key, value] of Object.entries(context.request.context.httpQuery)) {
      if (typeof value === 'string') {
        callbackUrl.searchParams.set(key, value);
      } else if (Array.isArray(value)) {
        for (const item of value) {
          callbackUrl.searchParams.append(key, `${item}`);
        }
      }
    }
    return callbackUrl;
  }

  /**
   * Expose authenticator state decoded from the transient transaction cookie
   */
  async getState(context?: WebFilterContext): Promise<AuthenticatorState | undefined> {
    if (!context) {
      return undefined;
    }
    const rawCookie = this.#stateCodec.readCookie(context.request);
    const transaction = await this.#stateCodec.decode(rawCookie);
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
      const transaction = await this.createTransaction(context);
      const redirectResponse = await this.buildAuthorizationResponse(transaction, context);
      throw redirectResponse;
    }

    const rawCookie = this.#stateCodec.readCookie(context.request);
    const transaction = await this.#stateCodec.decode(rawCookie);
    if (!transaction) {
      throw new AuthenticationError('Missing or invalid OIDC transaction state');
    }

    const configuration = await this.getConfiguration();
    const callbackUrl = this.buildCallbackUrl(context);
    const tokenResponse = await client.authorizationCodeGrant(configuration, callbackUrl, {
      pkceCodeVerifier: transaction.codeVerifier,
      expectedState: transaction.state,
      expectedNonce: transaction.nonce,
      idTokenExpected: true
    });

    const claims = tokenResponse.claims() as OidcClaims | undefined;
    if (!claims?.sub) {
      throw new AuthenticationError('OIDC ID token is missing required sub claim');
    }

    let userInfo: UnknownRecord | undefined;
    if (this.#options.fetchUserInfo && tokenResponse.access_token) {
      userInfo = (await client.fetchUserInfo(configuration, tokenResponse.access_token, claims.sub)) as UnknownRecord;
    }

    return this.#toPrincipal(claims, userInfo, this.#options.name);
  }
}
