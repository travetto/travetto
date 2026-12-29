import assert from 'node:assert/strict';

import {
  CliCommand,
  CliCommandRegistryAdapter,
  CliCommandRegistryIndex,
  CliCommandSchemaUtil,
  CliFlag,
  CliParseUtil,
  type ParsedState
} from '@travetto/cli';
import { Registry } from '@travetto/registry';
import { SchemaRegistryIndex } from '@travetto/schema';
import { BeforeAll, Suite, Test } from '@travetto/test';
/**
 * My command
 */
@CliCommand()
class Entity {
  ids?: number[] = [];

  fun?: boolean;

  long?: string[];

  /**
   * My color
   *
   * @alias -l
   * @alias env.COLOR_EO
   */
  color?: 'green' | 'blue';

  /** My age */
  @CliFlag({ short: 'g' })
  age?: number;

  @CliFlag({ short: 'h' })
  happy?: number;

  main(file: string, force: boolean, args?: string[]) {}
}

class MultiCharShortCommand {
  @CliFlag({ short: 'hp' })
  happy?: number;

  main() {}
}

class ConflictingAliasCommand {
  @CliFlag({ short: 'x' })
  first?: string;

  @CliFlag({ short: 'y' })
  second?: string;

  main() {}
}

const get = async (...args: string[]) =>
  CliParseUtil.parse(SchemaRegistryIndex.getConfig(Entity), args, CliCommandRegistryIndex.get(Entity).parseConfig!);
const unused = (state: ParsedState) => state.unknown;

@CliCommand()
class ShortFlagCollisionCommand {
  mainScripts = true;

  @CliFlag({ short: 'm' })
  module?: string;

  main() {}
}

@Suite()
class SchemaBindingSuite {
  async checkArgs(args: string[], expected: unknown[], raw?: unknown[]) {
    const entity = new Entity();
    const parsed = await get(...args);
    const found = CliCommandSchemaUtil.bindInput(entity, parsed);
    assert.deepStrictEqual(found, expected);
    if (raw) {
      assert.deepStrictEqual(unused(parsed), raw);
    }
  }

  @BeforeAll()
  async init() {
    await Registry.init();
  }

  @Test()
  async testFlags() {
    const entity = new Entity();
    CliCommandSchemaUtil.bindInput(entity, await get('--age', '30'));
    assert.strictEqual(entity.age, 30);

    CliCommandSchemaUtil.bindInput(entity, await get('-g', '40'));
    // @ts-ignore
    assert.strictEqual(entity.age, 40);

    const { values: parsed } = await get('--age=50');
    assert.strictEqual(parsed.age, '50');

    CliCommandSchemaUtil.bindInput(entity, await get('--age=50'));
    assert.strictEqual(entity.age, 50);

    const { values: emptyParsed } = await get('--age=');
    assert.strictEqual(emptyParsed.age, '');

    CliCommandSchemaUtil.bindInput(entity, await get('--age', '20', '-g', '20'));
    assert.strictEqual(entity.age, 20);

    CliCommandSchemaUtil.bindInput(entity, await get('--age', '20', '-g', 'red'));
    assert.ok(Number.isNaN(entity.age));

    process.env.COLOR_EO = '100';

    CliCommandSchemaUtil.bindInput(entity, await get());
    assert.strictEqual(entity.color, '100');
  }

  @Test()
  async testSchema() {
    const schema = SchemaRegistryIndex.getConfig(Entity);
    assert.strictEqual(schema.description, 'My command');
    const color = schema.fields.color;
    assert.strictEqual(color.description, 'My color');
    assert.strictEqual(color.required?.active, false);
    assert.strictEqual(color.type, String);
    assert.ok(color.aliases);
    assert(color.aliases.includes('env.COLOR_EO'));
    assert(color.aliases.includes('-l'));
    assert(color.aliases.includes('--color'));
    assert.deepStrictEqual(color.enum?.values?.toSorted(), ['blue', 'green']);

    const age = schema.fields.age;
    assert.strictEqual(age.description, 'My age');
    assert.strictEqual(age.required?.active, false);
    assert.strictEqual(age.type, Number);
    assert.ok(age.aliases);
    assert(age.aliases.includes('-g'));
    assert(age.aliases.includes('--age'));
  }

