/** @jsxImportSource @travetto/doc/support */
import { type DocJSXElement, d } from '@travetto/doc';
import { toConcrete } from '@travetto/runtime';

import { ModelSupportItems } from '@travetto/model/support/doc.support.ts';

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

export const ModelQueryTypes = (fn: Function): DocJSXElement[] => ModelSupportItems(fn, Links);
