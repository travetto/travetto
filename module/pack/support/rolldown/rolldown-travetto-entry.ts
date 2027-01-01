import { readFileSync } from 'node:fs';

import type { Plugin } from 'rolldown';

import { ManifestExtensionUtil, ManifestModuleUtil } from '@travetto/manifest';
import { RuntimeIndex } from '@travetto/runtime';

import type { CoreRolldownConfig } from '../../src/types.ts';

export const GLOBAL_IMPORT = '__trv_imp';

export function travettoEntryPlugin(config: CoreRolldownConfig): Plugin {
  const imports = config.files.flatMap(file => {
    const entry = RuntimeIndex.getEntry(file);
    const specifier = entry ? ManifestExtensionUtil.withExtension(entry.import, 'output') : file;
    const keys = entry && ManifestModuleUtil.getFolderKeyOptional(entry.moduleFile) === '$index' ? [entry.module, specifier] : [specifier];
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
