import { Suite } from '@travetto/test';

import { WithSuiteContext } from '@travetto/context/support/test/context.js';
import { ModelQuerySuite } from '@travetto/model-query/support/test/query.js';

import { SqliteModelConfig } from '../src/config.ts';
import { SqliteModelService } from '../src/service.ts';

@WithSuiteContext()
@Suite()
class SqliteQuerySuite extends ModelQuerySuite {
  serviceClass = SqliteModelService;
  configClass = SqliteModelConfig;
  supportsGeo = false;
}
