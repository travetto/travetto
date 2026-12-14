import { Suite } from '@travetto/test';

import { LocalAwsLambdaWebDispatcher } from '@travetto/web-aws-lambda/support/test/dispatcher.js';
import { StandardWebServerSuite } from '@travetto/web/support/test/suite/standard.js';

@Suite()
class AwsLambdaWebCoreTest extends StandardWebServerSuite {
  dispatcherType = LocalAwsLambdaWebDispatcher;
}
