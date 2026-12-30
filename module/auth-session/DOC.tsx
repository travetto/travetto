/** @jsxImportSource @travetto/doc/support */

import { AuthContext, type Principal } from '@travetto/auth';
import { c, d } from '@travetto/doc';
import type { ModelExpirySupport } from '@travetto/model';
import { Runtime, toConcrete } from '@travetto/runtime';

import { SessionService } from './src/service.ts';

const PrincipalContract = toConcrete<Principal>();
const ModelExpirySupportContract = toConcrete<ModelExpirySupport>();

export const text = (
  <>
    <c.StdHeader />
    This is a module that adds session support to the {d.module('@travetto/auth')} framework, via {d.module('@travetto/model')} storage. The
    concept here, is that the {d.module('@travetto/auth')} module provides the solid foundation for ensuring authentication to the system,
    and transitively to the session data. The {PrincipalContract} provides a session identifier, which refers to a unique authentication
    session. Each login will produce a novel session id. This id provides the contract between {d.module('@travetto/auth')} and
    {d.module('@travetto/auth-session')}. <br />
    This session identifier, is then used when retrieving data from {d.module('@travetto/model')} storage. This storage mechanism is not
    tied to a request/response model, but the {d.module('@travetto/auth-web-session')} does provide a natural integration with the{' '}
    {d.module('@travetto/web')} module. <br />
    Within the framework the sessions are stored against any {d.module('@travetto/model')} implementation that provides{' '}
    {ModelExpirySupportContract}, as the data needs to be able to be expired appropriately. The list of supported model providers are:
    <ul>
      <li>{d.module('@travetto/model-redis', true)}</li>
      <li>{d.module('@travetto/model-mongo', true)}</li>
      <li>{d.module('@travetto/model-s3', true)}</li>
      <li>{d.module('@travetto/model-dynamodb', true)}</li>
      <li>{d.module('@travetto/model-elasticsearch', true)}</li>
      <li>{d.module('@travetto/model-file', true)}</li>
      <li>{d.module('@travetto/model-memory', true)}</li>
    </ul>
    While the expiry is not necessarily a hard requirement, the implementation without it can be quite messy. To that end, the ability to
    add {ModelExpirySupportContract} to the model provider would be the natural extension point if more expiry support is needed.
    <c.Code
      src={Runtime.workspaceRelative('module/auth-web-session/src/interceptor.ts')}
      startRe={/class/}
      endRe={/^[}]/}
      title="Sample usage of Session Service"
    />
    The {SessionService} provides the basic integration with the {AuthContext} to authenticate and isolate session data. The usage is fairly
    simple, but the import pattern to follow is:
    <ul>
      <li>load</li>
      <li>read/modify</li>
      <li>persist</li>
    </ul>
    And note, persist is intelligent enough to only update the data store if the expiration date has changed or if the data in the session
    has been modified.
  </>
);
