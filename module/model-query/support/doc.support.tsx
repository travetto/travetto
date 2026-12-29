/** @jsxImportSource @travetto/doc/support */
import { DocFileUtil, type DocJSXElement, type DocJSXElementByFn, d } from '@travetto/doc';
import { castKey, toConcrete } from '@travetto/runtime';

import type { ModelQueryAggregateSupport } from '../src/types/aggregate.ts';
import type { ModelQueryCrudSupport } from '../src/types/crud.ts';
import type { ModelQueryFacetSupport } from '../src/types/facet.ts';
import type { ModelQuerySupport } from '../src/types/query.ts';
import type { ModelQuerySuggestSupport } from '../src/types/suggest.ts';

export const Links = {
  QueryAggregate: d.codeLink('Aggregate', toConcrete<ModelQueryAggregateSupport>()),
  QueryCrud: d.codeLink('Query Crud', toConcrete<ModelQueryCrudSupport>()),
  QueryFacet: d.codeLink('Facet', toConcrete<ModelQueryFacetSupport>()),
  QuerySuggest: d.codeLink('Suggest', toConcrete<ModelQuerySuggestSupport>()),
  Query: d.codeLink('Query', toConcrete<ModelQuerySupport>())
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
