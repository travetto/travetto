import { Suite } from '@travetto/test';

import { WithSuiteContext } from '@travetto/context/support/test/context.js';
import { ModelExpirySuite } from '@travetto/model/support/test/expiry.js';

import { MysqlModelConfig } from '../src/config.ts';
import { MysqlModelService } from '../src/service.ts';

@WithSuiteContext()
@Suite()
class MySQLExpirySuite extends ModelExpirySuite {
  serviceClass = MysqlModelService;
  configClass = MysqlModelConfig;
}
