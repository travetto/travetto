import { Suite } from '@travetto/test';

import { LocalAwsLambdaWebDispatcher } from '@travetto/web-aws-lambda/support/test/dispatcher.js';

import { ModelBlobWebUploadServerSuite } from './suite.ts';

@Suite()
class AwsLambdaWebUploadTest extends ModelBlobWebUploadServerSuite {
  dispatcherType = LocalAwsLambdaWebDispatcher;
}
