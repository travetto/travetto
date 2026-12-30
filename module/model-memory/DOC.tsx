/** @jsxImportSource @travetto/doc/support */
import { c, d } from '@travetto/doc';
import { MemoryModelService } from '@travetto/model-memory';

import { ModelTypes } from '@travetto/model/support/doc.support.ts';

export const text = (
  <>
    <c.StdHeader />
    This module provides a memory-based implementation for the {d.module('@travetto/model')}. Supported features:
    <ul>{...ModelTypes(MemoryModelService)}</ul>
  </>
);
