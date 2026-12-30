/** @jsxImportSource @travetto/doc/support */

import { Config } from '@travetto/config';
import { c, DocFileUtil, type DocJSXElement, type DocJSXElementByFn, d } from '@travetto/doc';
import { castKey, toConcrete } from '@travetto/runtime';

import type { ModelBasicSupport } from '../src/types/basic.ts';
import type { ModelBlobSupport } from '../src/types/blob.ts';
import type { ModelBulkSupport } from '../src/types/bulk.ts';
import type { ModelCrudSupport } from '../src/types/crud.ts';
import type { ModelExpirySupport } from '../src/types/expiry.ts';

export const Links = {
  Basic: d.codeLink('Basic', toConcrete<ModelBasicSupport>()),
  Crud: d.codeLink('CRUD', toConcrete<ModelCrudSupport>()),
  Expiry: d.codeLink('Expiry', toConcrete<ModelExpirySupport>()),
  Bulk: d.codeLink('Bulk', toConcrete<ModelBulkSupport>()),
  Blob: d.codeLink('Blob', toConcrete<ModelBlobSupport>())
};

export const ModelTypes = (fn: Function): DocJSXElement[] => {
  const { content } = DocFileUtil.readSource(fn);
  const found: DocJSXElementByFn<'CodeLink'>[] = [];
  const seen = new Set<string>();
  for (const [, key] of content.matchAll(/Model([A-Za-z]+)Support/g)) {
    if (!seen.has(key) && key in Links) {
      seen.add(key);
      const link = Links[castKey(key)];
      found.push(link);
    }
  }
  return found.map(type => <li>{type}</li>);
};

export const ModelCustomConfig = ({ config }: { config: Function }): DocJSXElement => (
  <>
    Out of the box, by installing the module, everything should be wired up by default.If you need to customize any aspect of the source or
    config, you can override and register it with the {d.module('@travetto/di')} module.
    <c.Code title="Wiring up a custom Model Source" src="doc/custom-service.ts" />
    where the {config} is defined by:
    <c.Code title={`Structure of ${config.name}`} src={config} startRe={/@Config/} />
    Additionally, you can see that the class is registered with the {Config} annotation, and so these values can be overridden using the
    standard {d.module('@travetto/config')}resolution paths.
  </>
);
