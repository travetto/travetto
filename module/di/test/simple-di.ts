import assert from 'node:assert/strict';

import { DependencyRegistryIndex, InjectionError } from '@travetto/di';
import { Registry } from '@travetto/registry';
import { toConcrete } from '@travetto/runtime';
import { BeforeAll, Suite, Test } from '@travetto/test';

import { DbConfig } from './config.ts';
import {
  BasePattern,
  type BaseType,
  CustomDatabaseSymbol,
  CustomEmptySymbol,
  CustomInterfaceSymbol,
  CustomServiceInheritSymbol,
  Database,
  InterfaceType,
  LooseResolutionClass,
  LooseSymbol,
  ServiceInherit,
  ServiceInheritSymbol2,
  SetterInject,
  SpecificPattern,
  UsableMainClass,
  UsableSubClass,
  UsableSubSubClass
} from './dependencies.ts';

const FOUR = 4;

function doWork() {
  throw new Error('Uh-oh');
}

@Suite('di')
class DiTest {
  @Test('run')
  async run() {
    console.log('starting');
    await Registry.init();
    let inst = await DependencyRegistryIndex.getInstance(ServiceInherit);
    inst.doWork();
    assert.ok(inst.db);
    assert.strictEqual(inst.age, 30);

    inst = await DependencyRegistryIndex.getInstance(ServiceInherit, ServiceInheritSymbol2);
    inst.doWork();
    assert.ok(inst.db);
    assert.strictEqual(inst.age, 31);

    assert.strictEqual(inst.db.altConfig, undefined);
    assert.strictEqual(inst.db.dbConfig.getUrl(), 'mongodb://oscar');
  }

  @Test('runner')
  async runner() {
    assert.strictEqual(1, 1);

    assert.strictEqual(2 + 2, FOUR);

    assert.throws(doWork, Error);
  }
}

@Suite('di2')
class DiTest2 {
  @BeforeAll()
  async beforeAll() {
    await Registry.init();
  }

  @Test('run')
  async run() {
    console.log('starting');
    assert.strictEqual(30, 30);

    const inst = await DependencyRegistryIndex.getInstance(ServiceInherit);
    assert.ok(inst.db);

    inst.doWork();

    assert.strictEqual(inst.age, 30);

    assert.strictEqual(inst.db.altConfig, undefined);

    assert.strictEqual(inst.db.dbConfig.getUrl(), 'mongodb://oscar');
  }

  @Test('runner')
  async runner() {
    assert.strictEqual(1, 1);
    console.log('hi');

    assert.strictEqual(2 + 2, FOUR);
  }

  @Test('factory')
  async factory() {
    assert(true);
    const inst = await DependencyRegistryIndex.getInstance(ServiceInherit, CustomServiceInheritSymbol);

    assert(inst);

    assert.strictEqual(inst.age, 11);

    // assert(inst.db.dbConfig === undefined);

    assert(inst.db.dbConfig);
    assert.notOk(inst.db.dbConfig.temp);

    assert.strictEqual(inst.db.dbConfig.empty.age, 10);
  }

  @Test('factory with auto-wire after')
  async factory2() {
    assert(true);

    const inst = await DependencyRegistryIndex.getInstance(Database, CustomDatabaseSymbol);

    assert(inst);

    assert.strictEqual(inst.altConfig, undefined);

    assert.ok(inst.dbConfig);

    assert.strictEqual(inst.dbConfig.temp, 'any');

    assert.strictEqual(inst.dbConfig.empty.age, 20);
  }

  @Test('factory with auto-wire after')
  async factory3() {
    assert(true);

    const inst = await DependencyRegistryIndex.getInstance(Database);

    assert(inst);

    assert.strictEqual(inst.altConfig, undefined);

    assert.ok(inst.dbConfig);
  }

  @Test('factory with auto-wire after')
  async factory4() {
    assert(true);

    const inst = await DependencyRegistryIndex.getInstance(DbConfig, CustomEmptySymbol);

    assert(inst);

    assert.strictEqual(inst.empty.age, 10);
  }

  @Test('abstract inheritance')
  async absTract() {
    const types = DependencyRegistryIndex.getCandidates(BasePattern);
    assert.greaterThan(types.length, 0);

    const spec = DependencyRegistryIndex.getCandidates(SpecificPattern);
    assert.strictEqual(spec.length, 1);

    assert.strictEqual(types[0], spec[0]);

    const specInst = await DependencyRegistryIndex.getInstance(SpecificPattern);

    assert.instanceOf(specInst, SpecificPattern);
  }

  @Test('interface injection')
  async intInjection() {
    const BaseTypeTarget = toConcrete<BaseType>();
    const types = DependencyRegistryIndex.getCandidates(BaseTypeTarget);
    assert.greaterThan(types.length, 0);

    const spec = DependencyRegistryIndex.getCandidates(InterfaceType);
    assert.greaterThan(spec.length, 0);

    assert.strictEqual(types[0], spec[0]);

    const specInst = await DependencyRegistryIndex.getInstance(BaseTypeTarget);
    assert.instanceOf(specInst, InterfaceType);

    const customInst = await DependencyRegistryIndex.getInstance(BaseTypeTarget, CustomInterfaceSymbol);
    assert.instanceOf(customInst, InterfaceType);
  }

  @Test('overridden via subclass')
  async subclassVerification() {
    const types = DependencyRegistryIndex.getCandidates(UsableMainClass);
    assert.strictEqual(types.length, 2);

    const spec = DependencyRegistryIndex.getCandidates(UsableSubClass);
    assert.strictEqual(spec.length, 1);

    const specInst = await DependencyRegistryIndex.getInstance(UsableSubClass);
    assert.strictEqual(specInst.constructor, UsableSubClass);

    const specSpec = DependencyRegistryIndex.getCandidates(UsableSubSubClass);
    assert.strictEqual(specSpec.length, 2);

    await assert.rejects(() => DependencyRegistryIndex.getInstance(UsableSubSubClass), /Multiple candidate/i);
  }

  @Test('loose resolution')
  async looseResolution() {
    const types = DependencyRegistryIndex.getCandidates(LooseResolutionClass);
    assert.strictEqual(types.length, 2);

    const inst = await DependencyRegistryIndex.getInstance(LooseResolutionClass);

    const spec = await DependencyRegistryIndex.getInstance(LooseResolutionClass, LooseSymbol);

    assert.notStrictEqual(spec.name, inst.name);

    await assert.rejects(() => DependencyRegistryIndex.getInstance(LooseResolutionClass, Symbol.for('')), InjectionError);

    await assert.doesNotReject(() => DependencyRegistryIndex.getInstance(LooseResolutionClass, Symbol.for(''), 'loose'), InjectionError);

    const specLoose = await DependencyRegistryIndex.getInstance(LooseResolutionClass, Symbol.for(''), 'loose');

    assert.strictEqual(specLoose.name, inst.name);
  }

  @Test('Setter')
  async testSetter() {
    const inst = await DependencyRegistryIndex.getInstance(SetterInject);
    assert.instanceOf(inst._prop, LooseResolutionClass);
  }
}
