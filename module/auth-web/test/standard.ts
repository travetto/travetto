import { Suite } from '@travetto/test';

import { AuthWebServerSuite } from '@travetto/auth-web/support/test/server.js';
import { LocalRequestDispatcher } from '@travetto/web/support/test/dispatcher.js';

@Suite()
class StandardAuthWebTest extends AuthWebServerSuite {
  dispatcherType = LocalRequestDispatcher;
}
