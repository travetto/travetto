import assert from 'node:assert/strict';
import { Blob, Buffer, File } from 'node:buffer';
import { Readable } from 'node:stream';
import { ReadableStream } from 'node:stream/web';

import { Registry } from '@travetto/registry';
import { type BinaryArray, type BinaryStream, type BinaryType, castTo } from '@travetto/runtime';
import { Schema, SchemaValidator, type ValidationError, ValidationResultError } from '@travetto/schema';
import { BeforeAll, Suite, Test } from '@travetto/test';

@Schema()
class BinaryTestContainer {
  notString: string;
  notBoolean: boolean;
  notNumber: number;

  buffer: Buffer;
  blob: Blob;
  file: File;
  webStream: ReadableStream;
  stream: Readable;
  arrayBuffer: ArrayBuffer;
  globalBuffer: globalThis.Buffer;
  globalBlob: globalThis.Blob;
  globalFile: globalThis.File;
  globalWebStream: globalThis.ReadableStream;
  globalStream: NodeJS.ReadableStream;

  data: BinaryStream;
  byteArray: BinaryArray;
  type: BinaryType;

  unit8Array: Uint8Array;
  unit16Array: Uint16Array;
  unit32Array: Uint32Array;
}

@Suite()
class BinaryTest {
  findError(errors: ValidationError[], path: string) {
    return errors.some(x => x.path === path);
  }

  @BeforeAll()
  ready() {
    return Registry.init();
  }

  buildBinaryPayload() {
    const buffer = Buffer.from([1, 2, 3]);
    const blob = new Blob([new Uint8Array([4, 5])], { type: 'application/octet-stream' });
    const file = new File([new Uint8Array([6, 7])], 'test.bin', { type: 'application/octet-stream' });
    const webStream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([8, 9]));
        controller.close();
      }
    });
    const stream = Readable.from([Buffer.from([10, 11])]);
    const arrayBuffer = new Uint8Array([12, 13]).buffer;

    return BinaryTestContainer.from({
      notString: 'ok',
      notBoolean: true,
      notNumber: 42,

      buffer,
      blob,
      file,
      webStream,
      stream,
      arrayBuffer,
      globalBuffer: Buffer.from([14, 15]),
      globalBlob: new Blob([new Uint8Array([16, 17])], { type: 'application/octet-stream' }),
      globalFile: new File([new Uint8Array([18, 19])], 'global.bin', { type: 'application/octet-stream' }),
      globalWebStream: new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array([20]));
          controller.close();
        }
      }),
      globalStream: Readable.from([Buffer.from([21])]),

      data: castTo<Readable>(Readable.from([Buffer.from([22])])),
      byteArray: castTo<Uint16Array>(new Uint16Array([23, 24])),
      type: castTo<Buffer>(Buffer.from([25])),

      unit8Array: new Uint8Array([26, 27]),
      unit16Array: new Uint16Array([28, 29]),
      unit32Array: new Uint32Array([30, 31])
    });
  }

  @Test()
  testBindBinaryTypes() {
    const bound = this.buildBinaryPayload();

    assert(Buffer.isBuffer(bound.buffer));
    assert.instanceOf(bound.blob, Blob);
    assert.instanceOf(bound.file, File);
    assert.instanceOf(bound.webStream, ReadableStream);
    assert.instanceOf(bound.stream, Readable);
    assert.instanceOf(bound.arrayBuffer, ArrayBuffer);

    assert(Buffer.isBuffer(bound.globalBuffer));
    assert.instanceOf(bound.globalBlob, Blob);
    assert.instanceOf(bound.globalFile, File);
    assert.instanceOf(bound.globalWebStream, ReadableStream);
    assert.instanceOf(bound.globalStream, Readable);

    assert.instanceOf(bound.data, Readable);
    assert.instanceOf(bound.byteArray, Uint16Array);
    assert(Buffer.isBuffer(bound.type));

    assert.instanceOf(bound.unit8Array, Uint8Array);
    assert.instanceOf(bound.unit16Array, Uint16Array);
    assert.instanceOf(bound.unit32Array, Uint32Array);
  }

  @Test()
  async testValidateBinaryTypes() {
    const payload = this.buildBinaryPayload();
    const validated = await SchemaValidator.validate(BinaryTestContainer, payload);

    assert(Buffer.isBuffer(validated.buffer));
    assert.instanceOf(validated.blob, Blob);
    assert.instanceOf(validated.file, File);
    assert.instanceOf(validated.webStream, ReadableStream);
    assert.instanceOf(validated.stream, Readable);
    assert.instanceOf(validated.arrayBuffer, ArrayBuffer);

    assert(Buffer.isBuffer(validated.globalBuffer));
    assert.instanceOf(validated.globalBlob, Blob);
    assert.instanceOf(validated.globalFile, File);
    assert.instanceOf(validated.globalWebStream, ReadableStream);
    assert.instanceOf(validated.globalStream, Readable);

    assert.instanceOf(validated.data, Readable);
    assert.instanceOf(validated.byteArray, Uint16Array);
    assert(Buffer.isBuffer(validated.type));

    assert.instanceOf(validated.unit8Array, Uint8Array);
    assert.instanceOf(validated.unit16Array, Uint16Array);
    assert.instanceOf(validated.unit32Array, Uint32Array);
  }

  @Test()
  async testValidateWrongTypes() {
    const payload = this.buildBinaryPayload();
    const payload2 = Object.assign(payload, {
      buffer: castTo<Buffer>(new Uint16Array([1, 2, 3])),
      unit16Array: castTo<Uint16Array>(Buffer.from([4, 5])),
      webStream: castTo<ReadableStream>(new Blob([new Uint8Array([6, 7])], { type: 'application/octet-stream' }))
    });

    await assert.rejects(
      () => SchemaValidator.validate(BinaryTestContainer, payload2),
      e =>
        e instanceof ValidationResultError &&
        this.findError(e.details.errors, 'buffer') &&
        this.findError(e.details.errors, 'unit16Array') &&
        this.findError(e.details.errors, 'webStream')
    );
  }
}
