import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import winPath from 'node:path/win32';

import { getManifestContext, ManifestModuleUtil, ManifestUtil, path as path2 } from '@travetto/manifest';
import { Suite, Test } from '@travetto/test';

@Suite()
class PathTests {
  @Test()
  verifyRelative() {
    const pwd = path.resolve().replace(/[a-z\- ]+/gi, '..');
    assert(pwd.includes('../../..'));
    assert.strictEqual(path.resolve(`${pwd}/test`), '/test');
  }

  @Test()
  verifyPathExt() {
    for (const file of ['C:\\user\\home\\sample.2.docx', 'C:/user/home/sample.2.docx', '/user/home/sample.2.docx']) {
      assert.strictEqual(path.basename(file), 'sample.2.docx');
      assert.strictEqual(path.extname(file), '.docx');
      assert.strictEqual(path.basename(file, path.extname(file)), 'sample.2');
      assert.strictEqual(path.basename(file), path2.basename(file));
      assert.strictEqual(path.extname(file), path2.extname(file));
      assert.strictEqual(path.basename(file, path.extname(file)), path2.basename(file, path2.extname(file)));
    }
  }

  @Test()
  verifyWin32Paths() {
    const winResolve = (...args: string[]): string => path2.toPosix(winPath.resolve(path.resolve(), ...args.map(path2.toPosix)));
    const winJoin = (root: string, ...args: string[]): string =>
      path2.toPosix(winPath.join(path2.toPosix(root), ...args.map(path2.toPosix)));

    assert.strictEqual(winResolve('C:\\Docs\\Bob', 'orange\\red.png'), 'C:/Docs/Bob/orange/red.png');
    assert.strictEqual(winResolve('C:\\Docs\\Bob', 'orange/red.png'), 'C:/Docs/Bob/orange/red.png');
    assert.strictEqual(winResolve('C:\\Docs\\Bob', '../red.png'), 'C:/Docs/red.png');

    assert.strictEqual(winJoin('C:\\Docs\\Bob', 'orange\\red.png'), 'C:/Docs/Bob/orange/red.png');
    assert.strictEqual(winJoin('C:\\Docs\\Bob', 'orange/red.png'), 'C:/Docs/Bob/orange/red.png');
    assert.strictEqual(winJoin('C:\\Docs\\Bob', '../red.png'), 'C:/Docs/red.png');
  }

  @Test()
  verifyIsValidModuleFile() {
    assert.strictEqual(ManifestModuleUtil.isValidModuleFile('src/sample.ts'), true);
    assert.strictEqual(ManifestModuleUtil.isValidModuleFile('support/sample.ts'), true);
    assert.strictEqual(ManifestModuleUtil.isValidModuleFile('index.ts'), true);
    assert.strictEqual(ManifestModuleUtil.isValidModuleFile('__index__.ts'), false);
    assert.strictEqual(ManifestModuleUtil.isValidModuleFile('test/sample.ts', false), false);
    assert.strictEqual(ManifestModuleUtil.isValidModuleFile('test/sample.ts', true), true);
    assert.strictEqual(ManifestModuleUtil.isValidModuleFile('scripts/sample.ts', true), false);
    assert.strictEqual(ManifestModuleUtil.isValidModuleFile('nested-package/support/sample.ts', true), false);
  }

  @Test()
  async verifyLookupTrieNestedPackageIsolation() {
    const tempDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'trie-test-'));
    try {
      const cliDirectory = path.join(tempDirectory, 'module', 'cli');
      const nestedDirectory = path.join(cliDirectory, 'nested-package', 'support');
      await fs.promises.mkdir(nestedDirectory, { recursive: true });
      await fs.promises.writeFile(path.join(cliDirectory, 'package.json'), '{}');
      await fs.promises.writeFile(path.join(cliDirectory, 'nested-package', 'package.json'), '{}');

      const lookup = ManifestUtil.lookupTrie(
        [{ name: '@travetto/cli', sourceFolder: 'module/cli' }],
        item => item.sourceFolder.split('/'),
        sub => !fs.existsSync(path.resolve(tempDirectory, ...sub, 'package.json'))
      );

      assert.strictEqual(lookup(['module', 'cli', 'src', 'main.ts'])?.name, '@travetto/cli');
      assert.strictEqual(lookup(['module', 'cli', 'nested-package', 'support', 'cli.basic.ts']), undefined);
    } finally {
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyLockfileWorkspaceBoundary() {
    const tempDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ctx-test-'));
    try {
      const monoRoot = path2.toPosix(path.resolve(tempDirectory, 'mono'));
      const standaloneDirectory = path2.toPosix(path.resolve(monoRoot, 'related', 'standalone'));
      const nestedDirectory = path2.toPosix(path.resolve(monoRoot, 'module', 'member'));

      await fs.promises.mkdir(path.join(standaloneDirectory, 'src'), { recursive: true });
      await fs.promises.mkdir(path.join(nestedDirectory, 'src'), { recursive: true });

      await fs.promises.writeFile(
        path.join(monoRoot, 'package.json'),
        JSON.stringify({ name: 'mono-root', type: 'module', workspaces: ['module/*'] })
      );
      await fs.promises.writeFile(
        path.join(standaloneDirectory, 'package.json'),
        JSON.stringify({ name: 'standalone-pkg', type: 'module' })
      );
      await fs.promises.writeFile(path.join(standaloneDirectory, 'package-lock.json'), '{}');
      await fs.promises.writeFile(path.join(nestedDirectory, 'package.json'), JSON.stringify({ name: 'member-pkg', type: 'module' }));

      const standaloneContext = getManifestContext(path.join(standaloneDirectory, 'src'));
      assert.strictEqual(standaloneContext.workspace.mono, false);
      assert.strictEqual(standaloneContext.workspace.path, standaloneDirectory);
      assert.strictEqual(standaloneContext.workspace.name, 'standalone-pkg');

      const memberContext = getManifestContext(path.join(nestedDirectory, 'src'));
      assert.strictEqual(memberContext.workspace.mono, true);
      assert.strictEqual(memberContext.workspace.path, monoRoot);
      assert.strictEqual(memberContext.main.name, 'member-pkg');
    } finally {
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }
}
