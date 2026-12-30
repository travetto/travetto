/** @jsxImportSource @travetto/doc/support */
import { c, d } from '@travetto/doc';

import { ModelIndexedTypes } from '@travetto/model-indexed/support/doc.support.ts';
import { ModelCustomConfig, ModelTypes } from '@travetto/model/support/doc.support.ts';

import { RedisModelConfig } from './src/config.ts';
import { RedisModelService } from './src/service.ts';

export const text = (
  <>
    <c.StdHeader />
    This module provides an {d.library('Redis')}-based implementation for the {d.module('@travetto/model')}. This source allows the{' '}
    {d.module('@travetto/model')} module to read, write and query against {d.library('Redis')}. <br />
    Supported features:
    <ul>{...ModelTypes(RedisModelService)}
    {...ModelIndexedTypes(RedisModelService)}</ul>
    <ModelCustomConfig config={RedisModelConfig} />
  </>
);
