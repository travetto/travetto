import { getManifestContext } from '@travetto/manifest';

import { Compiler } from '../src/compiler.ts';
import { formatHelp, formatVersion, parseArgs } from './flags.ts';

/**
 * Invoke the compiler using tsc-compatible flags
 */
export async function invoke(...input: string[]): Promise<unknown> {
  const options = parseArgs(input);

  if (options.help) {
    console.log!(formatHelp());
    return;
  }
  if (options.version) {
    console.log!(formatVersion());
    return;
  }

  const context = getManifestContext();

  for (const warning of options.warnings) {
    console.warn!(warning);
  }

  switch (options.mode) {
    case 'clean': {
      await Compiler.clean(context);
      console.log!(`Clean triggered ${context.workspace.path}`);
      return;
    }
    case 'build': {
      return Compiler.main({ watch: false, noEmit: options.noEmit, force: !!options.force });
    }
    case 'watch': {
      return Compiler.main({ watch: true, noEmit: options.noEmit, force: !!options.force });
    }
  }
}
