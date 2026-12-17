import fs from 'node:fs/promises';
import path from 'node:path';

import { cliTpl } from '@travetto/cli';
import { getManifestContext, type ManifestIndex, ManifestUtil, PackageUtil } from '@travetto/manifest';
import { Env, JSONUtil, Runtime, RuntimeIndex } from '@travetto/runtime';

import type { CommonPackConfig } from '../../src/types.ts';
import { ActiveShellCommand, ShellCommands } from './shell.ts';
import { PackUtil } from './util.ts';

/**
 * General pack operations
 */
export class PackOperation {
  static async *title(config: CommonPackConfig, title: string): AsyncIterable<string[]> {
    if (config.ejectFile) {
      yield ActiveShellCommand.comment(title);
      yield ActiveShellCommand.echo(title);
    } else {
      yield [title];
    }
  }

  /**
   * Clean out pack workspace, removing all content
   */
  static async *clean(config: CommonPackConfig): AsyncIterable<string[]> {
    if (!config.clean) {
      return;
    }

    yield* PackOperation.title(config, cliTpl`${{ title: 'Cleaning Output' }} ${{ path: config.buildDirectory }}`);

    if (config.ejectFile) {
      yield ActiveShellCommand.rmRecursive(config.buildDirectory);
      if (config.output) {
        yield ActiveShellCommand.rmRecursive(config.output);
      }
      yield ActiveShellCommand.mkdir(config.buildDirectory);
    } else {
      await fs.rm(config.buildDirectory, { recursive: true, force: true });
      if (config.output) {
        await fs.rm(config.output, { recursive: true, force: true });
      }
      await fs.mkdir(config.buildDirectory, { recursive: true });
    }
  }

  /**
   * Invoke bundler (rollup) to produce output in workspace folder
   */
  static async *bundle(config: CommonPackConfig): AsyncIterable<string[]> {
    const manifest = await ManifestUtil.ensureManifest();
    if (manifest.generated !== RuntimeIndex.manifest.generated) {
      RuntimeIndex.init(manifest);
    }

    const cwd = RuntimeIndex.manifest.workspace.path;

    const bundleCommand = [
      process.argv0,
      RuntimeIndex.resolvePackageCommand('rolldown', 'rolldown', '@travetto/pack'),
      '-c',
      RuntimeIndex.resolveFileImport(config.rollupConfiguration)
    ];

    const entryPointFile = path.relative(cwd, RuntimeIndex.getFromImport(config.entryPoint)!.outputFile);

    const env = {
      ...Object.fromEntries(
        (
          [
            ['BUNDLE_ENTRY', entryPointFile],
            ['BUNDLE_MAIN_FILE', config.mainFile],
            ['BUNDLE_COMPRESS', config.minify],
            ['BUNDLE_SOURCEMAP', config.sourcemap],
            ['BUNDLE_SOURCES', config.includeSources],
            ['BUNDLE_OUTPUT', config.buildDirectory],
            ['BUNDLE_EXTERNAL', config.externalDependencies.map(module => module.split(':')[0]).join(',')]
          ] as const
        )
          .filter(pair => pair[1] === false || pair[1])
          .map(pair => [pair[0], `${pair[1]}`])
      ),
      ...Env.TRV_MANIFEST.export(ManifestUtil.getManifestLocation(RuntimeIndex.manifest, config.module))
    };

    const properties = (['minify', 'sourcemap', 'entryPoint'] as const)
      .map(key => cliTpl`${{ subtitle: key }}=${{ param: config[key] }}`)
      .join(' ');

    yield* PackOperation.title(config, cliTpl`${{ title: 'Bundling Output' }} ${properties}`);

    if (config.ejectFile) {
      yield* Object.entries(env)
        .filter(pair => !!pair[1])
        .map(pair => ActiveShellCommand.export(pair[0], pair[1]));
      yield ActiveShellCommand.chdir(cwd);
      yield bundleCommand;
      yield ActiveShellCommand.chdir(path.resolve());
    } else {
      await PackUtil.runCommand(bundleCommand, { cwd, env: { ...process.env, ...env }, stdio: [0, 'pipe', 2] });
      const stat = await fs.stat(path.resolve(config.buildDirectory, config.mainFile));
      yield [cliTpl`${{ title: 'Bundled Output ' }} ${{ identifier: 'sizeKb' }}=${{ param: Math.trunc(stat.size / 2 ** 10) }}`];
    }
  }

