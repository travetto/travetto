import { type IndexConfig, ModelRegistryIndex, type ModelType } from '@travetto/model';
import { type Class, type ClassInstance, type UnknownRecord, castTo, hasProperty, isRecord, toClassId } from '@travetto/runtime';

import type {
  AllIndexes,
  KeyedIndex,
  KeyedIndexSelection,
  SortedIndex,
  SortedIndexSelection,
  TemplatePart,
  TemplateValue
} from './types/indexes.ts';

function buildTemplateParts<T extends TemplateValue = TemplateValue>(
  part: 'key' | 'sort',
  template: UnknownRecord,
  prefix: string[] = []
): TemplatePart<T>[] {
  const out: TemplatePart<T>[] = [];
  for (const [key, value] of Object.entries(template)) {
    const path = prefix.length ? [...prefix, key] : [key];
    if (isRecord(value)) {
      out.push(...buildTemplateParts<T>(part, castTo(value), path));
    } else {
      out.push({ path, value: castTo<T>(value), part });
    }
  }
  return out;
}

/**
 * Defines a keyed index for a model
 */
export function keyedIndex<T extends ModelType, K extends KeyedIndexSelection<T>>(
  cls: Class<T>,
  config: { name: string; key: K }
): KeyedIndex<T, K, {}> {
  const { name, key } = config;
  const keyTemplate = buildTemplateParts<true>('key', key);
  const idx: KeyedIndex<T, K, {}> = {
    type: 'indexed:keyed',
    class: cls,
    name,
    indexed: true,
    unique: false,
    key,
    keyTemplate,
    sort: {},
    sortTemplate: []
  };
  ModelRegistryIndex.getForRegister(cls).register({ indices: { [idx.name]: idx } });
  return idx;
}

/**
 * Defines a unique index for a model
 */
export function uniqueIndex<T extends ModelType, K extends KeyedIndexSelection<T>>(
  cls: Class<T>,
  config: { name: string; key: K }
): KeyedIndex<T, K, {}> {
  const { name, key } = config;
  const keyTemplate = buildTemplateParts<true>('key', key);
  const idx: KeyedIndex<T, K, {}> = {
    type: 'indexed:keyed',
    class: cls,
    name,
    indexed: true,
    unique: true,
    key,
    keyTemplate,
    sort: {},
    sortTemplate: []
  };
  ModelRegistryIndex.getForRegister(cls).register({ indices: { [idx.name]: idx } });
  return idx;
}

/**
 * Defines a sorted index for a model
 */
export function sortedIndex<T extends ModelType, K extends KeyedIndexSelection<T>, S extends SortedIndexSelection<T>>(
  cls: Class<T>,
  config: { name: string; key: K; sort: S }
): SortedIndex<T, K, S> {
  const { name, key, sort } = config;
  const keyTemplate = buildTemplateParts<true>('key', key);
  const sortTemplate = buildTemplateParts<1 | -1>('sort', sort);
  const idx: SortedIndex<T, K, S> = {
    type: 'indexed:sorted',
    class: cls,
    name,
    indexed: true,
    key,
    sort,
    keyTemplate,
    sortTemplate
  };
  ModelRegistryIndex.getForRegister(cls).register({ indices: { [idx.name]: idx } });
  return idx;
}

export const isModelIndexedIndex = hasProperty<AllIndexes<ModelType>>('indexed', true);

export const warnIfIndexedUniqueIndex = (service: ClassInstance, cls: Class<ModelType>, indexes: IndexConfig[]): boolean => {
  let warned = false;
  for (const idx of indexes) {
    if (isModelIndexedIndex(idx) && 'unique' in idx && idx.unique) {
      console.debug('Unique indices are not supported', {
        cls: toClassId(cls),
        idx: idx.name,
        service: toClassId(service.constructor)
      });
      warned = true;
    }
  }
  return warned;
};

export const warnIfNonIndexedIndex = (service: ClassInstance, cls: Class<ModelType>, indexes: IndexConfig[]): boolean => {
  let warned = false;
  for (const idx of indexes) {
    if (!isModelIndexedIndex(idx)) {
      console.debug('Non-indexed indices are not supported', {
        cls: toClassId(cls),
        idx: idx.name,
        service: toClassId(service.constructor)
      });
      warned = true;
    }
  }
  return warned;
};
