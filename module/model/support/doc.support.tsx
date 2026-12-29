/** @jsxImportSource @travetto/doc/support */

import { Config } from '@travetto/config';
import { c, DocFileUtil, type DocJSXElement, type DocJSXElementByFn, d } from '@travetto/doc';
import { castKey, RuntimeIndex } from '@travetto/runtime';

const toLink = (title: string, importPath: string, name: string): DocJSXElementByFn<'CodeLink'> =>
  d.codeLink(title, RuntimeIndex.getSourceFile(importPath), new RegExp(`\\binterface\\s+${name}`));

export const Links = {
  Basic: toLink('Basic', '@travetto/model/src/types/basic.ts', 'ModelBasicSupport'),
  Crud: toLink('CRUD', '@travetto/model/src/types/crud.ts', 'ModelCrudSupport'),
  Expiry: toLink('Expiry', '@travetto/model/src/types/expiry.ts', 'ModelExpirySupport'),
  Bulk: toLink('Bulk', '@travetto/model/src/types/bulk.ts', 'ModelBulkSupport'),
  Blob: toLink('Blob', '@travetto/model/src/types/blob.ts', 'ModelBlobSupport')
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
    config, you can override and register it with the {d.module('Di')} module.
    <c.Code title="Wiring up a custom Model Source" src="doc/custom-service.ts" />
    where the {config} is defined by:
    <c.Code title={`Structure of ${config.name}`} src={config} startRe={/@Config/} />
    Additionally, you can see that the class is registered with the {Config} annotation, and so these values can be overridden using the
    standard {d.module('Config')}resolution paths.
  </>
);
