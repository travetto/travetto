// @trv-no-transform
import { getManifestContext } from '@travetto/manifest';

import { CommonUtil } from '../src/common.ts';
import { Compiler } from '../src/compiler.ts';
import { Log } from '../src/log.ts';
import { CompilerProgram } from '../src/program.ts';
import { CompilerUtil } from '../src/util.ts';
import { formatHelp, formatVersion, parseArgs } from './flags.ts';

/**
 * Invoke the compiler using tsc-compatible flags
 */
export async function invoke(...input: string[]): Promise<unknown> {
  CommonUtil.enableSourceMaps();
  const options = parseArgs(input);

  if (options.help) {
    console.log(formatHelp());
    return;
  }
  if (options.version) {
    console.log(formatVersion());
    return;
  }

  const context = getManifestContext();
  Log.workspace = context.workspace.path;

  for (const warning of options.warnings) {
    Log.warn(warning);
  }

  switch (options.mode) {
    case 'clean': {
      let outputFolder = context.build.outputFolder;
      try {
        outputFolder = CompilerProgram.readWorkspaceConfig(context.workspace.path, outputFolder).outputFolder;
      } catch {
        // Fallback to manifest build outputFolder when tsconfig.json is missing during clean
      }
      await CompilerUtil.clearCaches({ ...context, build: { ...context.build, outputFolder } }, true);
      console.log(`Clean triggered ${context.workspace.path}`);
      return;
    }
    case 'build': {
      return Compiler.main({ watch: false, noEmit: options.noEmit });
    }
    case 'watch': {
      return Compiler.main({ watch: true, noEmit: options.noEmit });
    }
  }
}