  @Test()
  async testBindArgs() {
    await this.checkArgs(['-g', '20', 'george'], ['george', undefined, undefined]);
    await this.checkArgs(['-g', '20', '--age', 'george'], [undefined, undefined, undefined]);
    await this.checkArgs(['-g', '20', 'george', '1'], ['george', true, undefined]);
    await this.checkArgs(['-g', '20', 'george', 'red'], ['george', false, undefined]);
    await this.checkArgs(['-g', '20', 'george', 'true', 'orange'], ['george', true, ['orange']]);
    await this.checkArgs(
      ['-g', '20', 'george', 'true', '--', '--age', '20', 'orange'],
      ['george', true, undefined],
      ['--age', '20', 'orange']
    );
    await this.checkArgs(
      ['-g', '20', 'george', 'true', '-z', '--gravy', '--', '--age', '20', 'orange'],
      ['george', true, undefined],
      ['-z', '--gravy', '--age', '20', 'orange']
    );
  }

  @Test()
  async bindNegativeNumbers() {
    const entity = new Entity();
    let state = await get('-i', '10', '-i', '20', 'george');

    CliCommandSchemaUtil.bindInput(entity, state);
    let args = CliCommandSchemaUtil.bindInput(entity, state);
    assert.deepStrictEqual(entity.ids, [10, 20]);
    assert.deepStrictEqual(args, ['george', undefined, undefined]);

    state = await get('-i', '-10', '--ids', '22', 'george', 'yes', '200');
    assert.deepStrictEqual(state.values.ids, ['-10', '22']);

    CliCommandSchemaUtil.bindInput(entity, state);
    args = CliCommandSchemaUtil.bindInput(entity, state);
    assert.deepStrictEqual(args, ['george', true, ['200']]);
    assert.deepStrictEqual(entity.ids, [-10, 22]);
  }

  @Test()
  async testEnv() {
    let state = await get('george');
    assert.deepStrictEqual(state.values, {});
    assert.deepStrictEqual(state.positionals, ['george']);

    process.env.COLOR_EO = 'green';

    state = await get('george');
    assert.strictEqual(state.values.color, 'green');
    assert.deepStrictEqual(state.positionals, ['george']);
  }

  @Test()
  async testNegative() {
    let state = await get('--age=-5');
    assert.strictEqual(state.values.age, '-5');

    state = await get('-g', '-5');
    assert.strictEqual(state.values.age, '-5');
  }

  @Test()
  async hOverlap() {
    const state = await get('-h', '5');
    assert.strictEqual(state.values.happy, '5');
    assert.deepStrictEqual(state.positionals, []);
  }

  @Test()
  async testInvalidAliases() {
    const multiCharAdapter = new CliCommandRegistryAdapter(MultiCharShortCommand);
    multiCharAdapter.register({ name: 'test:multi' });
    assert.throws(() => multiCharAdapter.finalize(), /single character/);

    const conflictSchema = SchemaRegistryIndex.getConfig(ConflictingAliasCommand);
    const originalAliases = conflictSchema.fields.second.aliases;
    conflictSchema.fields.second.aliases = ['-x'];
    try {
      const conflictAdapter = new CliCommandRegistryAdapter(ConflictingAliasCommand);
      conflictAdapter.register({ name: 'test:conflict' });
      assert.throws(() => conflictAdapter.finalize(), /Conflicting CLI flag/);
    } finally {
      conflictSchema.fields.second.aliases = originalAliases;
    }
  }

  @Test()
  async testBoolean() {
    let state = await get('--fun');
    assert.strictEqual(state.values.fun, true);
    assert.deepStrictEqual(state.positionals, []);

    state = await get('--fun=0');
    assert.strictEqual(state.values.fun, '0');

    state = await get('-f', '0');
    assert.strictEqual(state.values.fun, true);
    assert.deepStrictEqual(state.positionals, ['0']);

    state = await get('--no-fun');
    assert.strictEqual(state.values.fun, false);
    assert.deepStrictEqual(state.positionals, []);
  }

  @Test()
  async testLongArgs() {
    let state = await get('--long=hello');
    assert.deepStrictEqual(state.values.long, ['hello']);

    state = await get('--long=a=b=c=d', '--long', 'goodby');
    assert.deepStrictEqual(state.values.long, ['a=b=c=d', 'goodby']);

    state = await get('--long=--hello,--gogo');
    assert.deepStrictEqual(state.values.long, ['--hello,--gogo']);
  }

  @Test()
  async testAutoShortFlagCollision() {
    const config = CliCommandRegistryIndex.get(ShortFlagCollisionCommand).parseConfig!;
    assert.strictEqual(config.options.mainScripts.short, undefined);
    assert.strictEqual(config.options.module.short, 'm');

    const command = new ShortFlagCollisionCommand();
    const state = await CliParseUtil.parse(SchemaRegistryIndex.getConfig(ShortFlagCollisionCommand), ['-m', '@recipes/api'], config);
    CliCommandSchemaUtil.bindInput(command, state);
    assert.strictEqual(command.module, '@recipes/api');
    assert.deepStrictEqual(state.positionals, []);
  }
}
