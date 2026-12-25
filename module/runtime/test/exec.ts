import assert from 'node:assert/strict';
import { fork, spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import timers from 'node:timers/promises';

import { ExecUtil, Runtime } from '@travetto/runtime';
import { Suite, Test, TestFixtures } from '@travetto/test';

@Suite()
export class ExecUtilTest {
  fixture = new TestFixtures();

  @Test()
  async spawn() {
    const process = spawn('ls', ['-ls'], {
      cwd: Runtime.workspace.path
    });
    const result = await ExecUtil.getResult(process);
    assert.includes(result.stdout, 'package.json');
    assert.strictEqual(result.code, 0);
    assert(result.valid);
  }

  @Test()
  async spawnBad() {
    const process = spawn('ls', ['xxxx'], {
      cwd: Runtime.workspace.path
    });
    const result = await ExecUtil.getResult(process, { catch: true });
    assert.includes(result.stderr, 'xxxx');
    assert.greaterThan(result.code, 0);
    assert.notOk(result.valid);
  }

  @Test()
  async fork() {
    const process = fork(await this.fixture.resolve('echo.js'), { stdio: 'pipe' });
    process.stdin?.write('Hello World');
    process.stdin?.end();
    const result = await ExecUtil.getResult(process);
    assert.strictEqual(result.stdout, 'Hello World');
  }

  @Test()
  async pipe() {
    const src = this.fixture.readBinaryStream('/logo.png');

    const process = spawn('gm', ['convert', '-resize', '100x', '-auto-orient', '-strip', '-quality', '86', '-', '-']);

    const tempFile = path.resolve(os.tmpdir(), `${Math.random()}.png`);

    await Promise.all([pipeline(src, process.stdin!), pipeline(process.stdout!, createWriteStream(tempFile))]);

    const test = await fs.stat(tempFile);
    await fs.unlink(tempFile);
    assert.greaterThan(test.size, 0);
  }

  @Test()
  async testImmediateFail() {
    const process = spawn('npm', ['run', 'Cork'], { cwd: Runtime.workspace.path });
    await timers.setTimeout(600);
    const failure = await ExecUtil.getResult(process, { catch: true });
    assert.notOk(failure.valid);
  }

  @Test()
  testSplitArgs() {
    assert.deepStrictEqual(ExecUtil.splitArgs('hello world'), ['hello', 'world']);
    assert.deepStrictEqual(ExecUtil.splitArgs("'hello world'"), ['hello world']);
    assert.deepStrictEqual(ExecUtil.splitArgs('hello\tworld\n"goodbye\'s moon"'), ['hello', 'world', "goodbye's moon"]);
    assert.deepStrictEqual(ExecUtil.splitArgs('--flag="a b" hello\\ world'), ['--flag=a b', 'hello world']);
    assert.deepStrictEqual(ExecUtil.splitArgs('  ""  \'\'  '), ['', '']);
    assert.deepStrictEqual(ExecUtil.splitArgs('   \t\r\n  '), []);
  }
}
