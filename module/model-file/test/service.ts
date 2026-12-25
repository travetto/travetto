import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

import { DependencyRegistryIndex } from '@travetto/di';
import { ModelRegistryIndex } from '@travetto/model';
import { FileModelConfig, FileModelService } from '@travetto/model-file';
import { TimeUtil } from '@travetto/runtime';
import { Suite, Test } from '@travetto/test';

import { ModelBasicSuite } from '@travetto/model/support/test/basic.ts';
import { ModelBlobSuite } from '@travetto/model/support/test/blob.ts';
import { ModelBulkSuite } from '@travetto/model/support/test/bulk.ts';
import { ModelCrudSuite } from '@travetto/model/support/test/crud.ts';
import { ExpiryUser, ModelExpirySuite } from '@travetto/model/support/test/expiry.ts';

@Suite()
class FileBasicSuite extends ModelBasicSuite {
  serviceClass = FileModelService;
  configClass = FileModelConfig;
}

@Suite()
class FileCrudSuite extends ModelCrudSuite {
  serviceClass = FileModelService;
  configClass = FileModelConfig;
}

@Suite()
class FileBlobSuite extends ModelBlobSuite {
  serviceClass = FileModelService;
  configClass = FileModelConfig;
}

@Suite()
class FileBulkSuite extends ModelBulkSuite {
  serviceClass = FileModelService;
  configClass = FileModelConfig;
}

@Suite()
class FileExpirySuite extends ModelExpirySuite {
  serviceClass = FileModelService;
  configClass = FileModelConfig;

  @Test()
  async ensureCulled() {
    const service = await this.service;
    const config = await DependencyRegistryIndex.getInstance(this.configClass);
    const store = ModelRegistryIndex.getStoreName(ExpiryUser);
    const folder = `${config.folder}/${config.namespace}/${store}`;

    const countFiles = () =>
      fs
        .stat(folder)
        .then(
          () => fs.readdir(folder, { recursive: true }),
          () => []
        )
        .then(v => v.filter(x => x.endsWith('.json')))
        .then(v => v.length);

    let total: number;
    let allFiles = await countFiles();

    total = await this.getSize(ExpiryUser);
    assert.strictEqual(total, 0);
    assert.strictEqual(allFiles, 0);

    // Create
    await service.upsert(
      ExpiryUser,
      ExpiryUser.from({
        expiresAt: TimeUtil.fromNow('500ms')
      })
    );

    allFiles = await countFiles();
    assert.greaterThan(allFiles, 0);

    // Let expire
    await this.wait(1000);
    await service.deleteExpired(ExpiryUser);

    total = await this.getSize(ExpiryUser);
    allFiles = await countFiles();
    assert.strictEqual(total, 0);
    assert.strictEqual(allFiles, 0);
  }
}
