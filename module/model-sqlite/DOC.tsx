/** @jsxImportSource @travetto/doc/support */
import { c, d } from '@travetto/doc';
import { BaseSQLModelService } from '@travetto/model-sql';

import { ModelIndexedTypes } from '@travetto/model-indexed/support/doc.support.ts';
import { ModelQueryTypes } from '@travetto/model-query/support/doc.support.ts';
import { ModelCustomConfig, ModelTypes } from '@travetto/model/support/doc.support.ts';

import { SqliteModelConfig } from './src/config.ts';
import { SqliteModelService } from './src/service.ts';

export const text = (
  <>
    <c.StdHeader />
    This module provides a {d.library('SQLite')}-based implementation for the {d.module('@travetto/model')} module. This source allows the{' '}
    {d.module('@travetto/model')} module to read, write and query against {d.library('SQL')} databases. In development mode, the{' '}
    {SqliteModelService} will also modify the database schema in real time to minimize impact to development. <br />
    The schema generated will not generally map to existing tables as it is attempting to produce a document store like experience on top of
    a {d.library('SQL')} database. Every table generated maps to a model, with simple fields mapped as individual columns and complex
    fields/arrays mapped as serialized {d.input('TEXT')} columns. <br />
    Supported features:
    <ul>{...ModelTypes(BaseSQLModelService)}
    {...ModelIndexedTypes(BaseSQLModelService)}
    {...ModelQueryTypes(BaseSQLModelService)}</ul>
    <ModelCustomConfig config={SqliteModelConfig} />
  </>
);
