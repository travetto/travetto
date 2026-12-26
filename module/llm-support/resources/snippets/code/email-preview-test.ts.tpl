import { assert, Suite, Test } from '@travetto/test';

import { renderTransactionalEmail } from '../../src/email/render.ts';

@Suite()
class EmailPreviewTest {
  @Test()
  async preview() {
    const html = await renderTransactionalEmail({ title: 'Hello', message: 'World' });
    assert.includes(html, 'Hello');
  }
}
