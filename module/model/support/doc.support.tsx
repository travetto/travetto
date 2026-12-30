/** @jsxImportSource @travetto/doc/support */

import fs from 'node:fs';
import path from 'node:path';

import { Config } from '@travetto/config';
import { c, DocFileUtil, type DocJSXElement, type DocJSXElementByFn, d, type module as docModule } from '@travetto/doc';
import { castKey, Runtime, toConcrete } from '@travetto/runtime';

import type { ModelBasicSupport } from '../src/types/basic.ts';
import type { ModelBlobSupport } from '../src/types/blob.ts';
import type { ModelBulkSupport } from '../src/types/bulk.ts';
import type { ModelCrudSupport } from '../src/types/crud.ts';
import type { ModelExpirySupport } from '../src/types/expiry.ts';

type DocModuleName = keyof typeof docModule;

export type ModelSupportEntry = {
  module: DocModuleName;
  interfaces: Set<string>;
};

let cachedModelSupport: ModelSupportEntry[] | undefined;

const parseImplementedContracts = (content: string): Set<string> => {
  const interfaces = new Set<string>();
  for (const [clause] of content.matchAll(/\bimplements\b[^{]+/g)) {
    for (const [, name] of clause.matchAll(/\b(Model[A-Za-z]*Support)\b/g)) {
      interfaces.add(name);
    }
  }
  if (interfaces.has('ModelCrudSupport')) {
    interfaces.add('ModelBasicSupport');
  }
  return interfaces;
};

/**
 * Scan workspace model modules for implemented `Model*Support` interfaces.
 */
export const getModelSupport = (): ModelSupportEntry[] => {
  if (cachedModelSupport) {
    return cachedModelSupport;
  }
  const moduleRoot = Runtime.workspaceRelative('module');
  const results: ModelSupportEntry[] = [];

  for (const entry of fs.readdirSync(moduleRoot).toSorted()) {
    if (!entry.startsWith('model-')) {
      continue;
    }
    const sourceFolder = path.join(moduleRoot, entry, 'src');
    if (!fs.existsSync(sourceFolder)) {
      continue;
    }
    const interfaces = new Set<string>();
    for (const file of fs.readdirSync(sourceFolder)) {
      if (!file.endsWith('.ts')) {
        continue;
      }
      const content = fs.readFileSync(path.join(sourceFolder, file), 'utf8');
      for (const name of parseImplementedContracts(content)) {
        interfaces.add(name);
      }
    }
    if (interfaces.size > 0) {
      results.push({
        module: castKey(`@travetto/${entry}`),
        interfaces
      });
    }
  }

  cachedModelSupport = results;
  return results;
};

let cachedContractLinks: Map<string, DocJSXElementByFn<'CodeLink'>> | undefined;

const formatContractLabel = (contract: string): string => contract.replace(/^Model|Support$/g, '');

const getContractLinks = (): Map<string, DocJSXElementByFn<'CodeLink'>> => {
  if (cachedContractLinks) {
    return cachedContractLinks;
  }
  const moduleRoot = Runtime.workspaceRelative('module');
  const links = new Map<string, DocJSXElementByFn<'CodeLink'>>();

  for (const entry of fs.readdirSync(moduleRoot).toSorted()) {
    if (entry !== 'model' && !entry.startsWith('model-')) {
      continue;
    }
    const typesFolder = path.join(moduleRoot, entry, 'src', 'types');
    if (!fs.existsSync(typesFolder)) {
      continue;
    }
    for (const file of fs.readdirSync(typesFolder).toSorted()) {
      if (!file.endsWith('.ts')) {
        continue;
      }
      const filePath = path.join(typesFolder, file);
      const content = fs.readFileSync(filePath, 'utf8');
      for (const [, name] of content.matchAll(/export\s+interface\s+(Model[A-Za-z]*Support)\b/g)) {
        if (name !== 'ModelStorageSupport') {
          links.set(name, d.codeLink(formatContractLabel(name), filePath, new RegExp(`export\\s+interface\\s+${name}\\b`)));
        }
      }
    }
  }

  cachedContractLinks = links;
  return links;
};

export const ModelTypes = (fn: Function): DocJSXElement => {
  const interfaces = parseImplementedContracts(DocFileUtil.readSource(fn).content);
  const links = getContractLinks();
  return <ul>{...[...links.entries()].filter(([name]) => interfaces.has(name)).map(([, link]) => <li>{link}</li>)}</ul>;
};

export const ModelSupportList = (contract: string): DocJSXElement => (
  <ul>
    {...getModelSupport()
      .filter(entry => entry.interfaces.has(contract))
      .map(entry => <li>{d.module(entry.module, true)}</li>)}
  </ul>
);

export const ModelSupportTable = ({ columns, filterContract }: { columns: string[]; filterContract?: string }): DocJSXElement => {
  const rows = getModelSupport()
    .filter(entry => !filterContract || entry.interfaces.has(filterContract))
    .map(entry => (
      <tr>
        <td>{d.module(entry.module)}</td>
        {...columns.map(contract => <td>{entry.interfaces.has(contract) ? 'X' : ''}</td>)}
      </tr>
    ));

  return (
    <table>
      <thead>
        <tr>
          <td>Service</td>
          {...columns.map(contract => <td>{formatContractLabel(contract)}</td>)}
        </tr>
      </thead>
      <tbody>{...rows}</tbody>
    </table>
  );
};

export const Links = {
  Basic: d.codeLink('Basic', toConcrete<ModelBasicSupport>()),
  Crud: d.codeLink('CRUD', toConcrete<ModelCrudSupport>()),
  Expiry: d.codeLink('Expiry', toConcrete<ModelExpirySupport>()),
  Bulk: d.codeLink('Bulk', toConcrete<ModelBulkSupport>()),
  Blob: d.codeLink('Blob', toConcrete<ModelBlobSupport>())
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
