import assert from 'node:assert/strict';

import { Suite, Test } from '@travetto/test';
import { CookieJar } from '@travetto/web';

@Suite()
class CookieJarSuite {
  @Test()
  async simpleTest() {
    const jar = new CookieJar();
    await jar.importCookieHeader('age=  20, gonzo; height=30; auth=10000000xx; random!!!');

    assert.strictEqual(jar.get('age'), '20, gonzo');
    assert.strictEqual(jar.get('height'), '30');
    assert.strictEqual(jar.get('auth'), '10000000xx');
    assert.includes(jar, 'random!!!');
  }

  @Test()
  async simpleSignTest() {
    const jar = new CookieJar({}, ['test']);
    jar.set({ name: 'test', value: 'green' });

    assert.includes(jar, 'test');
    assert.doesNotInclude(jar, 'test.sig');

    const reload = new CookieJar({}, ['test']);
    await reload.import(jar.getAll());

    assert.includes(reload, 'test');
    assert.doesNotInclude(reload, 'test.sig');

    const output = await jar.exportSetCookieHeader();
    assert(output.find(x => x.includes('test.sig')));
  }

  @Test()
  async simplSignMismatch() {
    const jar = new CookieJar({}, ['test']);
    jar.set({ name: 'test', value: 'green' });
    jar.set({ name: 'test2', value: 'green', signed: false });

    assert.notOk(jar.has('test', { signed: false }));
    assert(jar.has('test', { signed: true }));
    assert.includes(jar, 'test');

    assert(jar.has('test2', { signed: false }));
    assert.notOk(jar.has('test2', { signed: true }));
    assert.doesNotInclude(jar, 'test2');

    const unsigned = new CookieJar();
    unsigned.set({ name: 'test', value: 'green' });
    assert(unsigned.has('test', { signed: false }));
    assert.includes(unsigned, 'test');
    assert.notOk(unsigned.has('test', { signed: true }));
  }

  @Test()
  async signWithoutKeys() {
    const jar = new CookieJar();
    assert.throws(() => {
      jar.set({ name: 'test', value: 'green', signed: true });
    }, /Signing keys required/i);
  }
}
