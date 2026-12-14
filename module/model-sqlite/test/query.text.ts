import { Suite } from '@travetto/test';

import { WithSuiteContext } from '@travetto/context/support/test/context.js';
import { ModelQueryTextSuite } from '@travetto/model-query/support/test/text.js';

import { SqliteModelConfig } from '../src/config.ts';
import { SqliteModelService } from '../src/service.ts';

@WithSuiteContext()
@Suite()
class SqliteQueryTextSuite extends ModelQueryTextSuite {
  serviceClass = SqliteModelService;
  configClass = SqliteModelConfig;
}
