import assert from 'node:assert/strict';

import {
  type BulkOperation,
  type BulkOperationSource,
  type BulkResponse,
  type BulkSource,
  type ModelBulkSupport,
  type ModelCrudSupport,
  type ModelType,
  type OptionalId,
  BulkProcessError,
  ExistsError,
  Model,
  ModelBulkUtil,
  NotFoundError,
  SubTypeNotSupportedError
} from '@travetto/model';
import { Registry } from '@travetto/registry';
import { castTo, type Class } from '@travetto/runtime';
import { DiscriminatorField, Schema, Text, ValidationResultError } from '@travetto/schema';
import { Suite, Test } from '@travetto/test';

@Model()
class BulkItem {
  id: string;
  name: string;
  age?: number;
}

@Schema()
@Model()
abstract class BaseWorker {
  id: string;
  @DiscriminatorField()
  type: string;
  @Text()
  name: string;
}

@Model()
class SpecialistWorker extends BaseWorker {
  specialty: string;
}

function batch<T extends ModelType, E = unknown>(
  operations: BulkSource<T>,
  batchSize = 500,
  handler: (batch: BulkOperationSource<T>[]) => Promise<BulkResponse<E>>
): Promise<BulkResponse<E>> {
  return ModelBulkUtil.collect(ModelBulkUtil.batchStream(operations, batchSize, handler));
}

@Suite()
export class ModelBulkUtilSuite {
  @Test('Verify insert generates id when omitted and populates insertedIds')
  async testInsertGeneratesId() {
    await Registry.init();
    const result = await ModelBulkUtil.preStore(BulkItem, [
      { insert: BulkItem.from({ name: 'first' }) },
      { insert: BulkItem.from({ name: 'second' }) }
    ]);

    assert.strictEqual(result.insertedIds.size, 2);
    assert(result.insertedIds.get(0));
    assert(result.insertedIds.get(1));
    assert.strictEqual(result.operations[0].insert?.id, result.insertedIds.get(0));
    assert.strictEqual(result.operations[1].insert?.id, result.insertedIds.get(1));
    assert.notStrictEqual(result.insertedIds.get(0), result.insertedIds.get(1));
  }

  @Test('Verify insert preserves explicit id')
  async testInsertPreservesId() {
    await Registry.init();
    const specificIdentifier = '0123456789abcdef0123456789abcdef';
    const result = await ModelBulkUtil.preStore(BulkItem, [{ insert: BulkItem.from({ id: specificIdentifier, name: 'explicit' }) }]);

    assert.strictEqual(result.insertedIds.size, 1);
    assert.strictEqual(result.insertedIds.get(0), specificIdentifier);
    assert.strictEqual(result.operations[0].insert?.id, specificIdentifier);
  }

  @Test('Verify update requires id and rejects when omitted')
  async testUpdateRequiresId() {
    await Registry.init();
    const specificIdentifier = '0123456789abcdef0123456789abcdef';
    const validResult = await ModelBulkUtil.preStore(BulkItem, [
      { update: BulkItem.from({ id: specificIdentifier, name: 'valid-update' }) }
    ]);

    assert.strictEqual(validResult.updatedIds.size, 1);
    assert.strictEqual(validResult.updatedIds.get(0), specificIdentifier);

    await assert.rejects(
      () => ModelBulkUtil.preStore(BulkItem, [{ update: BulkItem.from({ name: 'missing-id' }) }]),
      (error: unknown) => error instanceof ValidationResultError
    );
  }

  @Test('Verify upsert differentiates new vs existing ids')
  async testUpsertDifferentiatesNewAndExisting() {
    await Registry.init();
    const existingIdentifier = '0123456789abcdef0123456789abcdef';
    const result = await ModelBulkUtil.preStore(BulkItem, [
      { upsert: BulkItem.from({ name: 'new-item' }) },
      { upsert: BulkItem.from({ id: existingIdentifier, name: 'existing-item' }) }
    ]);

    assert.strictEqual(result.upsertedIds.size, 1);
    assert.includes(result.upsertedIds, 0);
    assert.doesNotInclude(result.upsertedIds, 1);

    assert.strictEqual(result.existingUpsertedIds.size, 1);
    assert.doesNotInclude(result.existingUpsertedIds, 0);
    assert.strictEqual(result.existingUpsertedIds.get(1), existingIdentifier);
  }

