import assert from 'node:assert';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { getManifestContext, ManifestModuleUtil, ManifestUtil, PackageUtil } from '@travetto/manifest';
import { RuntimeIndex } from '@travetto/runtime';
import { Suite, Test } from '@travetto/test';

import type { CommonPackConfig } from '../src/types.ts';
import { PackOperation } from '../support/bin/operation.ts';
import { ManifestProductionCommand } from '../support/cli.manifest_production.ts';

@Suite()
class PackManifestTests {
  @Test()
  async verifyManifestProductionCommandOutput() {
    const tempDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'trv-pack-manifest-'));
    const outputFile = path.join(tempDirectory, 'manifest.json');
    try {
      const command = new ManifestProductionCommand();
      await command.main(outputFile);

      const { generated: _actualGenerated, ...actual } = JSON.parse(await fs.readFile(outputFile, 'utf8'));
      const { generated: _expectedGenerated, ...expected } = JSON.parse(
        JSON.stringify(ManifestUtil.createProductionManifest(await ManifestUtil.buildManifest(getManifestContext())))
      );

      assert.deepStrictEqual(actual, expected);
    } finally {
      await fs.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifyWriteManifestEjectUsesTrvAndAutoBuild() {
    const config: CommonPackConfig = {
      buildDirectory: '/tmp/trv-pack-build',
      output: '/tmp/trv-pack-output.zip',
      clean: false,
      ejectFile: '/tmp/trv-eject.sh',
      mainName: 'app',
      mainFile: 'app.js',
      module: '@travetto/pack',
      envFile: '.env.js',
      manifestFile: 'manifest.json',
      workspaceResourceFolder: 'resources',
      rollupConfiguration: '@travetto/pack/support/rollup/build.ts',
      entryPoint: '@travetto/cli/support/entry.trv.ts',
      nodeFlags: [],
      entryArguments: [],
      externalDependencies: [],
      minify: false,
      sourcemap: false,
      includeSources: false
    };

    const lines: string[][] = [];
    for await (const line of PackOperation.writeManifest(config)) {
      lines.push(line);
    }

    const commandLine = lines.at(-1)!;
    const expectedTrv = RuntimeIndex.resolvePackageCommand('@travetto/cli', 'trv', '@travetto/pack');
    const expectedOutput = path.resolve(config.buildDirectory, config.manifestFile);

    assert.ok(commandLine.includes('TRV_AUTO_BUILD=true'), `Expected TRV_AUTO_BUILD=true in ${commandLine.join(' ')}`);
    assert.ok(commandLine.includes(`TRV_MODULE=${config.module}`), `Expected TRV_MODULE in ${commandLine.join(' ')}`);
    assert.ok(commandLine.includes(expectedTrv), `Expected trv bin path in ${commandLine.join(' ')}`);
    assert.ok(commandLine.includes('manifest:production'), `Expected manifest:production in ${commandLine.join(' ')}`);
    assert.ok(commandLine.includes(expectedOutput), `Expected output path in ${commandLine.join(' ')}`);
    assert.strictEqual(
      commandLine.some(token => token.includes('trvc')),
      false,
      `Did not expect trvc in ${commandLine.join(' ')}`
    );
  }

  @Test()
  async verifyManifestProductionCommandPreservesCustomOutputFolder() {
    const temporaryDirectory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'trv-pack-custom-out-')));
    const outputFile = path.join(temporaryDirectory, 'production-manifest.json');
    const originalWorkingDirectory = process.cwd();
    const originalModule = process.env.TRV_MODULE;
    try {
      const packageJsonPath = path.join(temporaryDirectory, 'package.json');
      await fs.mkdir(path.join(temporaryDirectory, 'src'), { recursive: true });
      await fs.writeFile(packageJsonPath, JSON.stringify({ name: 'pack-custom-out-app', version: '1.0.0', type: 'module' }), 'utf8');
      await fs.writeFile(path.join(temporaryDirectory, 'src', 'index.ts'), 'export const value = 1;\n', 'utf8');

      process.chdir(temporaryDirectory);
      delete process.env.TRV_MODULE;

      const existingManifest = await ManifestUtil.buildManifest({
        ...getManifestContext(temporaryDirectory),
        build: { outputFolder: 'build-out', toolFolder: '.trv/tool' }
      });
      await ManifestUtil.writeManifest(existingManifest);

      const packageBumpTime = new Date(Date.now() + 5000);
      await fs.utimes(packageJsonPath, packageBumpTime, packageBumpTime);

      const command = new ManifestProductionCommand();
      await command.main(outputFile);

      const produced = JSON.parse(await fs.readFile(outputFile, 'utf8'));
      assert.strictEqual(produced.build.outputFolder, 'build-out');
      assert.strictEqual(produced.modules['pack-custom-out-app'].outputFolder, 'build-out');
    } finally {
      process.chdir(originalWorkingDirectory);
      if (originalModule === undefined) {
        delete process.env.TRV_MODULE;
      } else {
        process.env.TRV_MODULE = originalModule;
      }
      ManifestModuleUtil.clearScanCache();
      PackageUtil.clearCache();
      await fs.rm(temporaryDirectory, { recursive: true, force: true });
    }
  }
}
