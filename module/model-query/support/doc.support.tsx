/** @jsxImportSource @travetto/doc/support */
import { DocFileUtil, type DocJSXElement, type DocJSXElementByFn, d } from '@travetto/doc';
import { castKey, RuntimeIndex } from '@travetto/runtime';

const toLink = (title: string, importPath: string, name: string): DocJSXElementByFn<'CodeLink'> =>
  d.codeLink(title, RuntimeIndex.getSourceFile(importPath), new RegExp(`\\binterface\\s+${name}`));

export const Links = {
  QueryAggregate: toLink('Aggregate', '@travetto/model-query/src/types/aggregate.ts', 'ModelQueryAggregateSupport'),
  QueryCrud: toLink('Query Crud', '@travetto/model-query/src/types/crud.ts', 'ModelQueryCrudSupport'),
  QueryFacet: toLink('Facet', '@travetto/model-query/src/types/facet.ts', 'ModelQueryFacetSupport'),
  QuerySuggest: toLink('Suggest', '@travetto/model-query/src/types/suggest.ts', 'ModelQuerySuggestSupport'),
  Query: toLink('Query', '@travetto/model-query/src/types/query.ts', 'ModelQuerySupport')
};

export const ModelQueryTypes = (fn: Function): DocJSXElement[] => {
  const { content } = DocFileUtil.readSource(fn);
  const found: DocJSXElementByFn<'CodeLink'>[] = [];
  const seen = new Set<string>();
  for (const [, key] of content.matchAll(/Model(Query(Aggregate|Suggest|Facet|Crud)?)Support/g)) {
    if (!seen.has(key) && key in Links) {
      seen.add(key);
      const link = Links[castKey(key)];
      found.push(link);
    }
  }
  return found.map(type => <li>{type}</li>);
};
