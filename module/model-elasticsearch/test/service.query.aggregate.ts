import { ElasticsearchModelConfig, ElasticsearchModelService } from '@travetto/model-elasticsearch';
import { Suite } from '@travetto/test';

import { ModelQueryAggregateSuite } from '@travetto/model-query/support/test/aggregate.js';

@Suite()
class ElasticsearchQueryAggregateSuite extends ModelQueryAggregateSuite {
  serviceClass = ElasticsearchModelService;
  configClass = ElasticsearchModelConfig;
}
