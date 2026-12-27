import { Registry } from '@travetto/registry';
import { isClass } from '@travetto/runtime';
import { Max, Method, Min, Schema, SchemaRegistryIndex } from '@travetto/schema';
import { assert, BeforeAll, Suite, Test } from '@travetto/test';

@Schema()
class Base {
  id: string;
  name: string;
  @Max(110) @Min(1) age?: number;
}

type Picked = Pick<Base, 'name' | 'age'>;
type Omitted = Omit<Base, 'id'>;
type Part = Partial<Base>;
type Req = Required<Base>;

type Mixed = Pick<Base, 'name'> & Pick<Base, 'age'>;

@Schema()
class Container {
  picked: Picked;
  omitted: Omitted;
  part: Part;
  req: Req;
  mixed: Mixed;

  @Method()
  process(p: Picked, o: Omitted) {
    // Do nothing
  }

  @Method()
  processInline(p: Pick<Base, 'name'>, r: Required<Base>) {
    // Do nothing
  }
}

@Suite()
class MappedTypeSuite {
  @BeforeAll()
  ready() {
    return Registry.init();
  }

  @Test()
  async testMappedTypes() {
    const config = SchemaRegistryIndex.get(Container);
    assert.exists(config);

    const picked = config.getFields().picked;
    assert.ok(isClass(picked.type));
    // Verify structure of picked.type
    const pickedConfig = SchemaRegistryIndex.get(picked.type);
    assert.exists(pickedConfig.getFields().name);
    assert.exists(pickedConfig.getFields().age);
    assert.notOk(pickedConfig.getFields().id);
    assert.strictEqual(pickedConfig.getFields().age.min?.limit, 1);
    assert.strictEqual(pickedConfig.getFields().age.max?.limit, 110);

    const omitted = config.getFields().omitted;
    assert.ok(isClass(omitted.type));
    const omittedConfig = SchemaRegistryIndex.get(omitted.type);
    assert.exists(omittedConfig.getFields().name);
    assert.exists(omittedConfig.getFields().age);
    assert.notOk(omittedConfig.getFields().id);

    const part = config.getFields().part;
    assert.ok(isClass(part.type));
    const partConfig = SchemaRegistryIndex.get(part.type);
    assert.notOk(partConfig.getFields().id.required?.active);
    assert.notOk(partConfig.getFields().name.required?.active);

    const req = config.getFields().req;
    assert.ok(isClass(req.type));
    const reqConfig = SchemaRegistryIndex.get(req.type);
    assert.ok(reqConfig.getFields().age.required?.active);
  }

  @Test()
  async testMappedTypeParameters() {
    const method = SchemaRegistryIndex.get(Container).getMethod('process');
    assert.exists(method);

    const p = method.parameters[0];
    assert.ok(isClass(p.type));
    const pConfig = SchemaRegistryIndex.get(p.type);
    assert.exists(pConfig.getFields().name);
    assert.notOk(pConfig.getFields().id);

    const o = method.parameters[1];
    assert.ok(isClass(o.type));
    const oConfig = SchemaRegistryIndex.get(o.type);
    assert.exists(oConfig.getFields().name);
    assert.notOk(oConfig.getFields().id);
  }

  @Test()
  async testInlineMappedTypes() {
    const method = SchemaRegistryIndex.get(Container).getMethod('processInline');
    assert.exists(method);

    const p = method.parameters[0];
    assert.ok(isClass(p.type));
    const pConfig = SchemaRegistryIndex.get(p.type);
    assert.exists(pConfig.getFields().name);
    assert.notOk(pConfig.getFields().id);
    assert.notOk(pConfig.getFields().age);

    const r = method.parameters[1];
    assert.ok(isClass(r.type));
    const rConfig = SchemaRegistryIndex.get(r.type);
    assert.ok(rConfig.getFields().age.required?.active);
  }

  @Test()
  async testComplexMappedChainsAreFlattened() {
    const field = SchemaRegistryIndex.getNestedFieldConfig(Container, 'mixed');
    assert.ok(isClass(field?.type));

    const mixed = SchemaRegistryIndex.get(field.type);
    assert.exists(mixed);
    assert.exists(mixed.getField('age'));
    assert.exists(mixed.getField('name'));
    assert.notOk(mixed.getField('id'));
  }
}
