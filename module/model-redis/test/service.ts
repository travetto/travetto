import { RedisModelConfig, RedisModelService } from '@travetto/model-redis';
import { Suite } from '@travetto/test';

import { ModelBasicSuite } from '@travetto/model/support/test/basic.js';
import { ModelBulkSuite } from '@travetto/model/support/test/bulk.js';
import { ModelCrudSuite } from '@travetto/model/support/test/crud.js';
import { ModelExpirySuite } from '@travetto/model/support/test/expiry.js';
import { ModelPolymorphismSuite } from '@travetto/model/support/test/polymorphism.js';

@Suite()
class RedisBasicSuite extends ModelBasicSuite {
  serviceClass = RedisModelService;
  configClass = RedisModelConfig;
}

@Suite()
class RedisCrudSuite extends ModelCrudSuite {
  indexLimitSkew = 10;
  serviceClass = RedisModelService;
  configClass = RedisModelConfig;
}

@Suite()
class RedisBulkSuite extends ModelBulkSuite {
  serviceClass = RedisModelService;
  configClass = RedisModelConfig;
}

@Suite()
class RedisExpirySuite extends ModelExpirySuite {
  serviceClass = RedisModelService;
  configClass = RedisModelConfig;
}

@Suite()
class RedisPolymorphismSuite extends ModelPolymorphismSuite {
  serviceClass = RedisModelService;
  configClass = RedisModelConfig;
}
