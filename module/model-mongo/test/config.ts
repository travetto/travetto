import { MongoModelConfig } from '@travetto/model-mongo';
import { Registry } from '@travetto/registry';
import { assert, Suite, Test } from '@travetto/test';

@Suite()
class MongoConfigSuite {
  @Test()
  async simpleTest() {
    await Registry.init();

    const config = new MongoModelConfig();
    assert.exists(config);

    config.connectionString = 'mongodb+srv://user:password@hostname.com:3000/namespace';
    await config.finalizeConfig();

    assert.exists(config.srvRecord);
    assert.strictEqual(config.username, 'user');
    assert.strictEqual(config.password, 'password');
    assert.deepStrictEqual(config.hosts, ['hostname.com']);
    assert.strictEqual(config.port, 3000);
    assert.strictEqual(config.namespace, 'namespace');
  }

  @Test()
  async simpleTestWithDefaults() {
    await Registry.init();

    const config = new MongoModelConfig();
    assert.exists(config);

    config.connectionString = 'mongodb+srv://user:password@hostname.com:3000/namespace';
    config.srvRecord = false;
    await config.finalizeConfig();

    assert.notOk(config.srvRecord);
  }
}
