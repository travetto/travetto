/** @jsxImportSource @travetto/doc/support */
import { c, d } from '@travetto/doc';
import { RuntimeResources } from '@travetto/runtime';

import { ModelIndexedTypes } from '@travetto/model-indexed/support/doc.support.ts';
import { ModelQueryTypes } from '@travetto/model-query/support/doc.support.ts';
import { ModelCustomConfig, ModelTypes } from '@travetto/model/support/doc.support.ts';

import { MongoModelConfig } from './src/config.ts';
import { MongoModelService } from './src/service.ts';

export const text = (
  <>
    <c.StdHeader />
    This module provides an {d.library('MongoDB')}-based implementation for the {d.module('@travetto/model')}. This source allows the{' '}
    {d.module('@travetto/model')} module to read, write and query against {d.library('MongoDB')}.. Given the dynamic nature of{' '}
    {d.library('MongoDB')}, during development when models are modified, nothing needs to be done to adapt to the latest schema. <br />
    Supported features:
    <ul>{...ModelTypes(MongoModelService)}
    {...ModelIndexedTypes(MongoModelService)}
    {...ModelQueryTypes(MongoModelService)}</ul>
    <ModelCustomConfig config={MongoModelConfig} />
    The SSL file options in {d.input('clientOptions')} will automatically be resolved to files when given a path. This path can be a
    resource path (will attempt to lookup using {RuntimeResources}) or just a standard file path.
  </>
);
