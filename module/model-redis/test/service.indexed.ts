import { RedisModelConfig, RedisModelService } from '@travetto/model-redis';
import { Suite } from '@travetto/test';

import { ModelIndexedSuite } from '@travetto/model-indexed/support/test/indexed.js';
import { ModelIndexedPolymorphismSuite } from '@travetto/model-indexed/support/test/polymorphism.js';

@Suite()
class RedisIndexedSuite extends ModelIndexedSuite {
  indexLimitSkew = 10;
  serviceClass = RedisModelService;
  configClass = RedisModelConfig;
  supportsUniqueIndexes = false;
}

@Suite()
class RedisIndexedPolymorphicSuite extends ModelIndexedPolymorphismSuite {
  indexLimitSkew = 10;
  serviceClass = RedisModelService;
  configClass = RedisModelConfig;
}
