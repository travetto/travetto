/** @jsxImportSource @travetto/doc/support */

import { AuthModelUtil, type RegisteredPrincipal } from '@travetto/auth-model';
import { c, d } from '@travetto/doc';
import { toConcrete } from '@travetto/runtime';

import { Links } from '@travetto/model/support/doc.support.ts';

const RegisteredPrincipalContract = toConcrete<RegisteredPrincipal>();

export const text = (
  <>
    <c.StdHeader />
    This module supports the integration between the {d.module('@travetto/auth')} module and the {d.module('@travetto/model')}. <br />
    The asset module requires a {Links.Crud}-model to provide functionality for reading and storing user information. You can use any
    existing providers to serve as your {Links.Crud}, or you can roll your own.
    <c.Install title="provider" pkg="@travetto/model-{provider}" />
    Currently, the following are packages that provide {Links.Crud}:
    <ul>
      <li>{d.module('@travetto/model-dynamodb')} - @travetto/model-dynamodb</li>
      <li>{d.module('@travetto/model-elasticsearch')} - @travetto/model-elasticsearch</li>
      <li>{d.module('@travetto/model-firestore')} - @travetto/model-firestore</li>
      <li>{d.module('@travetto/model-mongo')} - @travetto/model-mongo</li>
      <li>{d.module('@travetto/model-redis')} - @travetto/model-redis</li>
      <li>{d.module('@travetto/model-s3')} - @travetto/model-s3</li>
      <li>{d.module('@travetto/model-mysql')} - @travetto/model-mysql</li>
      <li>{d.module('@travetto/model-postgres')} - @travetto/model-postgres</li>
      <li>{d.module('@travetto/model-sqlite')} - @travetto/model-sqlite</li>
      <li>{d.module('@travetto/model-memory')} - @travetto/model-memory</li>
      <li>{d.module('@travetto/model-file')} - @travetto/model-file</li>
    </ul>
    The module itself is fairly straightforward, and truly the only integration point for this module to work is defined at the model level.
    The contract for authentication is established in code as providing translation to and from a {RegisteredPrincipalContract}. <br />A
    registered principal extends the base concept of an principal, by adding in additional fields needed for local registration,
    specifically password management information.
    <c.Code src={RegisteredPrincipalContract} />
    <c.Code title="A valid user model" src="doc/model.ts" />
    <c.Section title="Configuration">
      Additionally, there exists a common practice of mapping various external security principals into a local contract. These external
      identities, as provided from countless authentication schemes, need to be homogenized for use. This has been handled in other
      frameworks by using external configuration, and creating a mapping between the two set of fields. Within this module, the mappings are
      defined as functions in which you can translate to the model from an identity or to an identity from a model.
      <c.Code title="Principal Source configuration" src="doc/config.ts" />
      <c.Code title="Sample usage" src="doc/usage.ts" />
    </c.Section>
    <c.Section title="Common Utilities">
      The {AuthModelUtil} provides the following functionality:
      <c.Code title="Auth util structure" src={AuthModelUtil} outline />
    </c.Section>
  </>
);
