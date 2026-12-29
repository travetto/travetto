/** @jsxImportSource @travetto/email-inky/support */

import assert from 'node:assert/strict';

import { Center, Item, Menu } from '@travetto/email-inky';
import { Suite, Test } from '@travetto/test';

import { renderJSX } from './util.ts';

@Suite()
export class CenterComponentTest {
  @Test('applies a text-center class and center alignment attribute to the first child')
  async testCenter() {
    const input = (
      <Center>
        <div></div>
      </Center>
    );
    const expected = (
      <center>
        <div align="center" className="float-center"></div>
      </center>
    );

    assert.strictEqual(await renderJSX(input), await renderJSX(expected));
  }

  @Test("doesn't choke if center tags are nested")
  async testNested() {
    const input = (
      <Center>
        <Center></Center>
      </Center>
    );

    const expected = (
      <center>
        <center align="center" className="float-center"></center>
      </center>
    );

    assert.strictEqual(await renderJSX(input), await renderJSX(expected));
  }

  @Test('applies the class float-center to <item> elements')
  async testFloat() {
    const input = (
      <Center>
        <Menu>
          <Item href="#test">.</Item>
        </Menu>
      </Center>
    );

    const expected = (
      <center>
        <table align="center" className="float-center menu">
          <tbody>
            <tr>
              <td>
                <table>
                  <tbody>
                    <tr>
                      <th className="float-center menu-item">
                        <a href="#test">.</a>
                      </th>
                    </tr>
                  </tbody>
                </table>
              </td>
            </tr>
          </tbody>
        </table>
      </center>
    );

    assert.strictEqual(await renderJSX(input), await renderJSX(expected));
  }
}
