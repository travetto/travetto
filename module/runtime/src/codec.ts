import { type BinaryArray, type BinaryType, BinaryUtil } from './binary.ts';
import { RuntimeError } from './error.ts';
import { castTo, hasProperty } from './types.ts';

type TextInput = string | BinaryArray;

const UTF8_DECODER = new TextDecoder('utf8');
const UTF8_ENCODER = new TextEncoder();
const DOUBLE_QUOTE = '"'.charCodeAt(0);
const CARRIAGE_RETURN = '\r'.charCodeAt(0);
const LINE_FEED = '\n'.charCodeAt(0);

const hasReadableEncoding = hasProperty<{ readableEncoding: string }>('readableEncoding');

/**
 * Utilities for encoding and decoding common formats
 */
export class CodecUtil {
  /** Generate buffer from hex string  */
  static fromHexString(value: string): BinaryArray {
    try {
      return Uint8Array.fromHex(value);
    } catch (err) {
      if (err instanceof SyntaxError) {
        throw new RuntimeError('Invalid hex string', { cause: err });
      }
      throw err;
    }
  }

  /** Convert hex bytes to string  */
  static toHexString(value: BinaryArray): string {
    return BinaryUtil.binaryArrayToUint8Array(value).toHex();
  }

  /** Return buffer from base64 string  */
  static fromBase64String(
    value: string,
    options?: { alphabet?: 'base64' | 'base64url'; lastChunkHandling?: 'loose' | 'strict' | 'stop-before-partial' }
  ): BinaryArray {
    try {
      return Uint8Array.fromBase64(value, options);
    } catch (err) {
      if (err instanceof SyntaxError) {
        throw new RuntimeError('Invalid base64 string', { cause: err });
      }
      throw err;
    }
  }

  /** Convert value to base64 string  */
  static toBase64String(value: BinaryArray, options?: { alphabet?: 'base64' | 'base64url'; omitPadding?: boolean }): string {
    return BinaryUtil.binaryArrayToUint8Array(value).toBase64(options);
  }

  /** Return buffer from utf8 string  */
  static fromUTF8String(value: string): BinaryArray {
    return UTF8_ENCODER.encode(value);
  }

  /** Return utf8 string from bytes  */
  static toUTF8String(value: BinaryArray): string {
    return UTF8_DECODER.decode(BinaryUtil.binaryArrayToUint8Array(value));
  }

  /** Convert utf8 value to base64 value string  */
  static utf8ToBase64(value: TextInput): string {
    return this.toBase64String(typeof value === 'string' ? this.fromUTF8String(value) : value);
  }

  /** Convert base64 value to utf8 string  */
  static base64ToUTF8(value: TextInput): string {
    const result = this.toUTF8String(typeof value === 'string' ? this.fromBase64String(value) : value);
    return result;
  }

  /** Convert url encoded base64 value to utf8 string  */
  static urlEncodedBase64ToUTF8(value: TextInput): string {
    const result = this.base64ToUTF8(value);
    return result.startsWith('%') ? decodeURIComponent(result) : result;
  }

  /** Detect encoding of a binary type, if possible  */
  static detectEncoding(input: BinaryType): string | undefined {
    if (hasReadableEncoding(input)) {
      return input.readableEncoding;
    }
  }

  /** Read chunk, default to toString if type is unknown  */
  static readChunk(chunk: unknown, encoding?: string | null): BinaryArray {
    return BinaryUtil.isBinaryArray(chunk)
      ? chunk
      : Buffer.from(typeof chunk === 'string' ? chunk : `${chunk}`, castTo(encoding ?? 'utf8'));
  }

  /** Read the first line of a string */
  static readFirstLine(data: string | undefined, defaultValue = ''): string {
    const end = data?.indexOf('\n');
    return data?.substring(0, end && end < 0 ? undefined : end)?.trim() ?? defaultValue;
  }

  /** Splits an array of Buffers into raw string lines and an optional trailing unresolved partial Buffer */
  static readLines(previous: BinaryArray, incoming: TextInput): { lines: string[]; remainder: BinaryArray; done?: boolean } {
    const input = Buffer.concat([
      BinaryUtil.binaryArrayToBuffer(previous),
      BinaryUtil.binaryArrayToBuffer(BinaryUtil.isBinaryArray(incoming) ? incoming : CodecUtil.fromUTF8String(incoming))
    ]);

    if (!input.byteLength) {
      return { done: true, lines: previous.byteLength ? [CodecUtil.toUTF8String(previous)] : [], remainder: Buffer.alloc(0) };
    }

    const lines: string[] = [];
    let start = 0;
    let eolIdx = input.indexOf(LINE_FEED, start);

    while (eolIdx !== -1) {
      let end = eolIdx;
      // Strip CR if line ends with CRLF (\r\n)
      if (end > start && input[end - 1] === CARRIAGE_RETURN) {
        end -= 1;
      }

      lines.push(input.toString('utf8', start, end));

      start = eolIdx + 1;
      eolIdx = input.indexOf(LINE_FEED, start);
    }

    let remainder: Buffer = Buffer.alloc(0);

    if (start < input.length) {
      // Clone the unconsumed tail into a small independent Buffer
      // so holding `remainder` does not prevent the full `input` Buffer from being GC'd.
      remainder = Buffer.from(input.subarray(start));
    }

    return { lines, remainder, done: false };
  }

  /** Parse lines as a $flatMap compatible friend */
  static toLines(options?: { skipEmpty?: boolean }): (input: unknown) => string[] {
    const skipEmpty = options?.skipEmpty ?? false;
    let remainder: BinaryArray = Buffer.alloc(0);
    return function (input: unknown): string[] {
      const result = CodecUtil.readLines(remainder, CodecUtil.readChunk(input));
      remainder = result.remainder;
      return result.lines.filter(line => !skipEmpty || !!line.trim());
    };
  }

  /** Parse a single delimited line respecting RFC 4180 quotes */
  static readCSVLine(line: string, delimiter = ','): string[] {
    const values: string[] = [];
    const current: number[] = [];
    let inQuotes = false;
    const delimiterCode = delimiter.charCodeAt(0);

    for (let i = 0; i < line.length; i += 1) {
      const charCode = line.charCodeAt(i);
      if (charCode === DOUBLE_QUOTE) {
        if (inQuotes && line.charCodeAt(i + 1) === DOUBLE_QUOTE) {
          i += 1; // Skip next quote
        } else {
          inQuotes = !inQuotes;
          continue;
        }
      }

      if (charCode === delimiterCode && !inQuotes) {
        values.push(String.fromCharCode(...current).trim());
        current.splice(0, current.length);
      } else {
        current.push(charCode);
      }
    }
    values.push(String.fromCharCode(...current).trim());
    return values;
  }

  /** Simple CSV parser */
  static fromCSV<T>(options?: { separator?: string; fieldNames?: string[] }): (line: string) => T[] {
    let fieldNames: string[] = options?.fieldNames ?? [];
    let separator = options?.separator;

    return (line: string) => {
      if (line.trim()) {
        separator ??= line.split('\t').length > line.split(',').length ? '\t' : ',';
        const items = CodecUtil.readCSVLine(line, separator);
        if (fieldNames.length === 0) {
          fieldNames = items;
        } else {
          return [Object.fromEntries(fieldNames.map((key, i) => [key, items[i]])) as T];
        }
      }
      return [];
    };
  }
}
