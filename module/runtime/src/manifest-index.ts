import { ManifestIndex } from '@travetto/manifest';

const RUNTIME_INDEX_SYMBOL = Symbol.for('@travetto/runtime:index');

/** Runtime manifest index singleton */
class $RuntimeIndex extends ManifestIndex {
  constructor(url = import.meta.url) {
    super();
    const globalRegistry = globalThis as Record<symbol, string | undefined>;
    const existing = globalRegistry[RUNTIME_INDEX_SYMBOL];
    if (existing && existing !== url) {
      throw new Error(`Duplicate @travetto/runtime detected: ${url} (already loaded from ${existing})`);
    }
    globalRegistry[RUNTIME_INDEX_SYMBOL] ??= url;
  }
}

/** Runtime manifest index */
export const RuntimeIndex = new $RuntimeIndex();
