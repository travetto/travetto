import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { getManifestContext, ManifestIndex, ManifestUtil } from '@travetto/manifest';
import { Runtime } from '@travetto/runtime';
import { Suite, Test } from '@travetto/test';

import { PackConfigUtil } from '../src/config-util.ts';
import type { DockerPackConfig } from '../src/types.ts';
import { PackOperation } from '../support/bin/operation.ts';

@Suite()
class UnbundledPackTests {
  #buildConfig(buildDirectory: string): DockerPackConfig {
    return {
      buildDirectory,
      output: '',
      clean: true,
      mainName: 'pack',
      mainFile: 'pack.js',
      module: '@travetto/pack',
      envFile: '.env',
      manifestFile: 'manifest.json',
      workspaceResourceFolder: 'resources-workspace',
      disablePrototype: true,
      rollupConfiguration: '@travetto/pack/support/rollup/build.ts',
      entryPoint: '@travetto/cli/support/entry.trv.ts',
      nodeFlags: [],
      entryArguments: [],
      externalDependencies: [],
      minify: false,
      sourcemap: false,
      includeSources: false,
      dockerFactory: '@travetto/pack/support/pack.dockerfile.ts',
      dockerImage: 'node:22-alpine',
      dockerName: 'pack',
      unbundled: true,
      dockerRuntime: {
        os: 'alpine',
        folder: '/app',
        user: 'app',
        userId: 2000,
        group: 'app',
        groupId: 2000
      }
    };
  }

  @Test()
  async verifyUnbundledDockerfileCmd() {
    const config = this.#buildConfig('/tmp/pack-unbundled-dockerfile-test');
    const dockerfile = PackConfigUtil.dockerStandardFile(config);

    assert(!dockerfile.includes('ENTRYPOINT'));
    assert.ok(
      dockerfile.includes(
        'CMD ["node","--env-file-if-exists=.env","--disable-proto=delete","node_modules/@travetto/cli/dist/support/entry.trv.js"]'
      )
    );
  }

  @Test()
  async verifyUnbundledStagingLayout() {
    const buildDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'pack-unbundled-stage-'));
    try {
      const cliContext = getManifestContext(path.resolve(Runtime.workspace.path, 'module/cli'));
      const cliIndex = new ManifestIndex(await ManifestUtil.ensureManifest(cliContext));
      const config = { ...this.#buildConfig(buildDirectory), module: '@travetto/cli' };

      for await (const _ of PackOperation.writeEnv(config)) {
        // Consume
      }
      for await (const _ of PackOperation.writeManifest(config)) {
        // Consume
      }
      for await (const _ of PackOperation.stageUnbundled(config, cliIndex)) {
        // Consume
      }

      assert.strictEqual(fs.existsSync(path.join(buildDirectory, '.env')), true);
      assert.strictEqual(fs.existsSync(path.join(buildDirectory, 'manifest.json')), true);
      assert.strictEqual(fs.existsSync(path.join(buildDirectory, 'node_modules', '@travetto/runtime', 'package.json')), true);
      assert.strictEqual(fs.existsSync(path.join(buildDirectory, 'node_modules', '@travetto/runtime', 'dist', 'index.js')), true);
      assert.strictEqual(
        fs.existsSync(path.join(buildDirectory, 'node_modules', '@travetto/cli', 'dist', 'support', 'entry.trv.js')),
        true
      );
      assert(!fs.existsSync(path.join(buildDirectory, 'node_modules', Runtime.main.name)));
      assert(!fs.existsSync(path.join(buildDirectory, config.mainFile)));
    } finally {
      await fs.promises.rm(buildDirectory, { recursive: true, force: true });
    }
  }
}
