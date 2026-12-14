import { Suite } from '@travetto/test';

import { LocalRequestDispatcher } from '@travetto/web/support/test/dispatcher.js';
import { StandardWebServerSuite } from '@travetto/web/support/test/suite/standard.js';

// Ensure we load all standard interceptors
import '@travetto/web';

@Suite()
class BasicStandardTest extends StandardWebServerSuite {
  dispatcherType = LocalRequestDispatcher;
}
