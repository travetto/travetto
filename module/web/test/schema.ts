import { Suite } from '@travetto/test';

import { LocalRequestDispatcher } from '@travetto/web/support/test/dispatcher.js';
import { SchemaWebServerSuite } from '@travetto/web/support/test/suite/schema.js';

@Suite()
class BasicSchemaTest extends SchemaWebServerSuite {
  dispatcherType = LocalRequestDispatcher;
}
