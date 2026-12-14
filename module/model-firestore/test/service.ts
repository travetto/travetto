import { FirestoreModelConfig, FirestoreModelService } from '@travetto/model-firestore';
import { Suite } from '@travetto/test';

import { ModelBasicSuite } from '@travetto/model/support/test/basic.js';
import { ModelBulkSuite } from '@travetto/model/support/test/bulk.js';
import { ModelCrudSuite } from '@travetto/model/support/test/crud';
import { ModelPolymorphismSuite } from '@travetto/model/support/test/polymorphism.js';

@Suite()
class FirestoreBasicSuite extends ModelBasicSuite {
  serviceClass = FirestoreModelService;
  configClass = FirestoreModelConfig;
}

@Suite()
class FirestoreCrudSuite extends ModelCrudSuite {
  serviceClass = FirestoreModelService;
  configClass = FirestoreModelConfig;
}

@Suite()
class FirestoreBulkSuite extends ModelBulkSuite {
  serviceClass = FirestoreModelService;
  configClass = FirestoreModelConfig;
}

@Suite()
class FirestorePolymorphismSuite extends ModelPolymorphismSuite {
  serviceClass = FirestoreModelService;
  configClass = FirestoreModelConfig;
}
