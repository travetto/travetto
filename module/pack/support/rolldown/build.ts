import type { RolldownOptions } from 'rolldown';

import { getCoreConfig } from './config.ts';
import { inputSourceMapPlugin } from './rolldown-input-sourcemap.ts';
import { travettoEntryPlugin } from './rolldown-travetto-entry.ts';

export default function buildConfig(): RolldownOptions {
  const config = getCoreConfig();

  return {
    platform: 'node',
    input: [config.entry],
    output: config.output,
    external: id => config.external.some(item => id === item || id.startsWith(`${item}/`)) || config.ignore.has(id),
    plugins: [travettoEntryPlugin(config), inputSourceMapPlugin(!!config.output.sourcemap)]
  };
}
