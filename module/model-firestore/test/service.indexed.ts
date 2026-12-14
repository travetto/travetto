import { FirestoreModelConfig, FirestoreModelService } from '@travetto/model-firestore';
import { Suite } from '@travetto/test';

import { ModelIndexedSuite } from '@travetto/model-indexed/support/test/indexed.js';
import { ModelIndexedPolymorphismSuite } from '@travetto/model-indexed/support/test/polymorphism.js';

@Suite()
class FirestoreIndexedSuite extends ModelIndexedSuite {
  serviceClass = FirestoreModelService;
  configClass = FirestoreModelConfig;
  supportsUniqueIndexes = false;
}

@Suite()
class FirestoreIndexedPolymorphicSuite extends ModelIndexedPolymorphismSuite {
  serviceClass = FirestoreModelService;
  configClass = FirestoreModelConfig;
}
