import { Suite } from '@travetto/test';

import { LocalAwsLambdaWebDispatcher } from '@travetto/web-aws-lambda/support/test/dispatcher.js';
import { SchemaWebServerSuite } from '@travetto/web/support/test/suite/schema.js';

@Suite()
class AwsLambdaSchemaTest extends SchemaWebServerSuite {
  dispatcherType = LocalAwsLambdaWebDispatcher;
}
