import { readFileSync } from 'node:fs';

import type { Plugin } from 'rolldown';

import { ManifestExtensionUtil, ManifestModuleUtil, path } from '@travetto/manifest';
import { RuntimeIndex } from '@travetto/runtime';

import type { CoreRolldownConfig } from '../../src/types.ts';

export const GLOBAL_IMPORT = '__trv_imp';

export function travettoEntryPlugin(config: CoreRolldownConfig): Plugin {
  const imports = config.files.flatMap(file => {
    const entry = RuntimeIndex.getEntry(file);
    const specifier = entry ? ManifestExtensionUtil.withExtension(entry.import, 'output') : file;
    const keys =
      specifier.includes('/') && ManifestModuleUtil.getFolderKey(path.basename(specifier)) === '$index'
        ? [path.dirname(specifier), specifier]
        : [specifier];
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
