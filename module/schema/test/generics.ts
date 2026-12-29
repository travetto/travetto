import assert from 'node:assert/strict';

import { Registry } from '@travetto/registry';
import { isManagedClass } from '@travetto/runtime';
import { Method, Schema, SchemaRegistryIndex } from '@travetto/schema';
import { BeforeAll, Suite, Test } from '@travetto/test';

import { GenericArray } from './models/generic.ts';

@Schema()
class GenericItem {
  name: string;
}

/**
 * @virtual true
 */
interface GenericList<T> {
  items: T[];
}

/**
 * Generic response wrapper
 * @see body Wrapped response body #target
 */
class GenericResponse<T> {
  body: T;
}

@Schema()
class GenericContainer {
  value: GenericList<GenericItem>;
}

@Schema()
class GenericMethodContainer {
  @Method()
  async getItems(): Promise<GenericResponse<GenericItem[]>> {
    return new GenericResponse<GenericItem[]>();
  }

  @Method()
  async getArray(): Promise<GenericArray<GenericItem>> {
    return new GenericArray<GenericItem>();
  }
}

@Suite()
class GenericInstantiationSuite {
  @BeforeAll()
  ready() {
    return Registry.init();
  }

  @Test()
  async testGenericInstantiation() {
    const fields = SchemaRegistryIndex.get(GenericContainer).getFields();
    assert(fields.value);
    assert.ok(isManagedClass(fields.value.type));

    const valueConfig = SchemaRegistryIndex.get(fields.value.type).getFields();
    assert(valueConfig.items);
    assert.ok(valueConfig.items.array);
    assert.strictEqual(valueConfig.items.type, GenericItem);
  }

  @Test()
  async testInnerTypePropertyResolution() {
    const method = SchemaRegistryIndex.get(GenericMethodContainer).getMethod('getItems');
    assert(method.returnType);
    assert.ok(method.returnType.array);
    assert.strictEqual(method.returnType.type, GenericItem);
  }

  @Test()
  async testGenericClass() {
    const method = SchemaRegistryIndex.get(GenericMethodContainer).getMethod('getArray');
    assert(method.returnType);
    assert.ok(isManagedClass(method.returnType.type));
    assert.notStrictEqual(method.returnType.type, GenericArray);
    assert.strictEqual(Object.getPrototypeOf(method.returnType.type), GenericArray);
    const children = SchemaRegistryIndex.get(method.returnType.type);
    assert.strictEqual(children.getField('items').type, GenericItem);
  }
}
