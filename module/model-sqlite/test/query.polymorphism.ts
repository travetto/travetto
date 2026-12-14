import { Suite } from '@travetto/test';

import { WithSuiteContext } from '@travetto/context/support/test/context.js';
import { ModelQueryPolymorphismSuite } from '@travetto/model-query/support/test/polymorphism.js';

import { SqliteModelConfig } from '../src/config.ts';
import { SqliteModelService } from '../src/service.ts';

@WithSuiteContext()
@Suite()
class SqliteQueryPolymorphismSuite extends ModelQueryPolymorphismSuite {
  serviceClass = SqliteModelService;
  configClass = SqliteModelConfig;
}
