import assert from 'node:assert/strict';

import { EmailCompileUtil } from '@travetto/email-compiler';
import { Suite, Test, TestFixtures } from '@travetto/test';

@Suite()
class ImageUtilTest {
  fixture = new TestFixtures();

  @Test('Verify Image Extraction')
  async verifyImageExtraction() {
    const text = `
<img src="/green.gif">

<div style="background-image: url(/blue.gif)"></div>

<div style="background: url('/red.gif')"></div>
`;

    const output = await EmailCompileUtil.inlineImages(text, { loader: this.fixture });

    assert.notInclude(output, 'red.gif');
    assert.notInclude(output, 'blue.gif');
    assert.notInclude(output, 'green.gif');
    assert.match(output, /src="[^"]+"/);
    assert.match(output, /background:\s*url[(]'[^')]+'[)]/);
    assert.match(output, /background-image:\s*url[(][^)]+[)]/);
  }
}
