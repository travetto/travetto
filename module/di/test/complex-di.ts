import assert from 'node:assert/strict';

import { DependencyRegistryIndex, Injectable, InjectableFactory } from '@travetto/di';
import { toConcrete, Registry } from '@travetto/runtime';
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

/**
 * @concrete
 */
interface QualifiedTargetInterface {
  name: string;
}

const QualifiedTargetSymbol = Symbol.for('qualified-target');

class QualifiedTargetFactory {
  @InjectableFactory(QualifiedTargetSymbol)
  static getQualifiedFactory(): QualifiedTargetInterface {
    return { name: 'qualified' };
  }

  @InjectableFactory()
  static getDefaultFactory(): QualifiedTargetInterface {
    return { name: 'default' };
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
  async commonWithCustom() {
    assert((await DependencyRegistryIndex.getInstance(CommonWithCustom)) instanceof SubCommonWithCustomB);
  }

  @Test()
  async commonWithCustomFactory() {
    assert((await DependencyRegistryIndex.getInstance(CommonWithFactory)) instanceof CommonWithFactory);
  }

  @Test()
  async qualifiedTargetFactory() {
    const defaultInstance = await DependencyRegistryIndex.getInstance(toConcrete<QualifiedTargetInterface>());
    assert.strictEqual(defaultInstance.name, 'default');
    const qualifiedInstance = await DependencyRegistryIndex.getInstance(toConcrete<QualifiedTargetInterface>(), QualifiedTargetSymbol);
    assert.strictEqual(qualifiedInstance.name, 'qualified');
  }
}
