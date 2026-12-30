/** @jsxImportSource @travetto/doc/support */
import { c, d } from '@travetto/doc';

import { PackLambdaCommand } from './support/cli.pack_lambda.ts';

export const text = (
  <>
    <c.StdHeader />
    This module provides an adapter between {d.module('@travetto/web')} and {d.library('AwsLambda')}. The event-driven invocation model for{' '}
    {d.module('@travetto/web')} aligns cleanly with {d.library('AwsLambda')}'s model for event-driven operation. <br />
    <c.Note>
      If you are building HTTP Lambdas (e.g., with Lambda Web Adapter or Function URL streaming), use {d.module('@travetto/web-http')}{' '}
      instead. Set {d.input('WEB_HTTP_ENDPOINT')} using environment variable expansion (supported for {d.input('$VAR')} and{' '}
      {d.input('${VAR}')} syntax via {d.input('@EnvVar(..., { expand: true })')}):
      <c.Code title="HTTP Lambda environment configuration" language="bash" src='WEB_HTTP_ENDPOINT="$AWS_LAMBDA_HTTP_ENDPOINT"' />
    </c.Note>
    <strong>NOTE:</strong> The only caveat to consider, is that while the framework supports streams for responses, {d.library('AwsLambda')}{' '}
    does not. Any streaming result will be read and converted into a {d.library('NodeBuffer')} before being sent back.
    <c.CliHelpSection commandClass={PackLambdaCommand}>
      Use this command to produce the Lambda-ready archive for deployment.
      <c.CliHelpExecution commandClass={PackLambdaCommand} />
    </c.CliHelpSection>
  </>
);
