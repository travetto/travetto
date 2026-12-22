import assert from 'node:assert';

import { CliCommand, CliModuleFlag, CliParseUtil, HELP_FLAG } from '@travetto/cli';
import { Registry } from '@travetto/registry';
import { Env } from '@travetto/runtime';
import { SchemaRegistryIndex } from '@travetto/schema';
import { BeforeAll, Suite, Test } from '@travetto/test';

/**
 * My command
 */
@CliCommand()
class WithModule {
  @CliModuleFlag({ short: 'm' })
  module: string;

  main() {}
}

const expand = async (args: string[]): Promise<string[]> =>
  CliParseUtil.expandArgs(SchemaRegistryIndex.getConfig(WithModule), CliParseUtil.getArgs(args).args);

@Suite()
class ParseSuite {
  @BeforeAll()
  async setup() {
    await Registry.init();
  }

  @Test()
  async testArgs() {
    const expected = { cmd: 'bob', args: [HELP_FLAG], help: true };
    const expectedWithoutCmd = { cmd: undefined, args: [HELP_FLAG, 'bob'], help: true };
    assert.deepStrictEqual(CliParseUtil.getArgs([HELP_FLAG, 'bob']), expectedWithoutCmd);
    assert.deepStrictEqual(CliParseUtil.getArgs(['bob', HELP_FLAG]), expected);
    assert.deepStrictEqual(CliParseUtil.getArgs([...process.argv.slice(0, 2), 'bob', HELP_FLAG]), expected);
    assert.deepStrictEqual(CliParseUtil.getArgs([...process.argv.slice(0, 2), HELP_FLAG, 'bob']), expectedWithoutCmd);
    assert.match(CliParseUtil.getArgs(process.argv).cmd!, /test(:.*)?$/);
  }

  @Test()
  async testNegative() {
    assert.deepStrictEqual(CliParseUtil.getArgs(['-a=-5', '-b', '-5']), { cmd: undefined, args: ['-a=-5', '-b', '-5'], help: false });
  }

  @Test()
  async testHOverlap() {
    assert.deepStrictEqual(CliParseUtil.getArgs(['-hp', '-5']), { cmd: undefined, args: ['-hp', '-5'], help: false });
  }

  @Test()
  async testTokens() {
    assert.deepStrictEqual(CliParseUtil.tokenize('hello world'), ['hello', 'world']);
    assert.deepStrictEqual(CliParseUtil.tokenize("'hello world'"), ['hello world']);
    assert.deepStrictEqual(CliParseUtil.tokenize('hello\tworld\n"goodbye\'s moon"'), ['hello', 'world', "goodbye's moon"]);
    assert.deepStrictEqual(CliParseUtil.tokenize('--flag="a b" hello\\ world'), ['--flag=a b', 'hello world']);
  }

  @Test()
  async testExpand() {
    assert.deepStrictEqual(await expand(['bob', 'hello world', '+=@travetto/cli#test/fixtures/random.flags']), [
      'hello world',
      '--hello',
      "goodbye's moon",
      '-b',
      '20'
    ]);

    assert.deepStrictEqual(await expand(['bob', 'hello world', '--module', '@travetto/cli', '+=@#test/fixtures/random.flags']), [
      'hello world',
      '--module',
      '@travetto/cli',
      '--hello',
      "goodbye's moon",
      '-b',
      '20'
    ]);

    assert.deepStrictEqual(await expand(['bob', 'hello world', '--module=@travetto/cli', '+=@#test/fixtures/random.flags']), [
      'hello world',
      '--module=@travetto/cli',
      '--hello',
      "goodbye's moon",
      '-b',
      '20'
    ]);

    assert.deepStrictEqual(await expand(['bob', 'hello world', '-m', '@travetto/cli', '+=@#test/fixtures/random.flags']), [
      'hello world',
      '-m',
      '@travetto/cli',
      '--hello',
      "goodbye's moon",
      '-b',
      '20'
    ]);

    Env.TRV_MODULE.set('@travetto/cli');
    assert.deepStrictEqual(await expand(['bob', 'hello world', '+=@#test/fixtures/random.flags']), [
      'hello world',
      '--hello',
      "goodbye's moon",
      '-b',
      '20'
    ]);
  }
}
