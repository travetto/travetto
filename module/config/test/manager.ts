import assert from 'node:assert/strict';

import { Config, type ConfigSource, ConfigurationService, MemoryConfigSource } from '@travetto/config';
import { DependencyRegistryIndex, InjectableFactory } from '@travetto/di';
import { Registry } from '@travetto/registry';
import { Env, type UnknownRecord } from '@travetto/runtime';
import { ValidationResultError } from '@travetto/schema';
import { BeforeEach, Suite, Test } from '@travetto/test';

@Config('ignore')
class TestConfig {
  anonHosts = ['a', 'b'];
  name: string;
  connection: string;
  hosts: string[];
}

@Config('ignore')
class Test2Config {
  values: number[] = [];
}

@Config('nested')
class Nested {
  user?: {
    age: number;
    height: number;
  };
}

@Config('generic')
class Generic {
  name?: string;
  props?: UnknownRecord;
}

@Config('props')
class Properties {
  multiline?: string;
}

class Setup {
  @InjectableFactory()
  static getMemoryConfig(): ConfigSource {
    return new MemoryConfigSource(
      'override',
      {
        test: { beta: { values: [2, 4, 5] } },
        'test.alpha': {
          values: [1, 2, 3]
        },
        nested: { user: { age: 52 } },
        vague: {
          name: 'bob',
          props: {
            person: 20,
            age: true,
            child: { name: [1, 2, 3] }
          }
        }
      },
      1000
    );
  }
}

@Suite()
export class ManagerTest {
  config: ConfigurationService;

  @BeforeEach()
  async before() {
    Env.TRV_RESOURCES.add('@#test/fixtures');
    await Registry.init();
    this.config = await DependencyRegistryIndex.getInstance(ConfigurationService);
  }

  @Test()
  async verifyBasic() {
    const conf = await this.config.bindTo(TestConfig, new TestConfig(), 'db.mysql', false);
    assert.strictEqual(conf.name, 'Oscar');
  }

  @Test()
  async verifyTopLevelKeys() {
    const conf = await this.config.bindTo(Test2Config, new Test2Config(), 'test.beta', false);
    assert.strictEqual(conf.values.length, 3);

    const conf2 = await this.config.bindTo(Test2Config, new Test2Config(), 'test.alpha', false);
    assert.strictEqual(conf2.values.length, 3);
  }

  @Test()
  async nestedBindTo() {
    const result = await this.config.bindTo(Nested, {}, 'nested', false);
    assert.ok(result.user);
    assert.strictEqual(result.user.age, 52);
    assert.strictEqual(result.user.height, undefined);

    await assert.rejects(() => DependencyRegistryIndex.getInstance(Nested), ValidationResultError);
  }

  @Test()
  async genericBind() {
    const result = await this.config.bindTo(Generic, new Generic(), 'vague', false);
    assert.strictEqual(result.name, 'bob');
    assert.ok(result.props);
    assert.strictEqual(result.props.person, 20);
    assert.strictEqual(result.props.age, true);
    assert.deepStrictEqual(result.props.child, { name: [1, 2, 3] });
    assert.deepStrictEqual(result.props.jsonColor, ['2', '3', '4']);
    assert.deepStrictEqual(result.props.propsColor, '2,3,4');
    assert.strictEqual(result.props.superpower, 'green');
  }

  @Test()
  async propsMultiline() {
    const result = await this.config.bindTo(Properties, new Properties(), 'props', false);
    assert(result.multiline);
    assert.strictEqual(result.multiline, 'hello my name is bob');
  }
}
