/** @jsxImportSource @travetto/doc/support */
import { c, d } from '@travetto/doc';

import { OidcAuthenticator } from './src/authenticator.ts';
import { OidcStateCodec } from './src/state.ts';

export const text = (
  <>
    <c.StdHeader />
    This module provides Web-standard OpenID Connect (OIDC) authentication for {d.module('AuthWeb')} using {d.library('openid-client')} v6
    and native <code>fetch</code>, without requiring {d.module('WebConnect')}.
    <br />
    {OidcAuthenticator} supports:
    <ul>
      <li>Automatic OpenID Provider discovery (with optional static configuration).</li>
      <li>Authorization Code flow with PKCE (<code>S256</code>), <code>state</code>, and <code>nonce</code> validation.</li>
      <li>Tamper-evident HMAC-SHA256 transaction cookies via {OidcStateCodec}.</li>
      <li>Optional UserInfo endpoint fetching and configurable principal mapping.</li>
    </ul>
    <c.Note>
      On the initial login request (when neither <code>code</code> nor <code>error</code> is present in the query string),{' '}
      {OidcAuthenticator} throws a <code>WebResponse.redirect(...)</code> containing the signed transaction cookie so Travetto redirects
      the user agent cleanly.
    </c.Note>
  </>
);
