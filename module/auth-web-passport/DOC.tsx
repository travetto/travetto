/** @jsxImportSource @travetto/doc/support */
import { c, d } from '@travetto/doc';

import { PassportAuthenticator } from './src/authenticator.ts';

export const text = (
  <>
    <c.StdHeader />
    <c.Note>
      <strong>Deprecated (Legacy):</strong> This module relies on {d.module('WebConnect')} for Express/Connect compatibility and is maintained
      for legacy consumers only. For new applications, use {d.module('AuthWebOidc')} (<code>@travetto/auth-web-oidc</code>), which uses{' '}
      {d.library('openid-client')} v6 and Web-standard <code>fetch</code> APIs.
    </c.Note>
    This is a legacy integration for the {d.module('AuthWeb')} module. <br />
    Within the node ecosystem, the most prevalent auth framework is {d.library('Passport')}. With countless integrations, the desire to
    leverage as much of it as possible, is extremely high. To that end, this module provides support for {d.library('Passport')} baked in.
    Registering and configuring a {d.library('Passport')} strategy is fairly straightforward.
    <br />
    <strong>NOTE:</strong> Given that {d.library('Passport')} is oriented around {d.library('Express')}, this module relies on{' '}
    {d.module('WebConnect')} as an adapter for the request/response handoff. There are some limitations listed in the module, and those
    would translate to any {d.library('Passport')} strategies that are being used.
    <c.Code title="Sample Facebook/passport config" src="doc/config.ts" />
    As you can see, {PassportAuthenticator} will take care of the majority of the work, and all that is required is:
    <ul>
      <li>Provide the name of the strategy (should be unique)</li>
      <li>Provide the strategy instance.</li>
      <li>The conversion functions which defines the mapping between external and local identities.</li>
    </ul>
    <c.Note>
      You will need to provide the callback for the strategy to ensure you pass the external principal back into the framework
    </c.Note>
    After that, the provider is no different than any other, and can be used accordingly. Additionally, because {d.library('Passport')} runs
    first, in it's entirety, you can use the provider as you normally would any {d.library('Passport')} middleware.
    <c.Code title="Sample endpoints using Facebook/passport provider" src="doc/simple.ts" />
  </>
);
