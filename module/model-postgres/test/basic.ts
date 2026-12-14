import { Suite } from '@travetto/test';

import { WithSuiteContext } from '@travetto/context/support/test/context.js';
import { ModelBasicSuite } from '@travetto/model/support/test/basic.js';
import { ModelBulkSuite } from '@travetto/model/support/test/bulk.js';
import { ModelCrudSuite } from '@travetto/model/support/test/crud.js';
import { ModelExpirySuite } from '@travetto/model/support/test/expiry.js';
import { ModelPolymorphismSuite } from '@travetto/model/support/test/polymorphism.js';

import { PostgresModelConfig } from '../src/config.ts';
import { PostgresModelService } from '../src/service.ts';

@WithSuiteContext()
@Suite()
class PostgreSQLBasicSuite extends ModelBasicSuite {
  serviceClass = PostgresModelService;
  configClass = PostgresModelConfig;
}

@WithSuiteContext()
@Suite()
class PostgreSQLCrudSuite extends ModelCrudSuite {
  serviceClass = PostgresModelService;
  configClass = PostgresModelConfig;
}

@WithSuiteContext()
@Suite()
class PostgreSQLQueryPolymorphismSuite extends ModelPolymorphismSuite {
  serviceClass = PostgresModelService;
  configClass = PostgresModelConfig;
}

@WithSuiteContext()
@Suite()
class PostgreSQLBulkSuite extends ModelBulkSuite {
  serviceClass = PostgresModelService;
  configClass = PostgresModelConfig;
}

@WithSuiteContext()
@Suite()
class PostgreSQLExpirySuite extends ModelExpirySuite {
  serviceClass = PostgresModelService;
  configClass = PostgresModelConfig;
}
