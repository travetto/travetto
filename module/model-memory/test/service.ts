import assert from 'node:assert/strict';

import { MemoryModelConfig, MemoryModelService } from '@travetto/model-memory';
import { TimeUtil } from '@travetto/runtime';
import { SkipUnless, Suite, Test } from '@travetto/test';

import { ModelBasicSuite } from '@travetto/model/support/test/basic.ts';
import { ModelBlobSuite } from '@travetto/model/support/test/blob.ts';
import { ModelBulkSuite } from '@travetto/model/support/test/bulk.ts';
import { ModelCrudSuite } from '@travetto/model/support/test/crud.ts';
import { ExpiryUser, ModelExpirySuite } from '@travetto/model/support/test/expiry.ts';
import { ModelPolymorphismSuite } from '@travetto/model/support/test/polymorphism.ts';

const KB = 2 ** 20;

@Suite()
class MemoryBasicSuite extends ModelBasicSuite {
  serviceClass = MemoryModelService;
  configClass = MemoryModelConfig;
}

@Suite()
class MemoryCrudSuite extends ModelCrudSuite {
  serviceClass = MemoryModelService;
  configClass = MemoryModelConfig;
}

@Suite()
class MemoryBlobSuite extends ModelBlobSuite {
  serviceClass = MemoryModelService;
  configClass = MemoryModelConfig;
}

@Suite()
class MemoryBulkSuite extends ModelBulkSuite {
  serviceClass = MemoryModelService;
  configClass = MemoryModelConfig;
}

@Suite()
class MemoryExpirySuite extends ModelExpirySuite {
  serviceClass = MemoryModelService;
  configClass = MemoryModelConfig;

  @Test()
  @SkipUnless(() => !!global.gc)
  async ensureCulled() {
    const service = await this.service;

    let total: number;

    total = await this.getSize(ExpiryUser);
    assert.strictEqual(total, 0);

    const startMemory = process.memoryUsage().arrayBuffers;
    console.log('Start memory', startMemory / KB);

    // Create
    await service.upsert(
      ExpiryUser,
      ExpiryUser.from({
        expiresAt: TimeUtil.fromNow('500ms'),
        payload: 'abcdefghij'.repeat(5 * KB) // 50mb
      })
    );

    const sizedMemory = process.memoryUsage().arrayBuffers;
    console.log('Sized memory', sizedMemory / KB);

    assert.ok((sizedMemory - startMemory) * 1.05 >= 50 * KB); // Increased by 50mb

    // Let expire
    await this.wait(600);
    await service.deleteExpired(ExpiryUser);
    global.gc!();

    const finalMemory = process.memoryUsage().arrayBuffers;
    console.log('Final memory', finalMemory / KB);
    total = await this.getSize(ExpiryUser);
    assert.strictEqual(total, 0);
    assert(finalMemory / KB < 1); // Decreased by 50mb
  }
}

@Suite()
class MemoryPolymorphicSuite extends ModelPolymorphismSuite {
  serviceClass = MemoryModelService;
  configClass = MemoryModelConfig;
}
