import assert from 'node:assert/strict';

import { Suite, Test } from '@travetto/test';
import { WebResponse } from '@travetto/web';
import { ConnectResponse } from '@travetto/web-connect';

@Suite()
class ConnectResponseSuite {
  @Test('Verify write flushes headers on first write')
  verifyWriteFlushesHeaders() {
    const webResponse = new WebResponse();
    const connectResponse = new ConnectResponse(webResponse);

    assert.strictEqual(connectResponse.headersSent, false);
    connectResponse.write('hello');
    assert.strictEqual(connectResponse.headersSent, true);
  }
}
