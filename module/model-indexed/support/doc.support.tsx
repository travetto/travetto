/** @jsxImportSource @travetto/doc/support */
import { DocFileUtil, type DocJSXElement, type DocJSXElementByFn, d } from '@travetto/doc';
import { castKey, toConcrete } from '@travetto/runtime';

import type { ModelIndexedSupport } from '../src/types/service.ts';

export const Links = {
  Indexed: d.codeLink('Indexed', toConcrete<ModelIndexedSupport>())
};

export const ModelIndexedTypes = (fn: Function): DocJSXElement[] => {
  const { content } = DocFileUtil.readSource(fn);
  const found: DocJSXElementByFn<'CodeLink'>[] = [];
  const seen = new Set<string>();
  for (const [, key] of content.matchAll(/Model(Indexed)Support/g)) {
    if (!seen.has(key) && key in Links) {
      seen.add(key);
      const link = Links[castKey(key)];
      found.push(link);
    }
  }
  return found.map(type => <li>{type}</li>);
};
