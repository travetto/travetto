import assert from 'node:assert/strict';

import { Registry } from '@travetto/registry';
import { SchemaRegistryIndex } from '@travetto/schema';
import { BeforeAll, Suite, Test } from '@travetto/test';
import { Controller, ControllerRegistryIndex, Get, PathParam } from '@travetto/web';

/**
 * Test Controller For Fun
 */
@Controller('/test')
class TestController {
  /**
   * Get user by name
   * @param name User name as a number
   */
  @Get('/user/:name')
  async getUser(@PathParam() name: number) {}
}

@Suite()
export class ConfigureTest {
  @BeforeAll()
  async init() {
    await Registry.init();
  }

  @Test()
  async verifyConfiguration() {
    const config = ControllerRegistryIndex.getConfig(TestController);
    assert.ok(config);

    assert.strictEqual(config.class, TestController);
    assert.strictEqual(config.basePath, '/test');
    const schema = SchemaRegistryIndex.getConfig(TestController);
    assert.match(schema.description ?? '', /.*Fun.*/);

    assert.strictEqual(config.endpoints.length, 1);

    const ep = config.endpoints[0];
    const { parameters: params } = SchemaRegistryIndex.get(ep.class).getMethod(ep.methodName);
    assert.strictEqual(ep.httpMethod, 'GET');
    assert.strictEqual(ep.methodName, 'getUser');
    assert.strictEqual(ep.class, TestController);

    const endpointSchema = SchemaRegistryIndex.get(TestController).getMethod(ep.methodName);
    assert.strictEqual(endpointSchema.description, 'Get user by name');

    assert.strictEqual(ep.parameters.length, 1);

    assert.strictEqual(params[0].name, 'name');
    assert.strictEqual(params[0].description, 'User name as a number');
  }
}
