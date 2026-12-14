/** @jsxImportSource @travetto/doc/support */
import { c, d } from '@travetto/doc';
import { FileModelService } from '@travetto/model-file';

import { ModelIndexedTypes } from '@travetto/model-indexed/support/doc.support.js';
import { ModelTypes } from '@travetto/model/support/doc.support.js';

export const text = (
  <>
    <c.StdHeader />
    This module provides an file-based implementation for the {d.module('Model')}. Supported features:
    <ul>{...ModelTypes(FileModelService)}
    {...ModelIndexedTypes(FileModelService)}</ul>
  </>
);
