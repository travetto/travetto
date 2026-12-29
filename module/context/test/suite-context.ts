import assert from 'node:assert/strict';

import { type AsyncContext, AsyncContextValue, WithAsyncContext } from '@travetto/context';
import { Inject } from '@travetto/di';
import { Suite, Test } from '@travetto/test';

import { WithSuiteContext } from '@travetto/context/support/test/context.ts';
import { InjectableSuite } from '@travetto/di/support/test/suite.ts';

@Suite()
@InjectableSuite()
@WithSuiteContext()
class WithSuiteContextSuite {
  @Inject()
  context: AsyncContext;

  @Test()
  @WithAsyncContext()
  async basic() {
    assert.notStrictEqual(this.context, null);
    this.context.set('age', 20);
    assert.strictEqual(this.context.get('age'), 20);
  }

  @Test()
  @WithAsyncContext()
  async basicProp() {
    assert.notStrictEqual(this.context, null);
    const prop = new AsyncContextValue(this);
    prop.set(20);
    assert.strictEqual(prop.get(), 20);
  }
}
