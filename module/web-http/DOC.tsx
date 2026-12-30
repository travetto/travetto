/** @jsxImportSource @travetto/doc/support */
import { CliCommand } from '@travetto/cli';
import { c, d } from '@travetto/doc';
import { RuntimeResources, toConcrete } from '@travetto/runtime';
import { WebRequest, WebResponse } from '@travetto/web';

import { WebHttpConfig } from './src/config.ts';
import { NodeWebHttpServer } from './src/node.ts';
import type { WebHttpServer } from './src/types.ts';
import { WebHttpCommand } from './support/cli.web_http.ts';
import { CliWebTlsDev } from './support/cli.web_tls-dev.ts';

const WebServerContract = toConcrete<WebHttpServer>();

export const text = (
  <>
    <c.StdHeader />
    This module provides basic for running {d.library('NodeHttp')}. {d.library('NodeHttps')} and {d.library('NodeHttp2')} servers, along
    with support for tls key generation during development.
    <c.CliHelpSection commandClass={WebHttpCommand}>
      By default, the framework provides a default {CliCommand} for {WebServerContract} that will follow default behaviors, and spin up the
      server.
      <c.CliHelpExecution commandClass={WebHttpCommand} />
    </c.CliHelpSection>
    <c.Section title="Running a Server">
      <c.Execution
        title="Standard application"
        cmd="trv"
        args={['web:http']}
        config={{ module: '@travetto-doc/web-http', env: { TRV_ROLE: 'doc' } }}
      />

      <c.SubSection title="Configuration">
        <c.Code title="Standard Web Http Config" src={WebHttpConfig} />
        <c.Note>
          {d.input('WEB_HTTP_ENDPOINT')} supports {d.input('$VAR')} and {d.input('${VAR}')} environment variable expansion (e.g.,{' '}
          {d.input('WEB_HTTP_ENDPOINT="$AWS_LAMBDA_HTTP_ENDPOINT"')} for HTTP AWS Lambdas, or {d.input("WEB_HTTP_ENDPOINT=':${PORT}'")} for
          platforms that inject {d.input('PORT')} such as Cloud Run and container/PaaS hosts).
        </c.Note>
      </c.SubSection>

      <c.SubSection title="Creating a Custom CLI Entry Point">
        To customize a Web server, you may need to construct an entry point using the {CliCommand} decorator. This could look like:
        <c.Code title="Application entry point for Web Applications" src="@travetto-doc/web-http/support/cli.web_custom.ts" />
        And using the pattern established in the {d.module('@travetto/cli')} module, you would run your program using{' '}
        {d.command(`${d.trv} web:custom`)}.
        <c.Execution title="Custom application" cmd="trv" args={['web:custom']} config={{ module: '@travetto-doc/web-http' }} />
      </c.SubSection>
    </c.Section>
    <c.Section title="Node Web Http Server">
      <c.Code title="Implementation" src={NodeWebHttpServer} />
      Current the {NodeWebHttpServer} is the only provided {WebServerContract} implementation. It supports http/1.1, http/2, and tls, and is
      the same foundation as used by express, koa, and other popular frameworks.
    </c.Section>
    <c.Section title="Standard Utilities">
      The module also provides standard utilities for starting http servers programmatically:
      <c.Code title="Web Http Utilities" src="src/http.ts" outline startRe={/^export class /} />
      Specifically, looking at {d.method('buildHandler')},
      <c.Code title="Web Http Utilities" src="src/http.ts" startRe={/^\s+static buildHandler/} endRe={/^\s{2}[}]/} />
      we can see the structure for integrating the server behavior with the {d.module('@travetto/web')} module dispatcher:
      <ul>
        <li>Converting the node primitive request to a {WebRequest}</li>
        <li>Dispatching the request through the framework</li>
        <li>Receiving the {WebResponse} and sending that back over the primitive response.</li>
      </ul>
    </c.Section>
    <c.Section title="TLS Support">
      Additionally the framework supports TLS out of the box, by allowing you to specify your public and private keys for the cert. TLS
      support can be enabled by setting {d.input('web.http.tls: true')} in your config. The key/cert can be specified as string directly in
      the config file/environment variables, or as a path to be picked up by {RuntimeResources}.
    </c.Section>
    <c.CliHelpSection commandClass={CliWebTlsDev}>
      To facilitate local development, this command will generate a self-signed certificate and private key using {d.library('OpenSSL')}:
      <c.CliHelpExecution commandClass={CliWebTlsDev} />
    </c.CliHelpSection>
  </>
);
