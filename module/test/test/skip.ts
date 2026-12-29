import assert from 'node:assert/strict';

import { hasFunction } from '@travetto/runtime';
import { SkipIf, SkipUnless, Suite, Test } from '@travetto/test';

@Suite()
class SkipMethodSuite {
  shouldSkip = true;
  shouldNotSkip = false;

  @Test()
  @SkipIf((instance: SkipMethodSuite) => instance.shouldSkip)
  skippedSync() {
    assert.ok(false);
  }

  @Test()
  @SkipIf(async (instance: SkipMethodSuite) => instance.shouldSkip)
  async skippedAsync() {
    assert.ok(false);
  }

  @Test()
  @SkipIf((instance: SkipMethodSuite) => instance.shouldNotSkip)
  notSkippedSync() {
    assert.ok(true);
  }

  @Test()
  @SkipIf(async (instance: SkipMethodSuite) => instance.shouldNotSkip)
  async notSkippedAsync() {
    assert.ok(true);
  }

  @Test()
  @SkipUnless((instance: SkipMethodSuite) => instance.shouldNotSkip)
  skippedUnlessSync() {
    assert.ok(false);
  }

  @Test()
  @SkipUnless(async (instance: SkipMethodSuite) => instance.shouldNotSkip)
  async skippedUnlessAsync() {
    assert.ok(false);
  }

  @Test()
  @SkipUnless((instance: SkipMethodSuite) => instance.shouldSkip)
  notSkippedUnlessSync() {
    assert.ok(true);
  }

  @Test()
  @SkipUnless(async (instance: SkipMethodSuite) => instance.shouldSkip)
  async notSkippedUnlessAsync() {
    assert.ok(true);
  }
}

@Suite()
@SkipIf(() => true)
class SkippedSuite {
  @Test()
  testShouldNotRun() {
    assert.ok(false);
  }
}

@Suite()
@SkipUnless(() => false)
class SkippedUnlessSuite {
  @Test()
  testShouldNotRun() {
    assert.ok(false);
  }
}

const hasFeature = hasFunction<{ feature(): void }>('feature');

@Suite()
class SuiteWithFeature {
  feature() {}

  @Test()
  @SkipUnless(hasFeature)
  shouldRun() {
    assert.ok(true);
  }
}

@Suite()
class SuiteWithoutFeature {
  @Test()
  @SkipUnless(hasFeature)
  shouldBeSkipped() {
    assert.ok(false);
  }
}

@Suite()
abstract class AbstractBaseSuite {
  @Test()
  inheritedTest() {
    assert.ok(true);
  }
}

@Suite()
class ConcreteChildSuite extends AbstractBaseSuite {
  @Test()
  childTest() {
    assert.ok(true);
  }
}
