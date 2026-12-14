import { Suite } from '@travetto/test';

import { WithSuiteContext } from '@travetto/context/support/test/context.js';
import { ModelQueryCrudSuite } from '@travetto/model-query/support/test/crud.js';

import { PostgresModelConfig } from '../src/config.ts';
import { PostgresModelService } from '../src/service.ts';

@WithSuiteContext()
@Suite()
class PostgreSQLQueryCrudSuite extends ModelQueryCrudSuite {
  serviceClass = PostgresModelService;
  configClass = PostgresModelConfig;
}
