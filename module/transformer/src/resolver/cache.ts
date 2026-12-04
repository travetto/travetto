import type * as tss from 'typescript/sync';

import type { AnyType } from './types.ts';

/**
 * Cache for handling recursive checks
 */
export class VisitCache {
  storage = new Map<number, AnyType>();

  /**
   * Get cache entry with default
   * @param tsType
   * @param type
   */
  getOrSet(tsType: tss.Type, type?: AnyType): AnyType | undefined {
    switch (type?.key) {
      case 'shape':
      case 'managed': {
        if (this.storage.has(tsType.id)) {
          const target = this.storage.get(tsType.id)!;
          if (target.key !== 'pointer') {
            return { key: 'pointer', target };
          } else {
            return target;
          }
        } else {
          this.storage.set(tsType.id, type);
        }
      }
    }

    return type;
  }
}
