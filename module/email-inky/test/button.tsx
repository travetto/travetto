/** @jsxImportSource @travetto/email-inky/support */

import assert from 'node:assert/strict';

import { Button } from '@travetto/email-inky';
import { Suite, Test } from '@travetto/test';

import { renderJSX } from './util.ts';

const SPACER_16 = (
  <table className="spacer">
    <tbody>
      <tr>
        <td height="16px" style="font-size:16px;line-height:16px;">
          {'&nbsp;'}
        </td>
      </tr>
    </tbody>
  </table>
);

@Suite('Button')
class ButtonComponentTest {
  @Test('creates a simple button')
  async testButton() {
    const input = <Button href="http://zurb.com">Button</Button>;
    const expected = (
      <>
        <table className="button">
          <tbody>
            <tr>
              <td>
                <table>
                  <tbody>
                    <tr>
                      <td>
                        <a href="http://zurb.com">Button</a>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </td>
            </tr>
          </tbody>
        </table>
        {SPACER_16}
      </>
    );

    assert.strictEqual(await renderJSX(input), await renderJSX(expected));
  }

  @Test('creates a button with target="_blank" attribute')
  async testTarget() {
    const input = (
      <Button href="http://zurb.com" target="_blank">
        Button
      </Button>
    );
    const expected = (
      <>
        <table className="button">
          <tbody>
            <tr>
              <td>
                <table>
                  <tbody>
                    <tr>
                      <td>
                        <a href="http://zurb.com" target="_blank">
                          Button
                        </a>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </td>
            </tr>
          </tbody>
        </table>
        {SPACER_16}
      </>
    );

    assert.strictEqual(await renderJSX(input), await renderJSX(expected));
  }

  @Test('creates a button with classes')
  async testClasses() {
    const input = (
      <Button className="small alert" href="http://zurb.com">
        Button
      </Button>
    );
    const expected = (
      <>
        <table className="small alert button">
          <tbody>
            <tr>
              <td>
                <table>
                  <tbody>
                    <tr>
                      <td>
                        <a href="http://zurb.com">Button</a>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </td>
            </tr>
          </tbody>
        </table>
        {SPACER_16}
      </>
    );

    assert.strictEqual(await renderJSX(input), await renderJSX(expected));
  }

  @Test('creates a correct expanded button')
  async testExpanded() {
    const input = (
      <Button expanded={true} href="http://zurb.com">
        Button
      </Button>
    );
    const expected = (
      <>
        <table className="expand button">
          <tbody>
            <tr>
              <td>
                <table>
                  <tbody>
                    <tr>
                      <td>
                        <center>
                          <a href="http://zurb.com" align="center" className="float-center">
                            Button
                          </a>
                        </center>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </td>
              <td className="expander"></td>
            </tr>
          </tbody>
        </table>
        {SPACER_16}
      </>
    );

    assert.strictEqual(await renderJSX(input), await renderJSX(expected));
  }
}
