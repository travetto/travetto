import assert from 'node:assert/strict';

import { type ModelId, ModelRegistryIndex } from '@travetto/model';
import { ModelQueryUtil } from '@travetto/model-query';
import { Schema, SchemaRegistryIndex } from '@travetto/schema';
import { Suite, Test } from '@travetto/test';

@Schema()
class DefaultIdQueryModel {
  id: ModelId;
  name: string;
}

@Schema()
class CustomIdQueryModel {
  customId: ModelId;
  name: string;
}

@Suite()
export class ModelQueryUtilSuite {
  @Test('Verify ModelQueryUtil.getWhereById for default id field')
  async testDefaultWhereById(): Promise<void> {
    SchemaRegistryIndex.getForRegister(DefaultIdQueryModel).finalize();
    const adapter = ModelRegistryIndex.getForRegister(DefaultIdQueryModel);
    adapter.register();
    adapter.finalize();

    const whereClause = ModelQueryUtil.getWhereById(DefaultIdQueryModel, 'filter-id');
    assert.deepStrictEqual(whereClause, { id: 'filter-id' });
  }

  @Test('Verify ModelQueryUtil.getWhereById for custom id field')
  async testCustomWhereById(): Promise<void> {
    SchemaRegistryIndex.getForRegister(CustomIdQueryModel).finalize();
    const adapter = ModelRegistryIndex.getForRegister(CustomIdQueryModel);
    adapter.register();
    adapter.finalize();

    const whereClause = ModelQueryUtil.getWhereById(CustomIdQueryModel, 'code-99');
    assert.deepStrictEqual(whereClause, { customId: 'code-99' });
  }
}