  @Test('Verify delete requires id and populates deletedIds')
  async testDeleteRequiresId() {
    await Registry.init();
    const targetIdentifier = '0123456789abcdef0123456789abcdef';
    const result = await ModelBulkUtil.preStore(BulkItem, [{ delete: BulkItem.from({ id: targetIdentifier, name: 'to-delete' }) }]);

    assert.strictEqual(result.deletedIds.size, 1);
    assert.strictEqual(result.deletedIds.get(0), targetIdentifier);

    await assert.rejects(
      () => ModelBulkUtil.preStore(BulkItem, [{ delete: BulkItem.from({ name: 'no-id' }) }]),
      (error: unknown) => error instanceof ValidationResultError
    );
  }

  @Test('Verify mixed operations populate all id maps by operation index')
  async testMixedOperations() {
    await Registry.init();
    const updateIdentifier = '0123456789abcdef0123456789abcdef';
    const existingUpsertIdentifier = '1123456789abcdef0123456789abcdef';
    const deleteIdentifier = '2123456789abcdef0123456789abcdef';

    const result = await ModelBulkUtil.preStore(BulkItem, [
      { insert: BulkItem.from({ name: 'inserted' }) },
      { update: BulkItem.from({ id: updateIdentifier, name: 'updated' }) },
      { upsert: BulkItem.from({ name: 'new-upsert' }) },
      { upsert: BulkItem.from({ id: existingUpsertIdentifier, name: 'existing-upsert' }) },
      { delete: BulkItem.from({ id: deleteIdentifier, name: 'deleted' }) }
    ]);

    assert.includes(result.insertedIds, 0);
    assert.strictEqual(result.updatedIds.get(1), updateIdentifier);
    assert.includes(result.upsertedIds, 2);
    assert.strictEqual(result.existingUpsertedIds.get(3), existingUpsertIdentifier);
    assert.strictEqual(result.deletedIds.get(4), deleteIdentifier);
  }

  @Test('Verify ensureNotSubType rejects sub types across bulk operations')
  async testEnsureNotSubType() {
    await Registry.init();
    await assert.rejects(
      () =>
        ModelBulkUtil.preStore(SpecialistWorker, [{ insert: SpecialistWorker.from({ name: 'Doctor', specialty: 'Cardiology' }) }], {
          ensureNotSubType: true
        }),
      (error: unknown) => error instanceof SubTypeNotSupportedError
    );

    const validIdentifier = '0123456789abcdef0123456789abcdef';
    await assert.rejects(
      () =>
        ModelBulkUtil.preStore(
          SpecialistWorker,
          [{ delete: SpecialistWorker.from({ id: validIdentifier, name: 'Doctor', specialty: 'Cardiology' }) }],
          { ensureNotSubType: true }
        ),
      (error: unknown) => error instanceof SubTypeNotSupportedError
    );
  }

  @Test('Verify mutateBulk with object stream and batches')
  async testMutateBulkWithStreamSource() {
    await Registry.init();
    const batches: BulkOperation<BulkItem>[][] = [];

    const mockService = castTo<ModelBulkSupport>({
      mutateBulk(cls: Class<BulkItem>, operations: BulkSource<BulkItem>, config: number = 500): AsyncIterable<BulkResponse> {
        return ModelBulkUtil.batchStream(operations, config, async batch => {
          const normalized = batch.map(item => ModelBulkUtil.toBulkOperation(cls, item));
          batches.push(normalized);
          return {
            errors: [],
            insertedIds: new Map(normalized.map((operation, index) => [index, `id-${index}`])),
            counts: {
              update: 0,
              insert: 0,
              upsert: normalized.length,
              delete: 0,
              error: 0
            }
          };
        });
      }
    });

    async function* objects() {
      yield { name: 'Alice', age: 30 };
      yield { name: 'Bob', age: 25 };
      yield { name: 'Charlie', age: 40 };
    }

    const response = await ModelBulkUtil.collect(mockService.mutateBulk(BulkItem, objects(), 2));

    assert.strictEqual(batches.length, 2);
    assert.strictEqual(batches[0].length, 2);
    assert.strictEqual(batches[1].length, 1);
    assert.strictEqual(batches[0][0].upsert?.name, 'Alice');
    assert.strictEqual(batches[0][0].upsert?.age, 30);
    assert.strictEqual(batches[0][1].upsert?.name, 'Bob');
    assert.strictEqual(batches[0][1].upsert?.age, 25);
    assert.strictEqual(batches[1][0].upsert?.name, 'Charlie');
    assert.strictEqual(batches[1][0].upsert?.age, 40);

    assert.strictEqual(response.counts.upsert, 3);
    assert.strictEqual(response.insertedIds.size, 3);
    assert.strictEqual(response.insertedIds.get(0), 'id-0');
    assert.strictEqual(response.insertedIds.get(1), 'id-1');
    assert.strictEqual(response.insertedIds.get(2), 'id-0');
  }