  /**
   * Stage pre-compiled dist/ and pruned production dependencies for unbundled execution
   */
  static async *stageUnbundled(config: CommonPackConfig, index: ManifestIndex = RuntimeIndex): AsyncIterable<string[]> {
    if (index === RuntimeIndex) {
      const manifest = await ManifestUtil.ensureManifest();
      if (manifest.generated !== RuntimeIndex.manifest.generated) {
        RuntimeIndex.init(manifest);
      }
    }

    const productionModules = [...index.getModuleList('all')].map(name => index.getModule(name)!).filter(module => module.production);

    const externalDirectories = new Map<string, string>();
    const pending: { name: string; fromPath: string }[] = [];

    for (const module of productionModules) {
      const packageJson = PackageUtil.readPackage(module.sourcePath);
      for (const dependency of Object.keys(packageJson.dependencies ?? {})) {
        if (!index.getModule(dependency)) {
          pending.push({ name: dependency, fromPath: module.sourcePath });
        }
      }
    }

    while (pending.length) {
      const { name, fromPath } = pending.shift()!;
      if (externalDirectories.has(name)) {
        continue;
      }
      try {
        const resolved = PackageUtil.resolvePackagePath(name, fromPath);
        externalDirectories.set(name, resolved);
        const dependencyPackageJson = PackageUtil.readPackage(resolved);
        for (const subDependency of Object.keys(dependencyPackageJson.dependencies ?? {})) {
          if (!externalDirectories.has(subDependency) && !index.getModule(subDependency)) {
            pending.push({ name: subDependency, fromPath: resolved });
          }
        }
      } catch {
        // Optional or peer dependency not installed
      }
    }

    yield* PackOperation.title(
      config,
      cliTpl`${{ title: 'Staging Unbundled Output' }} modules=${{ param: productionModules.length }} deps=${{ param: externalDirectories.size }}`
    );

    for (const module of productionModules) {
      const targetRoot = path.resolve(config.buildDirectory, 'node_modules', module.name);
      const sourcePackageJson = path.resolve(module.sourcePath, 'package.json');
      const targetPackageJson = path.resolve(targetRoot, 'package.json');
      const targetDist = path.resolve(targetRoot, 'dist');

      if (config.ejectFile) {
        yield ActiveShellCommand.mkdir(targetRoot);
        yield ActiveShellCommand.copy(sourcePackageJson, targetPackageJson);
        yield ActiveShellCommand.copyRecursive(module.outputPath, targetDist, true);
      } else {
        await fs.mkdir(targetRoot, { recursive: true });
        await fs.copyFile(sourcePackageJson, targetPackageJson);
        await PackUtil.copyRecursive(module.outputPath, targetDist, true);
      }
    }

    for (const [dependencyName, sourceDirectory] of externalDirectories) {
      const targetDirectory = path.resolve(config.buildDirectory, 'node_modules', dependencyName);
      if (config.ejectFile) {
        yield ActiveShellCommand.copyRecursive(sourceDirectory, targetDirectory, true);
      } else {
        await PackUtil.copyRecursive(sourceDirectory, targetDirectory, true);
      }
    }
  }

  /**
   * Write out package.json, to help define how output .js file should be interpreted
   */
  static async *writePackageJson(config: CommonPackConfig): AsyncIterable<string[]> {
    const file = 'package.json';
    const pkg = { type: 'module', main: config.mainFile };

    yield* PackOperation.title(config, cliTpl`${{ title: 'Writing' }} ${{ path: file }}`);

    if (config.ejectFile) {
      yield* ActiveShellCommand.createFile(path.resolve(config.buildDirectory, file), [JSONUtil.toUTF8(pkg)]);
    } else {
      await PackUtil.writeRawFile(path.resolve(config.buildDirectory, file), [JSONUtil.toUTF8Pretty(pkg)]);
    }
  }

  /**
   * Define .env.js file to control manifest location
   */
  static async *writeEnv(config: CommonPackConfig): AsyncIterable<string[]> {
    const file = path.resolve(config.buildDirectory, config.envFile);
    const env = {
      ...Env.NODE_ENV.export('production'),
      ...Env.TRV_MANIFEST.export(config.manifestFile),
      ...Env.TRV_MODULE.export(config.module),
      ...Env.TRV_CLI_IPC.export(undefined),
      ...Env.TRV_RESOURCE_OVERRIDES.export({
        '@#resources': '@@#resources',
        ...(config.includeWorkspaceResources
          ? {
              '@@#resources': `@@#${config.workspaceResourceFolder}`
            }
          : {})
      })
    };

    yield* PackOperation.title(config, cliTpl`${{ title: 'Writing' }} ${{ path: file }}`);

    if (config.ejectFile) {
      yield* ActiveShellCommand.createFile(path.resolve(config.buildDirectory, file), PackUtil.buildEnvFile(env));
    } else {
      await PackUtil.writeRawFile(path.resolve(config.buildDirectory, file), PackUtil.buildEnvFile(env));
    }
  }

