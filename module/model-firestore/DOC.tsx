/** @jsxImportSource @travetto/doc/support */
import { c, d } from '@travetto/doc';

import { ModelIndexedTypes } from '@travetto/model-indexed/support/doc.support.ts';
import { ModelCustomConfig, ModelTypes } from '@travetto/model/support/doc.support.ts';

import { FirestoreModelConfig } from './src/config.ts';
import { FirestoreModelService } from './src/service.ts';

export const text = (
  <>
    <c.StdHeader />
    This module provides an {d.library('Firestore')}-based implementation of the {d.module('@travetto/model')}. This source allows the{' '}
    {d.module('@travetto/model')} module to read, write and query against {d.library('Firestore')}. <br />
    Supported features:
    <ul>{...ModelTypes(FirestoreModelService)}
    {...ModelIndexedTypes(FirestoreModelService)}</ul>
    <ModelCustomConfig config={FirestoreModelConfig} />
  </>
);
