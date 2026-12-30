/** @jsxImportSource @travetto/doc/support */
import { c, d } from '@travetto/doc';
import { CookieJar } from '@travetto/web';

import { OidcAuthenticator } from './src/authenticator.ts';

export const text = (
  <>
    <c.StdHeader />
    This module provides Web-standard OpenID Connect (OIDC) authentication for {d.module('@travetto/auth-web')} using{' '}
    {d.library('OpenIdClient')} v6 and native {d.library('Fetch')}, without requiring legacy Connect adapters.
    <br />
    {OidcAuthenticator} supports:
    <ul>
      <li>Automatic OpenID Provider discovery (with optional static configuration).</li>
      <li>
        Authorization Code flow with PKCE ({d.input('S256')}), {d.field('state')}, and {d.field('nonce')} validation.
      </li>
      <li>Tamper-evident HMAC-SHA256 transaction cookies backed by {CookieJar}.</li>
      <li>Optional UserInfo endpoint fetching and configurable principal mapping.</li>
    </ul>
    <c.Note>
      On the initial login request (when neither {d.field('code')} nor {d.field('error')} is present in the query string),{' '}
      {OidcAuthenticator} throws a {d.method('WebResponse.redirect(...)')} containing the signed transaction cookie so Travetto redirects
      the user agent cleanly.
    </c.Note>
  </>
);