  @Test('Verify mutateBulk handles polymorphic types')
  async testMutateBulkPolymorphic() {
    await Registry.init();
    const batches: BulkOperation<BaseWorker>[][] = [];

    const mockService = castTo<ModelBulkSupport>({
      mutateBulk(cls: Class<BaseWorker>, operations: BulkSource<BaseWorker>, config: number = 500): AsyncIterable<BulkResponse> {
        return ModelBulkUtil.batchStream(operations, config, async batch => {
          const normalized = batch.map(item => ModelBulkUtil.toBulkOperation(cls, item));
          batches.push(normalized);
          return {
            errors: [],
            insertedIds: new Map(),
            counts: {
              update: 0,
              insert: 0,
              upsert: normalized.length,
              delete: 0,
              error: 0
            }
          };
        });
      }
    });

    async function* workers() {
      yield { type: 'specialist_worker', name: 'Dr. Smith', specialty: 'Cardiology' };
      yield { type: 'specialist_worker', name: 'Dr. Jones', specialty: 'Neurology' };
    }

    const response = await ModelBulkUtil.collect(mockService.mutateBulk(BaseWorker, workers()));

    assert.strictEqual(batches.length, 1);
    assert.strictEqual(batches[0].length, 2);
    assert.instanceOf(batches[0][0].upsert, SpecialistWorker);
    assert.strictEqual((batches[0][0].upsert as SpecialistWorker).specialty, 'Cardiology');
    assert.instanceOf(batches[0][1].upsert, SpecialistWorker);
    assert.strictEqual((batches[0][1].upsert as SpecialistWorker).specialty, 'Neurology');
    assert.strictEqual(response.counts.upsert, 2);
  }

  @Test('Verify raw items are treated as upserts')
  async testTreatItemsAsUpsert() {
    await Registry.init();
    const batches: BulkOperation<BulkItem>[][] = [];

    const mockService = castTo<ModelBulkSupport>({
      mutateBulk(cls: Class<BulkItem>, operations: BulkSource<BulkItem>, config: number = 500): AsyncIterable<BulkResponse> {
        return ModelBulkUtil.batchStream(operations, config, async batch => {
          const normalized = batch.map(item => ModelBulkUtil.toBulkOperation(cls, item));
          batches.push(normalized);
          return {
            errors: [],
            insertedIds: new Map(),
            counts: { update: 0, insert: 0, upsert: normalized.length, delete: 0, error: 0 }
          };
        });
      }
    });

    const items = [
      BulkItem.from({ name: 'Alpha', age: 10 }),
      BulkItem.from({ name: 'Beta', age: 20 }),
      BulkItem.from({ name: 'Gamma', age: 30 })
    ];

    const response = await ModelBulkUtil.collect(mockService.mutateBulk(BulkItem, items, 2));
    assert.strictEqual(batches.length, 2);
    assert.strictEqual(batches[0][0].upsert?.name, 'Alpha');
    assert.strictEqual(batches[0][1].upsert?.name, 'Beta');
    assert.strictEqual(batches[1][0].upsert?.name, 'Gamma');
    assert.strictEqual(response.counts.upsert, 3);

    // Also verify preStore directly with raw items
    const prepped = await ModelBulkUtil.preStore(BulkItem, items);
    assert.strictEqual(prepped.operations.length, 3);
    assert.strictEqual(prepped.operations[0].upsert?.name, 'Alpha');
    assert.strictEqual(prepped.operations[1].upsert?.name, 'Beta');
    assert.strictEqual(prepped.operations[2].upsert?.name, 'Gamma');
  }

