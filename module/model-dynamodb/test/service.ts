import { DynamoDBModelConfig, DynamoDBModelService } from '@travetto/model-dynamodb';
import { Suite } from '@travetto/test';

import { ModelBasicSuite } from '@travetto/model/support/test/basic.js';
import { ModelBulkSuite } from '@travetto/model/support/test/bulk.js';
import { ModelCrudSuite } from '@travetto/model/support/test/crud.js';
import { ModelExpirySuite } from '@travetto/model/support/test/expiry.js';
import { ModelPolymorphismSuite } from '@travetto/model/support/test/polymorphism.js';

@Suite()
class DynamoDBBasicSuite extends ModelBasicSuite {
  serviceClass = DynamoDBModelService;
  configClass = DynamoDBModelConfig;
}

@Suite()
class DynamoDBCrudSuite extends ModelCrudSuite {
  serviceClass = DynamoDBModelService;
  configClass = DynamoDBModelConfig;
}

@Suite()
class DynamoDBBulkSuite extends ModelBulkSuite {
  serviceClass = DynamoDBModelService;
  configClass = DynamoDBModelConfig;
}

@Suite()
class DynamoDBExpirySuite extends ModelExpirySuite {
  serviceClass = DynamoDBModelService;
  configClass = DynamoDBModelConfig;
}

@Suite()
class DynamoDBPolymorphismSuite extends ModelPolymorphismSuite {
  serviceClass = DynamoDBModelService;
  configClass = DynamoDBModelConfig;
}
