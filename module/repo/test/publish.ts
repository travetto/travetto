import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { IndexedModule } from '@travetto/manifest';
import { type ExecutionResult, Runtime } from '@travetto/runtime';
import { Suite, Test } from '@travetto/test';

import { PackageManager } from '../support/bin/package-manager.ts';

function createDryRunResult(filePaths: string[]): ExecutionResult {
  return {
    stdout: JSON.stringify([{ files: filePaths.map(filePath => ({ path: filePath })) }]),
    stderr: '',
    code: 0,
    valid: true
  };
}

@Suite()
class RepoPublishTests {
  @Test()
  async verifyPublishedModulesTarballs() {
    const previousCache = process.env.npm_config_cache;
    const cacheDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'repo-npm-cache-'));
    process.env.npm_config_cache = cacheDirectory;
    try {
      const moduleFolders = ['module/manifest', 'module/transformer', 'module/web-rpc', 'module/cli'];
      for (const moduleFolder of moduleFolders) {
        const module = { sourcePath: path.resolve(Runtime.workspace.path, moduleFolder) } as IndexedModule;
        const packedFiles = await PackageManager.validatePackedTarball(module);
        assert(packedFiles.some(file => file === 'dist/index.js'));
        assert(packedFiles.some(file => file === 'dist/index.d.ts'));
        assert(packedFiles.some(file => file === 'dist/index.js.map'));
        assert(!packedFiles.some(file => file.startsWith('src/') || file.startsWith('test/') || file.endsWith('.d.ts.map')));
      }
    } finally {
      if (previousCache === undefined) {
        delete process.env.npm_config_cache;
      } else {
        process.env.npm_config_cache = previousCache;
      }
      await fs.rm(cacheDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyTarballValidationRejectsInvalidContents() {
    const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'repo-publish-test-'));
    try {
      const distDirectory = path.join(temporaryDirectory, 'dist');
      await fs.mkdir(distDirectory, { recursive: true });
      await fs.writeFile(
        path.join(distDirectory, 'index.js.map'),
        JSON.stringify({ version: 3, file: 'index.js', sources: ['index.ts'], sourcesContent: ['export {};'] })
      );

      const mockModule = { sourcePath: temporaryDirectory } as IndexedModule;

      await assert.rejects(
        () => PackageManager.validatePackedTarball(mockModule, createDryRunResult(['README.md'])),
        /Missing compiled dist\/\*\.js files/
      );

      await assert.rejects(
        () => PackageManager.validatePackedTarball(mockModule, createDryRunResult(['dist/index.js', 'dist/index.js.map'])),
        /Missing declaration file dist\/index\.d\.ts/
      );

      await assert.rejects(
        () =>
          PackageManager.validatePackedTarball(
            mockModule,
            createDryRunResult(['dist/index.js', 'dist/index.d.ts', 'dist/index.js.map', 'src/index.ts', 'dist/index.d.ts.map'])
          ),
        /Contains forbidden files: src\/index\.ts, dist\/index\.d\.ts\.map/
      );

      await fs.writeFile(path.join(distDirectory, 'index.js.map'), JSON.stringify({ version: 3, file: 'index.js', sources: ['index.ts'] }));
      await assert.rejects(
        () =>
          PackageManager.validatePackedTarball(mockModule, createDryRunResult(['dist/index.js', 'dist/index.d.ts', 'dist/index.js.map'])),
        /missing inlineSources/
      );

      await fs.writeFile(
        path.join(distDirectory, 'index.js.map'),
        JSON.stringify({
          version: 3,
          file: 'index.js',
          sourceRoot: '/Users/example/project/',
          sources: ['index.ts'],
          sourcesContent: ['export {};']
        })
      );
      await assert.rejects(
        () =>
          PackageManager.validatePackedTarball(mockModule, createDryRunResult(['dist/index.js', 'dist/index.d.ts', 'dist/index.js.map'])),
        /absolute sourceRoot/
      );

      await fs.writeFile(
        path.join(distDirectory, 'index.js.map'),
        JSON.stringify({ version: 3, file: 'index.js', sources: ['index.ts'], sourcesContent: ['export {};'] })
      );
      await fs.writeFile(
        path.join(temporaryDirectory, 'package.json'),
        JSON.stringify({ name: '@test/missing-export', version: '1.0.0', exports: { '.': './dist/index.js' } })
      );
      await assert.rejects(
        () =>
          PackageManager.validatePackedTarball(mockModule, createDryRunResult(['dist/index.js', 'dist/index.d.ts', 'dist/index.js.map'])),
        /exports" must expose "\.\/package\.json"/
      );
    } finally {
      await fs.rm(temporaryDirectory, { recursive: true, force: true });
    }
  }
}
