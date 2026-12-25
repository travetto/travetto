import assert from 'node:assert/strict';

import { S3 } from '@aws-sdk/client-s3';

import { S3ModelConfig, S3ModelService } from '@travetto/model-s3';
import { BinaryMetadataUtil, BinaryUtil, castTo } from '@travetto/runtime';
import { Suite, Test } from '@travetto/test';

import { ModelBasicSuite } from '@travetto/model/support/test/basic.ts';
import { ModelBlobSuite } from '@travetto/model/support/test/blob.ts';
import { ModelBulkSuite } from '@travetto/model/support/test/bulk.ts';
import { ModelCrudSuite } from '@travetto/model/support/test/crud.ts';
import { ModelExpirySuite } from '@travetto/model/support/test/expiry.ts';
import { ModelPolymorphismSuite } from '@travetto/model/support/test/polymorphism.ts';

@Suite()
class S3BasicSuite extends ModelBasicSuite {
  serviceClass = S3ModelService;
  configClass = S3ModelConfig;
}

@Suite()
class S3CrudSuite extends ModelCrudSuite {
  serviceClass = S3ModelService;
  configClass = S3ModelConfig;
}

@Suite()
class S3BulkSuite extends ModelBulkSuite {
  serviceClass = S3ModelService;
  configClass = S3ModelConfig;
}

@Suite()
class S3ExpirySuite extends ModelExpirySuite {
  serviceClass = S3ModelService;
  configClass = S3ModelConfig;
}

@Suite()
class S3PolymorphismSuite extends ModelPolymorphismSuite {
  serviceClass = S3ModelService;
  configClass = S3ModelConfig;
}

@Suite()
class S3BlobSuite extends ModelBlobSuite {
  serviceClass = S3ModelService;
  configClass = S3ModelConfig;

  @Test()
  async entryPoint() {
    await super.partialStream();
  }

  @Test({ timeout: 15000 })
  async largeFile() {
    const service: S3ModelService = castTo(await this.service);
    const buffer = BinaryUtil.binaryArrayToBuffer(BinaryUtil.makeBinaryArray(1.5 * service.config.chunkSize));
    for (let i = 0; i < buffer.byteLength; i += 1) {
      buffer.writeUInt8(Math.trunc(Math.random() * 255), i);
    }

    const hash = BinaryMetadataUtil.hash(buffer);

    await service.upsertBlob(hash, buffer, {
      filename: 'Random.bin',
      contentType: 'binary/octet-stream',
      size: buffer.byteLength,
      hash
    });

    const blob = await service.getBlob(hash);
    const resolved = await BinaryMetadataUtil.hash(blob);
    const blobBytes = await blob.bytes();
    assert.greaterThan(buffer.byteLength, 0);
    assert.greaterThan(blobBytes.byteLength, 0);
    assert.strictEqual(buffer.byteLength, blobBytes.byteLength, 'Size mismatch');
    assert(buffer.equals(blobBytes), 'Content mismatch');
    assert.strictEqual(resolved, hash);
  }

  @Test()
  async verifyBlobUrls() {
    // 1. Default publicBaseUrl for AWS
    const config = new S3ModelConfig();
    config.bucket = 'my-bucket';
    config.endpoint = ''; // Prevent default localhost endpoint during test
    await config.finalizeConfig();
    assert.strictEqual(config.publicBaseUrl, 'https://my-bucket.s3.amazonaws.com');
    assert.strictEqual(config.config.forcePathStyle, false);

    // 2. Custom publicBaseUrl configuration
    const configCustom = new S3ModelConfig();
    configCustom.bucket = 'my-bucket';
    configCustom.publicBaseUrl = 'https://cdn.example.com';
    configCustom.endpoint = 'https://cdn.example.com';
    await configCustom.finalizeConfig();
    assert.strictEqual(configCustom.publicBaseUrl, 'https://cdn.example.com');

    // 3. publicBaseUrl derived from custom/local endpoint
    const configEndpoint = new S3ModelConfig();
    configEndpoint.bucket = 'my-bucket';
    configEndpoint.endpoint = 'http://localhost:4566';
    await configEndpoint.finalizeConfig();
    assert.strictEqual(configEndpoint.config.forcePathStyle, true);
    assert.strictEqual(configEndpoint.publicBaseUrl, 'http://localhost:4566/my-bucket');

    // 4. Google Cloud Storage endpoint
    const configGoogle = new S3ModelConfig();
    configGoogle.bucket = 'recipe-app-content';
    configGoogle.endpoint = 'https://storage.googleapis.com';
    await configGoogle.finalizeConfig();
    assert.strictEqual(configGoogle.config.forcePathStyle, true);
    assert.strictEqual(configGoogle.publicBaseUrl, 'https://storage.googleapis.com/recipe-app-content');

    // 5. getBlobReadUrl with false (returns public URL)
    const customService = new S3ModelService(configCustom);
    customService.client = new S3(configCustom.config);
    const customUrl = await customService.getBlobReadUrl('test-path/file.txt', false);
    assert.strictEqual(customUrl, 'https://cdn.example.com/test-path/file.txt');

    // 6. getBlobReadUrl with Google endpoint
    const googleService = new S3ModelService(configGoogle);
    googleService.client = new S3(configGoogle.config);
    const googleUrl = await googleService.getBlobReadUrl('test-path/file.txt', false);
    assert.strictEqual(googleUrl, 'https://storage.googleapis.com/recipe-app-content/test-path/file.txt');

    // 7. getBlobReadUrl with omitted/default (returns 1h signed URL)
    const readSignedUrl = await customService.getBlobReadUrl('test-path/file.txt');
    assert.includes(readSignedUrl, 'test-path/file.txt?');
    assert.includes(readSignedUrl, 'X-Amz-Expires=3600');
  }
}