  @Test('Verify error indices are offset across batches in BulkResponse')
  async testBulkResponseErrorIndexOffset() {
    await Registry.init();
    type CustomBulkError = { index?: number; idx?: number; message: string };

    const items = [
      BulkItem.from({ name: 'First' }),
      BulkItem.from({ name: 'Second' }),
      BulkItem.from({ name: 'Third' }),
      BulkItem.from({ name: 'Fourth' })
    ];

    let batchCount = 0;
    const response = await batch<BulkItem, CustomBulkError>(items, 2, async () => {
      batchCount += 1;
      if (batchCount === 1) {
        return {
          errors: [{ index: 1, message: 'First batch error' }],
          insertedIds: new Map(),
          counts: { update: 0, insert: 0, upsert: 1, delete: 0, error: 1 }
        };
      } else {
        return {
          errors: [
            { index: 0, message: 'Second batch error index' },
            { idx: 1, message: 'Second batch error idx' }
          ],
          insertedIds: new Map(),
          counts: { update: 0, insert: 0, upsert: 0, delete: 0, error: 2 }
        };
      }
    });

    assert.strictEqual(response.errors.length, 3);
    assert.strictEqual(response.errors[0].index, 1);
    assert.strictEqual(response.errors[1].index, 2);
    assert.strictEqual(response.errors[2].idx, 3);
  }

  @Test('Verify thrown BulkProcessError indices are offset across batches')
  async testBulkProcessErrorIndexOffset() {
    await Registry.init();

    const items = [
      BulkItem.from({ name: 'First' }),
      BulkItem.from({ name: 'Second' }),
      BulkItem.from({ name: 'Third' }),
      BulkItem.from({ name: 'Fourth' })
    ];

    let batchCount = 0;
    await assert.rejects(
      () =>
        batch<BulkItem>(items, 2, async () => {
          batchCount += 1;
          if (batchCount === 1) {
            return {
              errors: [],
              insertedIds: new Map(),
              counts: { update: 0, insert: 0, upsert: 2, delete: 0, error: 0 }
            };
          } else {
            const validationError = new ValidationResultError([
              { kind: 'required', path: 'name', type: 'string', message: 'name is required' }
            ]);
            throw new BulkProcessError([{ idx: 1, error: validationError }]);
          }
        }),
      (error: unknown) => {
        assert.instanceOf(error, BulkProcessError);
        assert.strictEqual(error.details?.errors?.length, 1);
        assert.strictEqual(error.details?.errors?.[0]?.idx, 3);
        return true;
      }
    );
  }

  @Test('Verify mutateBulk directly yielding batches')
  async testMutateBulkDirectly() {
    await Registry.init();

    const mockService = {
      mutateBulk<T extends ModelType>(cls: Class<T>, operations: BulkSource<T>, config: number = 500): AsyncIterable<BulkResponse> {
        return ModelBulkUtil.batchStream(operations, config, async batch => {
          const normalized = batch.map(item => ModelBulkUtil.toBulkOperation(cls, item));
          return {
            errors: [],
            insertedIds: new Map(normalized.map((operation, index) => [index, `stream-id-${index}`])),
            counts: {
              update: 0,
              insert: normalized.length,
              upsert: 0,
              delete: 0,
              error: 0
            }
          };
        });
      }
    };

    const items = [
      BulkItem.from({ name: 'One' }),
      BulkItem.from({ name: 'Two' }),
      BulkItem.from({ name: 'Three' }),
      BulkItem.from({ name: 'Four' }),
      BulkItem.from({ name: 'Five' })
    ];

    const streamedBatches: BulkResponse[] = [];
    for await (const batch of mockService.mutateBulk(BulkItem, items, 2)) {
      streamedBatches.push(batch);
    }

    assert.strictEqual(streamedBatches.length, 3);
    assert.strictEqual(streamedBatches[0].index, 0);
    assert.strictEqual(streamedBatches[1].index, 1);
    assert.strictEqual(streamedBatches[2].index, 2);
    assert.strictEqual(streamedBatches[0].counts.insert, 2);
    assert.strictEqual(streamedBatches[1].counts.insert, 2);
    assert.strictEqual(streamedBatches[2].counts.insert, 1);

    const unified = await ModelBulkUtil.collect(mockService.mutateBulk(BulkItem, items, 2));
    assert.strictEqual(unified.counts.insert, 5);
    assert.strictEqual(unified.insertedIds.size, 5);
    assert.strictEqual(unified.insertedIds.get(0), 'stream-id-0');
    assert.strictEqual(unified.insertedIds.get(4), 'stream-id-0');
  }

