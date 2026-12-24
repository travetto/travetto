import type { Configuration, IDToken, UserInfoResponse } from 'openid-client';

import type { Principal } from '@travetto/auth';
import type { WebFilterContext } from '@travetto/web';

/**
 * Simple principal shape without lifecycle timestamps managed by AuthService
 */
export type SimplePrincipal = Omit<Principal, 'issuedAt' | 'expiresAt'>;

/**
 * Claims payload passed to the principal mapper
 */
export type OidcClaims = IDToken;

/**
 * Oidc User Information
 */
export type OidcUserInfo = UserInfoResponse;

/**
 * Transaction state stored between the authorization redirect and callback
 */
export interface OidcTransaction {
  state: string;
  nonce: string;
  codeVerifier: string;
  createdAt: number;
  returnTo?: string;
}

/**
 * Configuration options for OidcAuthenticator
 */
export interface OidcAuthenticatorOptions {
  /**
   * Unique name for this OIDC provider (used as default issuer label)
   */
  name: string;
  /**
   * OpenID Connect issuer URL for discovery
   */
  issuerUrl: string | URL;
  /**
   * Registered OAuth2 / OIDC client identifier
   */
  clientId: string;
  /**
   * Optional client secret (omit for public PKCE clients)
   */
  clientSecret?: string;
  /**
   * Registered callback redirect URI
   */
  redirectUri: string;
  /**
   * Space-delimited or list of OIDC scopes (defaults to `openid profile email`)
   */
  scopes?: string | string[];
  /**
   * Secret used to HMAC-sign the transient OIDC transaction cookie
   */
  stateSecret: string;
  /**
   * Name of the transient cookie holding the signed OIDC transaction state
   */
  cookieName?: string;
  /**
   * Mark the transient transaction cookie as Secure (defaults to true for https redirect URIs)
   */
  cookieSecure?: boolean;
  /**
   * Maximum lifetime of the transient transaction state in seconds (defaults to 600)
   */
  stateMaxAgeSeconds?: number;
  /**
   * Fetch additional claims from the UserInfo endpoint after token exchange
   */
  fetchUserInfo?: boolean;
  /**
   * Optional mapper from verified OIDC claims (and optional userInfo) to a Travetto Principal
   */
  toPrincipal?: (claims: IDToken, userInfo: OidcUserInfo | undefined, issuer: string) => SimplePrincipal;
  /**
   * Optional pre-built openid-client Configuration (useful for testing or static metadata)
   */
  configuration?: Configuration;
  /**
   * Optional hook to resolve additional authorization parameters per request
   */
  authorizationParameters?: (context: WebFilterContext) => Record<string, string>;
  /**
   * Optional hook to determine post-login return location stored in transaction state
   * (defaults to the request `Referer` header)
   */
  getReturnTo?: (context: WebFilterContext) => string | undefined;
}
