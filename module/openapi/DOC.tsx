/** @jsxImportSource @travetto/doc/support */
import { c, d } from '@travetto/doc';

import { OpenApiClientCommand } from './support/cli.openapi_client.ts';
import { OpenApiSpecCommand } from './support/cli.openapi_spec.ts';

export const text = (
  <>
    <c.StdHeader />
    In the {d.module('@travetto/web')} module, the controllers and endpoints can be described via decorators, comments, or typings. This
    only provides the general metadata internally. This is not sufficient to generate a usable API doc, and so this module exists to bridge
    that gap. <br />
    The module is provides an {d.library('OpenAPI')} v3.x representation of the API metadata provided via the {d.module('@travetto/web')}{' '}
    and {d.module('@travetto/schema')} modules.
    <c.Section title="Configuration">
      By installing the dependency, the {d.library('OpenAPI')} endpoint is automatically generated and exposed at the root of the
      application as {d.path('/openapi.yml')} or {d.path('/openapi.json')} (by default). <br />
      All of the high level configurations can be found in the following structure:
      <c.Code title="Config: OpenAPI Configuration" src="src/config.ts" />
    </c.Section>
    <c.Section title="Spec Generation">
      The framework, when in watch mode, will generate the {d.library('OpenAPI')} specification in either {d.library('JSON')} or{' '}
      {d.library('YAML')}. This module integrates with the file watching paradigm and can regenerate the openapi spec as changes to
      endpoints and models are made during development. The output format is defined by the suffix of the output file, {d.input('.yaml')} or{' '}
      {d.input('.json')}.
    </c.Section>
    <c.CliHelpSection commandClass={OpenApiSpecCommand}>
      The command will load your application, in non-listening mode, to collect all the endpoints and model information, to produce the{' '}
      {d.path('openapi.yml')}. Once produced, the code will store the output in the specified location.
      <c.CliHelpExecution commandClass={OpenApiSpecCommand} />
      <c.Note>The module supports generating the OpenAPI spec in real-time while listening for changes to endpoints and models.</c.Note>
    </c.CliHelpSection>
    <c.CliHelpSection commandClass={OpenApiClientCommand}>
      <c.CliHelpDescription commandClass={OpenApiClientCommand} short />
      <c.CliHelpExecution commandClass={OpenApiClientCommand} />
      This tool relies upon a custom build of {d.library('OpenAPIGenerator')}, which supports watching. This allows for fast responsive
      client generation as the shape of the API changes.
    </c.CliHelpSection>
  </>
);
