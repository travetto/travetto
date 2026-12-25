/** @jsxImportSource @travetto/email-inky/support */

import assert from 'node:assert/strict';

import { HLine, SUMMARY_STYLE, Summary, Title, Wrapper } from '@travetto/email-inky';
import { Suite, Test } from '@travetto/test';

import { renderJSX } from './util.ts';

@Suite('simple')
class SimpleComponentTest {
  @Test('creates a wrapper that you can attach classes to')
  async testWrapper() {
    const input = <Wrapper className="header"></Wrapper>;
    const expected = (
      <table align="center" className="header wrapper">
        <tbody>
          <tr>
            <td className="wrapper-inner"></td>
          </tr>
        </tbody>
      </table>
    );

    assert.strictEqual(await renderJSX(input), await renderJSX(expected));
  }

  @Test('creates an email summary element')
  async testSummary() {
    const input = <Summary>Welcome Friends</Summary>;
    const expected = (
      <span id="summary" style={SUMMARY_STYLE}>
        Welcome Friends
      </span>
    );

    assert.strictEqual(await renderJSX(input), await renderJSX(expected));
  }

  @Test('creates an email title element')
  async testTitle() {
    const input = <Title>Welcome Friends</Title>;
    const expected = <title>Welcome Friends</title>;

    assert.strictEqual(await renderJSX(input), await renderJSX(expected));
  }

  @Test('creates a horizontal rule that you can attach classes to')
  async testHLine() {
    const input = <HLine className="dotted"></HLine>;
    const expected = (
      <table className="dotted h-line">
        <tbody>
          <tr>
            <th>{'&nbsp;'}</th>
          </tr>
        </tbody>
      </table>
    );
    assert.strictEqual(await renderJSX(input), await renderJSX(expected));
  }
}
