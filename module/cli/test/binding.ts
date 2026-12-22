import assert from 'node:assert';

import { CliCommand, CliCommandRegistryAdapter, CliCommandSchemaUtil, CliFlag, CliParseUtil, type ParsedState } from '@travetto/cli';
import { Registry } from '@travetto/registry';
import { SchemaRegistryIndex, ValidationResultError } from '@travetto/schema';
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

const get = async (...args: string[]) => CliParseUtil.parse(SchemaRegistryIndex.getConfig(Entity), args);
const unused = (state: ParsedState) => state.unknown;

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

    const { all: parsed } = await get('--age=50');
    assert.strictEqual(parsed[0].type, 'flag');
    assert.strictEqual(parsed[0].fieldName, 'age');
    assert.strictEqual(parsed[0].value, '50');

    CliCommandSchemaUtil.bindInput(entity, await get('--age=50'));
    assert.strictEqual(entity.age, 50);

    const { all: emptyParsed } = await get('--age=');
    assert.strictEqual(emptyParsed[0].type, 'flag');
    assert.strictEqual(emptyParsed[0].fieldName, 'age');
    assert.strictEqual(emptyParsed[0].value, '');

    await assert.rejects(() => get('--age'), ValidationResultError);

    CliCommandSchemaUtil.bindInput(entity, await get('--age', '20', '-g', '20'));
    assert.strictEqual(entity.age, 20);

    await assert.rejects(() => get('--age', '20', '-g'), ValidationResultError);

    CliCommandSchemaUtil.bindInput(entity, await get('--age', '20', '-g', 'red'));
    assert(Number.isNaN(entity.age));

    process.env.COLOR_EO = '100';
    await assert.rejects(() => get('--color'), ValidationResultError);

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
    assert(color.aliases?.includes('env.COLOR_EO'));
    assert(color.aliases?.includes('-l'));
    assert(color.aliases?.includes('--color'));
    assert.deepStrictEqual(color.enum?.values?.toSorted(), ['blue', 'green']);

    const age = schema.fields.age;
    assert.strictEqual(age.description, 'My age');
    assert.strictEqual(age.required?.active, false);
    assert.strictEqual(age.type, Number);
    assert(age.aliases?.includes('-g'));
    assert(age.aliases?.includes('--age'));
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
    assert(state.all.find(x => x.type === 'flag' && x.input === '-i' && x.value === '-10'));

    CliCommandSchemaUtil.bindInput(entity, state);
    args = CliCommandSchemaUtil.bindInput(entity, state);
    assert.deepStrictEqual(args, ['george', true, ['200']]);
    assert.deepStrictEqual(entity.ids, [-10, 22]);
  }

  @Test()
  async testEnv() {
    let state = await get('george');
    assert.strictEqual(state.all.length, 1);
    assert.strictEqual(state.all[0].type, 'arg');

    process.env.COLOR_EO = 'green';

    state = await get('george');
    assert.strictEqual(state.all.length, 2);
    assert.strictEqual(state.all[0].type, 'flag');
    assert.strictEqual(state.all[0].input, 'env.COLOR_EO');
    assert.strictEqual(state.all[1].type, 'arg');
  }

  @Test()
  async testNegative() {
    let state = await get('--age=-5');
    const negativeAge = state.flags.find(f => f.fieldName === 'age' && f.value === '-5');
    assert(negativeAge);

    state = await get('-g', '-5');
    const negativeAge2 = state.flags.find(f => f.fieldName === 'age' && f.value === '-5');
    assert(negativeAge2);
  }

  @Test()
  async hOverlap() {
    const state = await get('-h', '5');
    assert.strictEqual(state.all.length, 1);

    assert.strictEqual(state.flags[0].type, 'flag');
    assert.strictEqual(state.flags[0].fieldName, 'happy');
    assert.strictEqual(state.flags[0].value, '5');
  }

  @Test()
  async testInvalidAliases() {
    class MultiCharShortCommand {
      @CliFlag({ short: 'hp' })
      happy?: number;

      main() {}
    }

    const multiCharAdapter = new CliCommandRegistryAdapter(MultiCharShortCommand);
    multiCharAdapter.register({ name: 'test:multi' });
    assert.throws(() => multiCharAdapter.finalize(), /single character/);

    class ConflictingAliasCommand {
      @CliFlag({ short: 'x' })
      first?: string;

      @CliFlag({ short: 'x' })
      second?: string;

      main() {}
    }

    const conflictAdapter = new CliCommandRegistryAdapter(ConflictingAliasCommand);
    conflictAdapter.register({ name: 'test:conflict' });
    assert.throws(() => conflictAdapter.finalize(), /Conflicting CLI flag/);
  }

  @Test()
  async testBoolean() {
    let state = await get('--fun');
    assert.strictEqual(state.all.length, 1);

    assert.strictEqual(state.all[0].type, 'flag');
    assert.strictEqual(state.all[0].value, true);

    await assert.rejects(() => get('--fun=0'), ValidationResultError);

    state = await get('-f', '0');
    assert.strictEqual(state.all.length, 2);

    assert.strictEqual(state.all[0].type, 'flag');
    assert.strictEqual(state.all[0].value, true);

    assert.strictEqual(state.all[1].type, 'arg');
    assert.strictEqual(state.all[1].input, '0');

    state = await get('--no-fun');
    assert.strictEqual(state.all.length, 1);

    assert.strictEqual(state.all[0].type, 'flag');
    assert.strictEqual(state.all[0].value, false);
  }

  @Test()
  async testLongArgs() {
    let state = await get('--long=hello');
    assert.strictEqual(state.all.length, 1);

    assert.strictEqual(state.all[0].type, 'flag');
    assert.strictEqual(state.all[0].value, 'hello');

    state = await get('--long=a=b=c=d', '--long', 'goodby');
    assert.strictEqual(state.all.length, 2);

    assert.strictEqual(state.all[0].type, 'flag');
    assert.strictEqual(state.all[0].value, 'a=b=c=d');

    assert.strictEqual(state.all[1].type, 'flag');
    assert.strictEqual(state.all[1].value, 'goodby');

    state = await get('--long=--hello,--gogo');
    assert.strictEqual(state.all.length, 1);

    assert.strictEqual(state.all[0].type, 'flag');
    assert.strictEqual(state.all[0].value, '--hello,--gogo');
  }
}
