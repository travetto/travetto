import { Suite } from '@travetto/test';

import { WithSuiteContext } from '@travetto/context/support/test/context.js';
import { ModelQuerySuite } from '@travetto/model-query/support/test/query.js';

import { MysqlModelConfig } from '../src/config.ts';
import { MysqlModelService } from '../src/service.ts';

@WithSuiteContext()
@Suite()
class MySQLQuerySuite extends ModelQuerySuite {
  serviceClass = MysqlModelService;
  configClass = MysqlModelConfig;
  supportsGeo = false;
}