  /**
   * Create launcher scripts (.sh, .cmd) to run output
   */
  static async *writeEntryScript(config: CommonPackConfig): AsyncIterable<string[]> {
    if (!config.mainScripts && !config.entryPoint.includes('@travetto/cli')) {
      return;
    }

    const title = 'Writing entry scripts';

    const nodeFlags = new Set([
      ...config.nodeFlags,
      `--env-file-if-exists=${config.envFile}`,
      ...(config.disablePrototype ? ['--disable-proto=delete'] : [])
    ]);

    for (const sh of [ShellCommands.posix, ShellCommands.win32]) {
      const { ext, contents } = sh.script(sh.callCommandWithAllArgs('node', ...nodeFlags, config.mainFile, ...config.entryArguments), true);
      const file = `${config.mainName}${ext}`;
      const args = config.entryArguments.join(' ');

      yield* PackOperation.title(config, cliTpl`${{ title }} ${{ path: file }} args=(${{ param: args }})`);

      if (config.ejectFile) {
        yield* ActiveShellCommand.createFile(path.resolve(config.buildDirectory, file), contents, '755');
      } else {
        await PackUtil.writeRawFile(path.resolve(config.buildDirectory, file), contents, '755');
      }
    }
  }

  /**
   * Copy over repo /resources folder into workspace, will get packaged into final output
   */
  static async *copyMonoRepoResources(config: CommonPackConfig): AsyncIterable<string[]> {
    if (!config.includeWorkspaceResources) {
      return;
    }

    yield* PackOperation.title(config, cliTpl`${{ title: 'Copying over workspace resources' }}`);

    const destinationDirectory = path.resolve(config.buildDirectory, config.workspaceResourceFolder);
    const sourceDirectory = Runtime.workspaceRelative('resources');

    if (config.ejectFile) {
      yield ActiveShellCommand.copyRecursive(sourceDirectory, destinationDirectory, true);
    } else {
      await PackUtil.copyRecursive(sourceDirectory, destinationDirectory, true);
    }
  }

  /**
   * Copy over /resources folder into workspace, will get packaged into final output
   */
  static async *copyResources(config: CommonPackConfig): AsyncIterable<string[]> {
    const resources = {
      count: RuntimeIndex.mainModule.files.resources?.length ?? 0,
      sourceDirectory: path.resolve(Runtime.mainSourcePath, 'resources'),
      destinationDirectory: path.resolve(config.buildDirectory, 'resources')
    };

    yield* PackOperation.title(config, cliTpl`${{ title: 'Copying over module resources' }}`);

    if (config.ejectFile) {
      if (resources.count) {
        yield ActiveShellCommand.copyRecursive(resources.sourceDirectory, path.resolve(config.buildDirectory, 'resources'), true);
      }
    } else {
      if (resources.count) {
        await PackUtil.copyRecursive(resources.sourceDirectory, resources.destinationDirectory, true);
      }
    }
  }

  /**
   * Produce the output manifest, only including production dependencies
   */
  static async *writeManifest(config: CommonPackConfig): AsyncIterable<string[]> {
    const out = path.resolve(config.buildDirectory, config.manifestFile);

    yield* PackOperation.title(config, cliTpl`${{ title: 'Writing Manifest' }} ${{ path: config.manifestFile }}`);

    if (config.ejectFile) {
      const cmd = [
        process.argv0,
        RuntimeIndex.resolvePackageCommand('@travetto/compiler', 'trvc', '@travetto/pack'),
        'manifest:production',
        out
      ];
      const env = { ...Env.TRV_MODULE.export(config.module) };
      yield [...Object.entries(env).map(([key, value]) => `${key}=${value}`), ...cmd];
    } else {
      const targetModule = RuntimeIndex.getModule(config.module);
      const manifest = await ManifestUtil.buildManifest(getManifestContext(targetModule?.sourcePath ?? Runtime.mainSourcePath));
      const productionManifest = ManifestUtil.createProductionManifest(manifest);
      await ManifestUtil.writeManifestToFile(out, productionManifest);
    }
  }

  /**
   * Generate ZIP file for workspace
   */
  static async *compress(config: CommonPackConfig): AsyncIterable<string[]> {
    yield* PackOperation.title(config, cliTpl`${{ title: 'Compressing' }} ${{ path: config.output }}`);

    if (config.ejectFile) {
      yield ActiveShellCommand.mkdir(path.dirname(config.output));
      yield ActiveShellCommand.chdir(config.buildDirectory);
      yield ActiveShellCommand.zip(config.output);
      yield ActiveShellCommand.chdir(path.resolve());
    } else {
      await fs.mkdir(path.dirname(config.output), { recursive: true });
      await PackUtil.runCommand(ActiveShellCommand.zip(config.output), { cwd: config.buildDirectory });
    }
  }
}
