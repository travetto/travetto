import { readFileSync } from 'node:fs';

import type { Plugin } from 'rolldown';

import { ManifestModuleUtil } from '@travetto/manifest';
import { RuntimeIndex } from '@travetto/runtime';

import type { CoreRollupConfig } from '../../src/types.ts';

export const GLOBAL_IMPORT = '__trv_imp';

export function travettoEntryPlugin(config: CoreRollupConfig): Plugin {
  const imports = config.files.flatMap(file => {
    const entry = RuntimeIndex.getEntry(file);
    const specifier = entry ? ManifestModuleUtil.withOutputExtension(entry.import) : file;
    const aliases = RuntimeIndex.getExportAliases(file);
    const keys = aliases.length > 0 ? [...new Set([...aliases, specifier])] : [specifier];
    return keys.map(key => ({ key, file }));
  });

  const importer = `
function trvImp(path) {
  switch (path) {
${imports.map(({ key, file }) => `    case '${key}': return import('${file}')`).join('\n')}
    default: return import(path); // Fall back for built-ins
  }
}
globalThis.${GLOBAL_IMPORT} = trvImp;
`;

  const out: Plugin = {
    name: 'travetto-entry',
    load(id) {
      if (id.endsWith(config.entry)) {
        return `${importer}${readFileSync(id, 'utf8')}`;
      }
    }
  };

  return out;
}
