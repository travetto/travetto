/** @jsxImportSource @travetto/doc/support */
import { DocFileUtil, type DocJSXElement, type DocJSXElementByFn, d } from '@travetto/doc';
import { castKey, RuntimeIndex } from '@travetto/runtime';

const toLink = (title: string, importPath: string, name: string): DocJSXElementByFn<'CodeLink'> =>
  d.codeLink(title, RuntimeIndex.getSourceFile(importPath), new RegExp(`\\binterface\\s+${name}`));

export const Links = {
  Indexed: toLink('Indexed', '@travetto/model-indexed/src/types/service.ts', 'ModelIndexedSupport')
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