  @Test('Verify processCrudStream streams crud batches and collects')
  async testProcessCrudStream() {
    await Registry.init();

    const storage = new Map<string, BulkItem>();
    const mockService: ModelCrudSupport = {
      client: 'mock',
      async create<T extends ModelType>(cls: Class<T>, item: OptionalId<T>): Promise<T> {
        const entity = item as unknown as BulkItem;
        entity.id ??= `gen-${Math.random()}`;
        if (storage.has(entity.id)) {
          throw new ExistsError(cls, entity.id);
        }
        storage.set(entity.id, entity);
        return entity as unknown as T;
      },
      async update<T extends ModelType>(cls: Class<T>, item: T): Promise<T> {
        const entity = item as unknown as BulkItem;
        if (!storage.has(entity.id)) {
          throw new NotFoundError(cls, entity.id);
        }
        storage.set(entity.id, entity);
        return entity as unknown as T;
      },
      async upsert<T extends ModelType>(cls: Class<T>, item: OptionalId<T>): Promise<T> {
        const entity = item as unknown as BulkItem;
        entity.id ??= `gen-${Math.random()}`;
        storage.set(entity.id, entity);
        return entity as unknown as T;
      },
      async delete<T extends ModelType>(cls: Class<T>, id: string): Promise<void> {
        if (!storage.has(id)) {
          throw new NotFoundError(cls, id);
        }
        storage.delete(id);
      },
      async get<T extends ModelType>(cls: Class<T>, id: string): Promise<T> {
        const found = storage.get(id);
        if (!found) {
          throw new NotFoundError(cls, id);
        }
        return found as unknown as T;
      },
      list: undefined as unknown as ModelCrudSupport['list'],
      updatePartial: undefined as unknown as ModelCrudSupport['updatePartial']
    };

    storage.set('existing-1', BulkItem.from({ id: 'existing-1', name: 'Existing' }));

    const batches: BulkResponse[] = [];
    for await (const batch of ModelBulkUtil.mutateBulkWithCrud(
      mockService,
      BulkItem,
      [
        { insert: BulkItem.from({ name: 'Inserted' }) },
        { update: BulkItem.from({ id: 'existing-1', name: 'Updated' }) },
        { update: BulkItem.from({ id: 'missing-id', name: 'Missing' }) },
        { upsert: BulkItem.from({ id: 'new-upsert', name: 'Upserted' }) }
      ],
      2
    )) {
      batches.push(batch);
    }

    assert.strictEqual(batches.length, 2);
    assert.strictEqual(batches[0].index, 0);
    assert.strictEqual(batches[1].index, 1);
    assert.strictEqual(batches[0].counts.insert, 1);
    assert.strictEqual(batches[0].counts.update, 1);
    assert.strictEqual(batches[1].counts.error, 1);
    assert.strictEqual(batches[1].counts.upsert, 1);

    const collected = await ModelBulkUtil.collect(
      ModelBulkUtil.mutateBulkWithCrud(
        mockService,
        BulkItem,
        [{ insert: BulkItem.from({ name: 'Inserted 2' }) }, { upsert: BulkItem.from({ name: 'Upserted 2' }) }],
        1
      )
    );

    assert.strictEqual(collected.counts.insert, 1);
    assert.strictEqual(collected.counts.upsert, 1);
    assert.strictEqual(collected.insertedIds.size, 2);
    assert.strictEqual(collected.insertedIds.has(0), true);
    assert.strictEqual(collected.insertedIds.has(1), true);
  }
}
