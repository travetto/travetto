import { Suite } from '@travetto/test';

import { WithSuiteContext } from '@travetto/context/support/test/context.js';
import { ModelQueryAggregateSuite } from '@travetto/model-query/support/test/aggregate.js';

import { PostgresModelConfig } from '../src/config.ts';
import { PostgresModelService } from '../src/service.ts';

@WithSuiteContext()
@Suite()
class PostgreSQLQueryAggregateSuite extends ModelQueryAggregateSuite {
  serviceClass = PostgresModelService;
  configClass = PostgresModelConfig;
}
