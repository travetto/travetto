import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { ExistingRawSourceMap, LoadResult, PluginContext } from 'rolldown';

import { Suite, Test } from '@travetto/test';

import type { CommonPackConfig } from '../src/types.ts';
import { PackOperation } from '../support/bin/operation.ts';
import { inputSourceMapPlugin } from '../support/rolldown/rolldown-input-sourcemap.ts';

function createConfig(buildDirectory: string, sourcemap: boolean): CommonPackConfig {
  return {
    buildDirectory,
    output: path.join(buildDirectory, 'output.zip'),
    clean: false,
    mainScripts: true,
    mainName: 'app',
    mainFile: 'app.js',
    module: '@travetto/pack',
    envFile: '.env',
    manifestFile: 'manifest.json',
    workspaceResourceFolder: 'resources',
    rolldownConfiguration: '@travetto/pack/support/rolldown/build.ts',
    entryPoint: '@travetto/cli/support/entry.trv.ts',
    nodeFlags: [],
    entryArguments: [],
    externalDependencies: [],
    minify: false,
    sourcemap,
    includeSources: false
  };
}

function invokeLoad(plugin: ReturnType<typeof inputSourceMapPlugin>, id: string): LoadResult {
  const hook = plugin.load;
  const loadFunction = typeof hook === 'function' ? hook : hook?.handler;
  assert.ok(loadFunction);
  return loadFunction.call({} as PluginContext, id, undefined!) as LoadResult;
}

@Suite()
class PackSourceMapTests {
  @Test()
  async verifyWriteEntryScriptSourceMapFlag() {
    const tempDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'trv-pack-entry-'));
    try {
      for (const _line of await Array.fromAsync(PackOperation.writeEntryScript(createConfig(tempDirectory, true)))) {
        // Drain generator
      }
      const enabledShell = await fs.readFile(path.join(tempDirectory, 'app.sh'), 'utf8');
      const enabledCmd = await fs.readFile(path.join(tempDirectory, 'app.cmd'), 'utf8');
      assert.ok(enabledShell.includes('--enable-source-maps'));
      assert.ok(enabledCmd.includes('--enable-source-maps'));

      for (const _line of await Array.fromAsync(PackOperation.writeEntryScript(createConfig(tempDirectory, false)))) {
        // Drain generator
      }
      const disabledShell = await fs.readFile(path.join(tempDirectory, 'app.sh'), 'utf8');
      const disabledCmd = await fs.readFile(path.join(tempDirectory, 'app.cmd'), 'utf8');
      assert.ok(!disabledShell.includes('--enable-source-maps'));
      assert.ok(!disabledCmd.includes('--enable-source-maps'));
    } finally {
      await fs.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyInputSourceMapPluginLoadsAndResolvesSources() {
    const tempDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'trv-pack-map-'));
    const outputDirectory = path.join(tempDirectory, 'dist', 'src');
    await fs.mkdir(outputDirectory, { recursive: true });
    const jsFile = path.join(outputDirectory, 'sample.js');
    const mapFile = path.join(outputDirectory, 'sample.js.map');
    const sourceMap: ExistingRawSourceMap = {
      version: 3,
      file: 'sample.js',
      sources: ['../../src/sample.ts'],
      names: [],
      mappings: 'AAAA'
    };

    try {
      await fs.writeFile(jsFile, 'export const value = 1;\n//# sourceMappingURL=sample.js.map\n', 'utf8');
      await fs.writeFile(mapFile, JSON.stringify(sourceMap), 'utf8');

      assert.strictEqual(invokeLoad(inputSourceMapPlugin(false), jsFile), null);

      const loaded = invokeLoad(inputSourceMapPlugin(true), jsFile);
      assert.ok(loaded && typeof loaded === 'object');
      assert.strictEqual(loaded.code, 'export const value = 1;\n');
      assert.ok(loaded.map && typeof loaded.map === 'object' && 'sources' in loaded.map);
      assert.deepStrictEqual(loaded.map.sources, [path.resolve(outputDirectory, '../../src/sample.ts')]);
      assert.strictEqual(loaded.map.sourceRoot, undefined);

      const inlineFile = path.join(outputDirectory, 'inline.js');
      await fs.writeFile(inlineFile, 'export const value = 2;\n//# sourceMappingURL=data:application/json;base64,e30=\n', 'utf8');
      assert.strictEqual(invokeLoad(inputSourceMapPlugin(true), inlineFile), null);
    } finally {
      await fs.rm(tempDirectory, { recursive: true, force: true });
    }
  }
}
