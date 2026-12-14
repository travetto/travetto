import { Suite } from '@travetto/test';

import { WithSuiteContext } from '@travetto/context/support/test/context.js';
import { ModelQueryCrudSuite } from '@travetto/model-query/support/test/crud.js';

import { SqliteModelConfig } from '../src/config.ts';
import { SqliteModelService } from '../src/service.ts';

@WithSuiteContext()
@Suite()
class SqliteQueryCrudSuite extends ModelQueryCrudSuite {
  serviceClass = SqliteModelService;
  configClass = SqliteModelConfig;
}
