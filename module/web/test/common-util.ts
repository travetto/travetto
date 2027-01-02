import assert from 'node:assert/strict';

import { Suite, Test } from '@travetto/test';
import { WebCommonUtil } from '@travetto/web';

@Suite()
export class WebCommonUtilTest {
  @Test()
  orderDependents() {
    const items = [
      {
        key: 'first'
      },
      {
        after: ['first', 'fourth'],
        key: 'fifth'
      },
      {
        after: ['first'],
        key: 'third'
      },
      {
        after: ['first'],
        key: 'second'
      },
      {
        after: ['first', 'second'],
        key: 'fourth'
      },
      {
        after: ['fifth'],
        key: 'sixth'
      }
    ] as const;

    const ordered = WebCommonUtil.ordered(items);
    assert.deepStrictEqual(
      ordered.map(x => x.key),
      ['first', 'third', 'second', 'fourth', 'fifth', 'sixth']
    );

    const ordered2 = WebCommonUtil.ordered([{ key: 'tenth', before: ['second'] }, ...items]);
    assert.deepStrictEqual(
      ordered2.map(x => x.key),
      ['tenth', 'first', 'third', 'second', 'fourth', 'fifth', 'sixth']
    );
  }

  @Test()
  validateMimesAllowDeny() {
    const validator = WebCommonUtil.mimeTypeMatcher(['!image/tiff', 'image/*']);

    assert.ok(validator('image/png'));
    assert(!validator('image/tiff'));
    assert(!validator('image'));
    assert(!validator('img'));
  }

  @Test()
  validateDeny() {
    const validator = WebCommonUtil.mimeTypeMatcher(['!image/tiff']);

    assert.ok(validator('image/png'));
    assert(!validator('image/tiff'));
    assert.ok(validator('image'));
    assert.ok(validator('img'));
  }

  @Test()
  validateAllow() {
    const validator = WebCommonUtil.mimeTypeMatcher(['image/*']);

    assert.ok(validator('image/png'));
    assert.ok(validator('image/tiff'));
    assert(!validator('image'));
    assert(!validator('img'));
  }

  @Test()
  parseQueryParams() {
    assert.deepStrictEqual(WebCommonUtil.parseQueryParams(undefined), {});
    assert.deepStrictEqual(WebCommonUtil.parseQueryParams(''), {});
    assert.deepStrictEqual(WebCommonUtil.parseQueryParams('a=1&b=2&a=3&b=4&a=5'), {
      a: ['1', '3', '5'],
      b: ['2', '4']
    });
    assert.deepStrictEqual(WebCommonUtil.parseQueryParams('single=value'), {
      single: 'value'
    });
  }
}
