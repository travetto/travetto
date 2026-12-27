import path from 'node:path';

import type { Event as ParcelEvent } from '@parcel/watcher';

import { type ChangeEventType, type IndexedModule } from '@travetto/manifest';

/**
 * Coalesce a file change action into a pending change map
 */
export function coalesceChange(coalesced: Map<string, ChangeEventType>, file: string, action: ChangeEventType): void {
  const previous = coalesced.get(file);
  if (action === 'delete') {
    if (previous === 'create') {
      coalesced.delete(file);
    } else {
      coalesced.set(file, 'delete');
    }
  } else if (action === 'create') {
    coalesced.set(file, previous === 'delete' ? 'update' : 'create');
  } else if (previous !== 'create') {
    coalesced.set(file, 'update');
  }
}

/**
 * Coalesce raw @parcel/watcher events by file path
 */
export function coalesceParcelEvents(events: ParcelEvent[]): Map<string, ChangeEventType> {
  const coalesced = new Map<string, ChangeEventType>();
  for (const event of events) {
    coalesceChange(coalesced, path.normalize(event.path), event.type);
  }
  return coalesced;
}

/**
 * Find the deepest workspace module owning a given file path
 */
export function findOwningModule(modules: IndexedModule[], filePath: string): IndexedModule | undefined {
  let matched: IndexedModule | undefined;
  for (const module of modules) {
    const prefix = `${module.sourcePath}${path.sep}`;
    if (filePath.startsWith(prefix) && (!matched || module.sourcePath.length > matched.sourcePath.length)) {
      matched = module;
    }
  }
  return matched;
}
