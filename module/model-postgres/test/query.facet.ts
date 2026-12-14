import { Suite } from '@travetto/test';

import { WithSuiteContext } from '@travetto/context/support/test/context.js';
import { ModelQueryFacetSuite } from '@travetto/model-query/support/test/facet.js';

import { PostgresModelConfig } from '../src/config.ts';
import { PostgresModelService } from '../src/service.ts';

@WithSuiteContext()
@Suite()
class PostgreSQLQueryFacetSuite extends ModelQueryFacetSuite {
  serviceClass = PostgresModelService;
  configClass = PostgresModelConfig;
}
