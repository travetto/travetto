import { Suite } from '@travetto/test';

import { WebUploadServerSuite } from '@travetto/web-upload/support/test/server.js';
import { LocalRequestDispatcher } from '@travetto/web/support/test/dispatcher.js';

@Suite()
class StandardWebUploadTest extends WebUploadServerSuite {
  dispatcherType = LocalRequestDispatcher;
}
