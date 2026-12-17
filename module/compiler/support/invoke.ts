// @trv-no-transform
import { pathToFileURL } from 'node:url';

import chalk from 'chalk';

import { getManifestContext, ManifestIndex, ManifestUtil } from '@travetto/manifest';

import { CommonUtil } from '../src/common.ts';
import { Compiler } from '../src/compiler.ts';
import { Log } from '../src/log.ts';
import { CompilerUtil } from '../src/util.ts';

const STYLE = {
  error: chalk.redBright,
  title: chalk.magenta,
  main: chalk.greenBright,
  command: chalk.blueBright,
  arg: chalk.white,
  description: chalk.yellow
};

const COMMANDS = {
  build: { args: ['[--clean]'], description: 'Ensure the project is built and up to date' },
  watch: { description: 'Run the compiler in watch mode' },
  clean: { description: 'Clean out the output and compiler caches' },
  exec: { args: ['<file>', '[...args]'], description: 'Allow for compiling and executing an entrypoint file' },
  manifest: { args: ['[output]'], description: 'Generate the project manifest' },
  'manifest:production': { args: ['[output]'], description: 'Generate the production project manifest' }
} as const;

function showHelp(errorMessage?: string): void {
  const prepared = Object.entries(COMMANDS)
    .map(([name, config]) => ({ args: [], ...config, name }))
    .map(config => ({ ...config, commandLength: [config.name, ...config.args].join(' ').length }));

  const commandWidth = Math.max(...prepared.map(config => config.commandLength));

  console.log(
    [
      ...(errorMessage ? ['', STYLE.error(errorMessage)] : []),
      '',
      `${STYLE.main('trvc')} ${STYLE.command('[command]')}`,
      '',
      STYLE.title('Available Commands'),
      ...prepared.map(({ name, args, description, commandLength }) =>
        [
          '*',
          STYLE.command(name),
          ...args.map(arg => STYLE.arg(arg)),
          ' '.repeat(commandWidth - commandLength),
          '-',
          STYLE.description(description)
        ].join(' ')
      ),
      ''
    ].join('\n')
  );
}

const validateInputs = (value: string[]): value is [keyof typeof COMMANDS, ...string[]] => !!value.length && value[0] in COMMANDS;

/**
 * Invoke the compiler
 */
export async function invoke(...input: string[]): Promise<unknown> {
  CommonUtil.enableSourceMaps();
  if (!validateInputs(input)) {
    return showHelp(input[0] ? `Unknown trvc command: ${input[0]}` : undefined);
  }

  const [command, ...args] = input;
  const ctx = getManifestContext();
  Log.workspace = ctx.workspace.path;

  switch (command) {
    case 'watch':
      return Compiler.main({ watch: true });
    case 'build':
      return Compiler.main({ watch: false, clean: args.includes('--clean') });
    case 'manifest:production':
    case 'manifest': {
      let manifest = await ManifestUtil.buildManifest(ctx);
      if (command === 'manifest:production') {
        manifest = ManifestUtil.createProductionManifest(manifest);
      }
      if (args[0]) {
        await ManifestUtil.writeManifestToFile(args[0], manifest);
        console.log(`Wrote manifest to ${args[0]}`);
      } else {
        await CommonUtil.writeStdout(2, manifest);
      }
      break;
    }
    case 'clean': {
      await CompilerUtil.clearCaches(ctx, true);
      console.log(`Clean triggered ${ctx.workspace.path}`);
      break;
    }
    case 'exec': {
      Log.disabled = true;
      if (!(await Compiler.main({ watch: false }))) {
        return;
      }
      const manifestLocation = ManifestUtil.getManifestLocation(ctx, ctx.main.name);
      process.env.TRV_MANIFEST = manifestLocation;
      const importTarget =
        new ManifestIndex(manifestLocation).getFromImport(args[0])?.outputFile ??
        CommonUtil.resolveWorkspace(ctx, args[0]).replace(/\.ts$/, '.js');
      process.argv = [process.argv0, importTarget, ...args.slice(1)];
      return import(pathToFileURL(importTarget).href);
    }
  }
}
