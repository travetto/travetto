import assert from 'node:assert/strict';

import { DependencyRegistryIndex, Injectable, InjectableFactory } from '@travetto/di';
import { Registry } from '@travetto/registry';
import { asFull, toConcrete } from '@travetto/runtime';
import { BeforeEach, Suite, Test } from '@travetto/test';

@Injectable()
abstract class Common {}
@Injectable()
class SubCommonA extends Common {}

@Injectable()
class SubCommonB extends Common {}

@Injectable()
abstract class CommonWithSingle {}
@Injectable()
class SubCommonSingle extends CommonWithSingle {}

@Injectable()
abstract class CommonWithPrimary {}
@Injectable({ primary: true })
class SubCommonWithPrimaryA extends CommonWithPrimary {}

@Injectable()
class SubCommonWithPrimaryB extends CommonWithPrimary {}

@Injectable()
abstract class CommonWithCustom {}
@Injectable(Symbol.for('blah'))
class SubCommonWithCustomA extends CommonWithCustom {}

@Injectable()
class SubCommonWithCustomB extends CommonWithCustom {}

@Injectable()
abstract class CommonWithFactory {}
@Injectable(Symbol.for('blah'))
class SubCommonWithFactoryA extends CommonWithFactory {}

class CustomFactory {
  @InjectableFactory()
  static getCommonFactory(): CommonWithFactory {
    return new (class extends CommonWithFactory {})();
  }
}

@Injectable()
abstract class PrimaryWithFactory {}
@Injectable()
class SubPrimaryWithFactoryA extends PrimaryWithFactory {}

class PrimaryFactory {
  @InjectableFactory({ primary: true })
  static getPrimaryFactory(): PrimaryWithFactory {
    return asFull({});
  }
}

/**
 * @concrete
 */
interface PrimaryTargetInterface {
  name: string;
}

class PrimaryTargetFactory {
  @InjectableFactory({ primary: true })
  static getPrimaryFactory(): PrimaryTargetInterface {
    return { name: 'primary' };
  }

  @InjectableFactory()
  static getPrimaryFactoryAlt(): PrimaryTargetInterface {
    return { name: 'alt' };
  }
}

@Suite('complex-di')
class ComplexDiTest {
  @BeforeEach()
  init() {
    return Registry.init();
  }

  @Test()
  async commonWithDuplicates() {
    await assert.rejects(() => DependencyRegistryIndex.getInstance(Common), /multiple/i);
  }

  @Test()
  async commonWithSingle() {
    assert((await DependencyRegistryIndex.getInstance(CommonWithSingle)) instanceof SubCommonSingle);
  }

  @Test()
  async commonWithPrimary() {
    assert((await DependencyRegistryIndex.getInstance(CommonWithPrimary)) instanceof SubCommonWithPrimaryA);
  }

  @Test()
  async commonWithCustom() {
    assert((await DependencyRegistryIndex.getInstance(CommonWithCustom)) instanceof SubCommonWithCustomB);
  }

  @Test()
  async commonWithCustomFactory() {
    assert((await DependencyRegistryIndex.getInstance(CommonWithFactory)) instanceof CommonWithFactory);
  }

  @Test()
  async primaryWithFactory() {
    assert(!((await DependencyRegistryIndex.getInstance(PrimaryWithFactory)) instanceof SubPrimaryWithFactoryA));
  }

  @Test()
  async primaryTargetFactory() {
    assert.ok(!!(await DependencyRegistryIndex.getInstance(toConcrete<PrimaryTargetInterface>())));
  }
}
