import { readFileSync } from 'node:fs';

import type { Plugin } from 'rolldown';

import { ManifestModuleUtil } from '@travetto/manifest';
import { RuntimeIndex } from '@travetto/runtime';

import type { CoreRolldownConfig } from '../../src/types.ts';

export const GLOBAL_IMPORT = '__trv_imp';

export function travettoEntryPlugin(config: CoreRolldownConfig): Plugin {
  const imports = config.files.flatMap(file => {
    const entry = RuntimeIndex.getEntry(file);
    const specifier = entry ? ManifestModuleUtil.withOutputExtension(entry.import) : file;
    const keys = specifier.endsWith('/index.js') ? [specifier.replace('/index.js', ''), specifier] : [specifier];
    const folder = entry ? ManifestModuleUtil.getFolderKey(entry.moduleFile) : undefined;
    const sideEffectOnly = folder === '$index' || folder === 'src';
    return keys.map(key => ({ key, file, sideEffectOnly }));
  });

  const importer = `
function trvImp(path) {
  switch (path) {
${imports
  .map(({ key, file, sideEffectOnly }) => `    case '${key}': return import('${file}')${sideEffectOnly ? '.then(() => {})' : ''}`)
  .join('\n')}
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
