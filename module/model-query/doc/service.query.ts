import { Config } from '@travetto/config';
import { Injectable } from '@travetto/di';
import type {
  ModelQueryAggregateSupport,
  ModelQueryCrudSupport,
  ModelQueryFacetSupport,
  ModelQuerySuggestSupport
} from '@travetto/model-query';
import { Suite } from '@travetto/test';

import { ModelQueryAggregateSuite } from '@travetto/model-query/support/test/aggregate.js';
import { ModelQueryCrudSuite } from '@travetto/model-query/support/test/crud.js';
import { ModelQueryFacetSuite } from '@travetto/model-query/support/test/facet.js';
import { ModelQueryPolymorphismSuite } from '@travetto/model-query/support/test/polymorphism.js';
import { ModelQuerySuite } from '@travetto/model-query/support/test/query.js';
import { ModelQuerySuggestSuite } from '@travetto/model-query/support/test/suggest.js';

import { QueryModelService } from './query-service.ts';

@Config('model.custom')
class CustomModelConfig {}

@Injectable()
class CustomModelService
  extends QueryModelService
  implements ModelQueryAggregateSupport, ModelQueryCrudSupport, ModelQueryFacetSupport, ModelQuerySuggestSupport {}

@Suite()
class CustomQuerySuite extends ModelQuerySuite {
  serviceClass = CustomModelService;
  configClass = CustomModelConfig;
}

@Suite()
class CustomQueryAggregateSuite extends ModelQueryAggregateSuite {
  serviceClass = CustomModelService;
  configClass = CustomModelConfig;
}

@Suite()
class CustomQueryCrudSuite extends ModelQueryCrudSuite {
  serviceClass = CustomModelService;
  configClass = CustomModelConfig;
}

@Suite()
class CustomQueryFacetSuite extends ModelQueryFacetSuite {
  serviceClass = CustomModelService;
  configClass = CustomModelConfig;
}

@Suite()
class CustomQueryPolymorphismSuite extends ModelQueryPolymorphismSuite {
  serviceClass = CustomModelService;
  configClass = CustomModelConfig;
}

@Suite()
class CustomQuerySuggestSuite extends ModelQuerySuggestSuite {
  serviceClass = CustomModelService;
  configClass = CustomModelConfig;
}
