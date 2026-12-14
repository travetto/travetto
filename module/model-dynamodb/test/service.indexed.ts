import { DynamoDBModelConfig, DynamoDBModelService } from '@travetto/model-dynamodb';
import { Suite } from '@travetto/test';

import { ModelIndexedSuite } from '@travetto/model-indexed/support/test/indexed.js';
import { ModelIndexedPolymorphismSuite } from '@travetto/model-indexed/support/test/polymorphism.js';

@Suite()
class DynamoDBIndexedSuite extends ModelIndexedSuite {
  serviceClass = DynamoDBModelService;
  configClass = DynamoDBModelConfig;
  supportsUniqueIndexes = false;
}

@Suite()
class DynamoDBIndexedPolymorphicSuite extends ModelIndexedPolymorphismSuite {
  serviceClass = DynamoDBModelService;
  configClass = DynamoDBModelConfig;
}
