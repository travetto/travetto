/** @jsxImportSource @travetto/doc/support */
import { type DocJSXElement, d } from '@travetto/doc';
import { toConcrete } from '@travetto/runtime';

import { ModelSupportItems } from '@travetto/model/support/doc.support.ts';

import type { ModelIndexedSupport } from '../src/types/service.ts';

export const Links = {
  Indexed: d.codeLink('Indexed', toConcrete<ModelIndexedSupport>())
};

export const ModelIndexedTypes = (fn: Function): DocJSXElement[] => ModelSupportItems(fn, Links);
