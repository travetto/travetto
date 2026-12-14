import { Suite } from '@travetto/test';

import { WithSuiteContext } from '@travetto/context/support/test/context.js';
import { ModelQueryAggregateSuite } from '@travetto/model-query/support/test/aggregate.js';

import { SqliteModelConfig } from '../src/config.ts';
import { SqliteModelService } from '../src/service.ts';

@WithSuiteContext()
@Suite()
class SqliteQueryAggregateSuite extends ModelQueryAggregateSuite {
  serviceClass = SqliteModelService;
  configClass = SqliteModelConfig;
}
