import { MongoModelConfig, MongoModelService } from '@travetto/model-mongo';
import { Suite } from '@travetto/test';

import { ModelIndexedSuite } from '@travetto/model-indexed/support/test/indexed.js';
import { ModelIndexedPolymorphismSuite } from '@travetto/model-indexed/support/test/polymorphism.js';

@Suite()
class MongoIndexedSuite extends ModelIndexedSuite {
  serviceClass = MongoModelService;
  configClass = MongoModelConfig;
}

@Suite()
class MongoIndexedPolymorphicSuite extends ModelIndexedPolymorphismSuite {
  serviceClass = MongoModelService;
  configClass = MongoModelConfig;
}
