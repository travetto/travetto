import assert from 'node:assert/strict';

import { DependencyRegistryIndex, getDefaultQualifier, Injectable, InjectableFactory } from '@travetto/di';
import { asFull, toConcrete, Registry } from '@travetto/runtime';
import { BeforeEach, Suite, Test } from '@travetto/test';

import { DependencyRegistryResolver } from '../src/registry/registry-resolver.ts';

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
    const primary = await DependencyRegistryIndex.getInstance(CommonWithPrimary);
    assert(primary instanceof SubCommonWithPrimaryA);
    const qualified = await DependencyRegistryIndex.getInstance(CommonWithPrimary, getDefaultQualifier(SubCommonWithPrimaryA));
    assert.strictEqual(primary, qualified);
    assert.strictEqual(DependencyRegistryIndex.getCandidates(CommonWithPrimary).length, 2);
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
    const instance = await DependencyRegistryIndex.getInstance(toConcrete<PrimaryTargetInterface>());
    assert.strictEqual(instance.name, 'primary');
    assert.strictEqual(DependencyRegistryIndex.getCandidates(toConcrete<PrimaryTargetInterface>()).length, 1);
  }

  @Test()
  async duplicatePrimaryThrows() {
    class DuplicateBase {}
    class DuplicateA extends DuplicateBase {}
    class DuplicateB extends DuplicateBase {}

    const resolver = new DependencyRegistryResolver();
    resolver.registerClass(
      {
        class: DuplicateA,
        method: 'constructor',
        factory: () => new DuplicateA(),
        candidateType: DuplicateA,
        primary: true
      },
      DuplicateBase
    );
    assert.throws(
      () =>
        resolver.registerClass(
          {
            class: DuplicateB,
            method: 'constructor',
            factory: () => new DuplicateB(),
            candidateType: DuplicateB,
            primary: true
          },
          DuplicateBase
        ),
      /multiple primary/i
    );
  }
}
