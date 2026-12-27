import { PassThrough, Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { ReadableStream } from 'node:stream/web';

import { type BinaryArray, type BinaryContainer, type BinaryStream, type BinaryType, BinaryUtil, toConcrete } from '@travetto/runtime';
import { assert, Suite, Test } from '@travetto/test';

@Suite()
export class BinaryUtilTest {
  @Test()
  verifyIsBinaryConstructor() {
    assert.ok(BinaryUtil.isBinaryTypeReference(Readable));
    assert.ok(BinaryUtil.isBinaryTypeReference(Buffer));
    assert.ok(BinaryUtil.isBinaryTypeReference(Blob));
    assert.ok(BinaryUtil.isBinaryTypeReference(File));
    assert.ok(BinaryUtil.isBinaryTypeReference(Uint8Array));
    assert.ok(BinaryUtil.isBinaryTypeReference(Uint16Array));
    assert.ok(BinaryUtil.isBinaryTypeReference(Uint32Array));
    assert.ok(BinaryUtil.isBinaryTypeReference(Uint8ClampedArray));
    assert.ok(BinaryUtil.isBinaryTypeReference(toConcrete<BinaryArray>()));
    assert.ok(BinaryUtil.isBinaryTypeReference(toConcrete<BinaryStream>()));
    assert.ok(BinaryUtil.isBinaryTypeReference(toConcrete<BinaryContainer>()));
    assert.ok(BinaryUtil.isBinaryTypeReference(toConcrete<BinaryType>()));
    assert.notOk(BinaryUtil.isBinaryTypeReference(String));
    assert.notOk(BinaryUtil.isBinaryTypeReference(Number));
  }

  @Test()
  verifyIsBinaryArray() {
    assert.ok(BinaryUtil.isBinaryArray(Buffer.alloc(5)));
    assert.ok(BinaryUtil.isBinaryArray(new Uint8Array(5)));
    assert.ok(BinaryUtil.isBinaryArray(new Uint16Array(5)));
    assert.ok(BinaryUtil.isBinaryArray(new Uint32Array(5)));
    assert.ok(BinaryUtil.isBinaryArray(new ArrayBuffer(5)));
    assert.notOk(BinaryUtil.isBinaryArray([1, 2, 3]));
    assert.notOk(BinaryUtil.isBinaryArray('hello'));
  }

  @Test()
  verifyIsBinaryStream() {
    assert.ok(BinaryUtil.isBinaryStream(new Readable()));
    assert.ok(BinaryUtil.isBinaryStream(new ReadableStream()));

    // Async iterator
    const asyncIter = {
      [Symbol.asyncIterator]() {
        return {
          next: async () => ({ done: true, value: undefined })
        };
      }
    };
    assert.ok(BinaryUtil.isBinaryStream(asyncIter));

    assert.notOk(BinaryUtil.isBinaryStream(Buffer.alloc(5)));
  }

  @Test()
  verifyIsBinaryContainer() {
    assert.ok(BinaryUtil.isBinaryContainer(new Blob([])));
    assert.ok(BinaryUtil.isBinaryContainer(new File([], 'test.txt')));
    assert.notOk(BinaryUtil.isBinaryContainer(Buffer.alloc(5)));
  }

  @Test()
  verifyIsBinaryType() {
    assert.ok(BinaryUtil.isBinaryType(Buffer.alloc(5)));
    assert.ok(BinaryUtil.isBinaryType(new Readable()));
    assert.ok(BinaryUtil.isBinaryType(new Blob([])));
    assert.notOk(BinaryUtil.isBinaryType(null));
    assert.notOk(BinaryUtil.isBinaryType(undefined));
    assert.notOk(BinaryUtil.isBinaryType('string'));
  }

  @Test()
  verifyArrayToBuffer() {
    const input = new Uint8Array([1, 2, 3]);
    const buf = BinaryUtil.binaryArrayToBuffer(input);
    assert.ok(Buffer.isBuffer(buf));
    assert.hasSize(buf, 3);
    assert.strictEqual(buf[0], 1);

    const input32 = new Uint32Array([2 ** 31 - 1]);
    const buf32 = BinaryUtil.binaryArrayToBuffer(input32);
    assert.ok(Buffer.isBuffer(buf32));
    assert.hasSize(buf32, input32.byteLength);
    assert.ok(buf32.equals(Buffer.from(input32.buffer)));

    const buf2 = BinaryUtil.binaryArrayToBuffer(Buffer.from([4, 5]));
    assert.ok(Buffer.isBuffer(buf2));
    assert.strictEqual(buf2[0], 4);

    const ab = new ArrayBuffer(2);
    const view = new Uint8Array(ab);
    view[0] = 6;
    view[1] = 7;
    const buf3 = BinaryUtil.binaryArrayToBuffer(ab);
    assert.ok(Buffer.isBuffer(buf3));
    assert.strictEqual(buf3[0], 6);
  }

  @Test()
  async verifyToBinaryArray() {
    // Array
    const arr = await BinaryUtil.toBinaryArray(new Uint8Array([1, 2]));
    assert.instanceOf(arr, Uint8Array);
    assert.strictEqual(arr[0], 1);

    // Stream
    const stream = Readable.from(Buffer.from([3, 4]));
    const arr2 = await BinaryUtil.toBinaryArray(stream);
    assert.ok(Buffer.isBuffer(arr2));
    assert.strictEqual(arr2[0], 3);

    // Blob
    const blob = new Blob([new Uint8Array([5, 6])]);
    const arr3 = await BinaryUtil.toBinaryArray(blob);
    assert.instanceOf(arr3, ArrayBuffer);
    const view = new Uint8Array(arr3);
    assert.strictEqual(view[0], 5);
  }

  @Test()
  async verifyToBuffer() {
    const blob = new Blob(['hello']);
    const buf = await BinaryUtil.toBuffer(blob);
    assert.ok(Buffer.isBuffer(buf));
    assert.strictEqual(buf.toString(), 'hello');
  }

  @Test()
  async verifyToReadable() {
    // Buffer
    const buf = Buffer.from('hello');
    const r1 = BinaryUtil.toReadableStream(buf);
    assert.instanceOf(r1, ReadableStream);
    assert.strictEqual((await buffer(r1)).toString(), 'hello');

    // Blob
    const blob = new Blob(['world']);
    const r2 = BinaryUtil.toReadableStream(blob);
    assert.instanceOf(r2, ReadableStream);
    assert.strictEqual((await buffer(r2)).toString(), 'world');

    // ReadableStream
    const rs = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([65]));
        controller.close();
      }
    });
    const r3 = BinaryUtil.toReadableStream(rs);
    assert.instanceOf(r3, ReadableStream);
    assert.strictEqual((await buffer(r3)).toString(), 'A');
  }

  @Test()
  async verifyToBinaryStream() {
    const input = Buffer.from('test');
    const stream = BinaryUtil.toBinaryStream(input);
    assert.instanceOf(stream, ReadableStream);

    const stream2 = Readable.from('test2');
    assert.strictEqual(BinaryUtil.toBinaryStream(stream2), stream2);
  }

  @Test()
  verifyCombineBinaryArrays() {
    const b1 = Buffer.from('hel');
    const b2 = new Uint8Array([108, 111]); // 'lo'
    const combined = BinaryUtil.combineBinaryArrays([b1, b2]);
    assert.strictEqual(combined.toString(), 'hello');
  }

  @Test()
  verifySliceByteArray() {
    const buf = Buffer.from('hello world');
    assert.strictEqual(BinaryUtil.sliceByteArray(buf, 0, 5).toString(), 'hello');

    const u8 = new Uint8Array([1, 2, 3, 4, 5]);
    const sliced = BinaryUtil.sliceByteArray(u8, 1, 3);
    assert.strictEqual(sliced.byteLength, 2);
    const resolved = BinaryUtil.binaryArrayToBuffer(sliced);
    assert.strictEqual(resolved[0], 2);
    assert.strictEqual(resolved[1], 3);
  }

  @Test()
  async verifyPipeline() {
    const input = Buffer.from('pipeline test');
    const output = new PassThrough();
    const finished = BinaryUtil.pipeline(input, output);

    const result = await buffer(output);
    await finished;

    assert.strictEqual(result.toString(), 'pipeline test');
  }

  @Test()
  verifyMakeBinaryArray() {
    const arr = BinaryUtil.makeBinaryArray(5, 65);
    assert.ok(Buffer.isBuffer(arr));
    assert.hasSize(arr, 5);
    assert.strictEqual(arr.toString(), 'AAAAA');
  }

  @Test()
  async verifyToSynchronous() {
    // Direct value
    const v1 = BinaryUtil.toSynchronous(Buffer.from('test'));
    assert.ok(Buffer.isBuffer(v1));

    // Function returning value
    const v2 = BinaryUtil.toSynchronous(() => Buffer.from('test2'));
    assert.ok(Buffer.isBuffer(v2));

    // Function returning promise
    const v4 = BinaryUtil.toSynchronous(async () => Buffer.from('test4'));
    assert.instanceOf(v4, Readable);
    assert.strictEqual((await buffer(v4)).toString(), 'test4');
  }
}
