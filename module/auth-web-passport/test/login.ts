import assert from 'node:assert';

import { Suite, Test } from '@travetto/test';

import { LocalRequestDispatcher } from '@travetto/web/support/test/dispatcher.js';
import { BaseWebSuite } from '@travetto/web/support/test/suite/base.js';

@Suite()
class PassportLoginSuite extends BaseWebSuite {
  dispatcherType = LocalRequestDispatcher;

  @Test()
  async simpleTest() {
    assert(true);
  }
}
