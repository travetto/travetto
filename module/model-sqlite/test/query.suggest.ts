import { Suite } from '@travetto/test';

import { WithSuiteContext } from '@travetto/context/support/test/context.js';
import { ModelQuerySuggestSuite } from '@travetto/model-query/support/test/suggest.js';

import { SqliteModelConfig } from '../src/config.ts';
import { SqliteModelService } from '../src/service.ts';

@WithSuiteContext()
@Suite()
class SqliteQuerySuggestSuite extends ModelQuerySuggestSuite {
  serviceClass = SqliteModelService;
  configClass = SqliteModelConfig;
}
