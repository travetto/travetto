import { CodecUtil, JSONUtil } from '@travetto/runtime';
import { CookieJar, type WebRequest } from '@travetto/web';

import type { OidcTransaction } from './types.ts';

/**
 * Signed stateless codec for transient OIDC authorization transactions backed by CookieJar
 */
export class OidcStateCodec {
  #secret: string;
  #maxAgeSeconds: number;
  #cookieName: string;
  #cookieSecure: boolean;

  constructor(options: { secret: string; cookieName: string; cookieSecure: boolean; maxAgeSeconds: number }) {
    this.#secret = options.secret;
    this.#cookieName = options.cookieName;
    this.#cookieSecure = options.cookieSecure;
    this.#maxAgeSeconds = options.maxAgeSeconds;
  }

  get cookieName(): string {
    return this.#cookieName;
  }

  #createCookieJar(): CookieJar {
    return new CookieJar({ path: '/', httponly: true, sameSite: 'lax', secure: this.#cookieSecure }, [this.#secret]);
  }

  /**
   * Encode an OIDC transaction payload as unpadded base64url (safe for cookie values)
   */
  encode(transaction: OidcTransaction): string {
    return CodecUtil.toBase64String(JSONUtil.toBinaryArray(transaction), {
      alphabet: 'base64url',
      omitPadding: true
    });
  }

  /**
   * Decode and validate expiration of an OIDC transaction payload
   */
  decode(value: string | undefined): OidcTransaction | undefined {
    if (!value) {
      return undefined;
    }
    try {
      const jsonBytes = CodecUtil.fromBase64String(value, { alphabet: 'base64url' });
      const transaction: OidcTransaction = JSONUtil.fromBinaryArray(jsonBytes);
      if (Date.now() - transaction.createdAt > this.#maxAgeSeconds * 1000) {
        return undefined;
      }
      return transaction;
    } catch {
      return undefined;
    }
  }

  /**
   * Read and verify the signed transaction cookie from an incoming WebRequest
   */
  async readTransaction(request: WebRequest): Promise<OidcTransaction | undefined> {
    const jar = this.#createCookieJar();
    await jar.importCookieHeader(request.headers.get('Cookie'));
    return this.decode(jar.get(this.#cookieName));
  }

  /**
   * Build the signed Set-Cookie headers storing the transaction state
   */
  async buildSetCookieHeaders(transaction: OidcTransaction): Promise<string[]> {
    const jar = this.#createCookieJar();
    jar.set({
      name: this.#cookieName,
      value: this.encode(transaction),
      maxAge: this.#maxAgeSeconds * 1000
    });
    return await jar.exportSetCookieHeader();
  }

  /**
   * Build the Set-Cookie headers clearing the transaction cookie
   */
  async buildClearCookieHeaders(): Promise<string[]> {
    const jar = this.#createCookieJar();
    jar.set({
      name: this.#cookieName,
      value: '',
      expires: new Date(0)
    });
    return await jar.exportSetCookieHeader();
  }
}
