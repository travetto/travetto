import { Suite } from '@travetto/test';

import { WithSuiteContext } from '@travetto/context/support/test/context.js';
import { ModelQueryCrudSuite } from '@travetto/model-query/support/test/crud.js';

import { MysqlModelConfig } from '../src/config.ts';
import { MysqlModelService } from '../src/service.ts';

@WithSuiteContext()
@Suite()
class MySQLQueryCrudSuite extends ModelQueryCrudSuite {
  serviceClass = MysqlModelService;
  configClass = MysqlModelConfig;
}
