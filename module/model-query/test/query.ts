import assert from 'node:assert/strict';

import { type ModelId, ModelRegistryIndex } from '@travetto/model';
import { ModelQueryUtil, QueryVerifier } from '@travetto/model-query';
import { Schema, SchemaRegistryIndex, ValidationResultError } from '@travetto/schema';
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

  @Test('Verify QueryVerifier validates sort clauses')
  async testSortClauseVerification(): Promise<void> {
    SchemaRegistryIndex.getForRegister(DefaultIdQueryModel).finalize();
    await QueryVerifier.verify(DefaultIdQueryModel, { sort: [{ name: 1 }] });
    await assert.rejects(() => QueryVerifier.verify(DefaultIdQueryModel, { sort: [{ name: 99 as never }] }), ValidationResultError);
  }
}
