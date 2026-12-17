// @trv-no-transform
import { pathToFileURL } from 'node:url';

import chalk from 'chalk';

import { getManifestContext, ManifestIndex, ManifestUtil } from '@travetto/manifest';

import { CommonUtil } from '../src/common.ts';
import { EventUtil } from '../src/event.ts';
import { Log } from '../src/log.ts';
import { CompilerClient } from '../src/server/client.ts';
import { CompilerManager } from '../src/server/manager.ts';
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
  server: { description: 'Run the compiler in watch mode directly' },
  start: { description: 'Ensure the compiler is running in watch mode' },
  stop: { description: 'Stop the compiler if running' },
  restart: { description: 'Restart the compiler in watch mode' },
  build: { description: 'Ensure the project is built and upto date' },
  clean: { description: 'Clean out the output and compiler caches' },
  info: { description: 'Retrieve the compiler information, if running' },
  event: { args: ['<log|progress|state>'], description: 'Watch events in realtime as newline delimited JSON' },
  exec: { args: ['<file>', '[...args]'], description: 'Allow for compiling and executing an entrypoint file' },
  manifest: { args: ['[output]'], description: 'Generate the project manifest' },
  'manifest:production': { args: ['[output]'], description: 'Generate the production project manifest' }
} as const;

function showHelp(errorMessage?: string): void {
  const PREPARED = Object.entries(COMMANDS)
    .map(([name, config]) => ({ args: [], ...config, name }))
    .map(config => ({ ...config, commandLength: [config.name, ...config.args].join(' ').length }));

  const commandWidth = Math.max(...PREPARED.map(config => config.commandLength));

  console.log(
    [
      ...(errorMessage ? ['', STYLE.error(errorMessage)] : []),
      '',
      `${STYLE.main('trvc')} ${STYLE.command('[command]')}`,
      '',
      STYLE.title('Available Commands'),
      ...PREPARED.map(({ name, args, description, commandLength }) =>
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
  const client = new CompilerClient(ctx, Log.scoped('client'));

  Log.workspace = ctx.workspace.path;

  switch (command) {
    case 'server':
      return CompilerManager.compile(ctx, client, { watch: true });
    case 'start':
      return CompilerManager.startDaemon(ctx, client);
    case 'build':
      return CompilerManager.compile(ctx, client, { watch: false });
    case 'restart': {
      await client.stop();
      return invoke('start');
    }
    case 'info': {
      const info = await client.info();
      return CommonUtil.writeStdout(2, info);
    }
    case 'event': {
      if (!EventUtil.isCompilerEventType(args[0])) {
        throw new Error(`Unknown event type: ${args[0]}`);
      }
      for await (const event of client.fetchEvents(args[0])) {
        await CommonUtil.writeStdout(0, event);
      }
      break;
    }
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
      if (!(await client.clean()) && !(await client.info())) {
        await CompilerUtil.clearCaches(ctx, true); // No server running; clear caches directly on disk
      }
      console.log(`Clean triggered ${ctx.workspace.path}`);
      break;
    }
    case 'stop': {
      if (await client.stop()) {
        console.log(`Stopped server ${ctx.workspace.path}: ${client.url}`);
      } else {
        console.log(`Server not running ${ctx.workspace.path}: ${client.url}`);
      }
      break;
    }
    case 'exec': {
      await CompilerManager.compileIfNecessary(ctx, client);
      Log.disabled = true;
      const manifestLocation = ManifestUtil.getManifestLocation(ctx, ctx.main.name);
      process.env.TRV_MANIFEST = manifestLocation; // Setup for running
      const importTarget =
        new ManifestIndex(manifestLocation).getFromImport(args[0])?.outputFile ??
        CommonUtil.resolveWorkspace(ctx, args[0]).replace(/\.ts$/, '.js');
      process.argv = [process.argv0, importTarget, ...args.slice(1)];
      // Return function to run import on a module
      return import(pathToFileURL(importTarget).href);
    }
  }
}
