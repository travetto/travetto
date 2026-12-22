import { JSONUtil } from '@travetto/runtime';
import { WebHeaderUtil, type WebRequest } from '@travetto/web';

import type { OidcTransaction } from './types.ts';

const encoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url');
}

function timingSafeEqualString(left: string, right: string): boolean {
  if (left.length !== right.length) {
    return false;
  }
  let mismatch = 0;
  for (let index = 0; index < left.length; index += 1) {
    mismatch |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return mismatch === 0;
}

/**
 * Signed stateless codec for transient OIDC authorization transactions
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

  async #sign(payload: string): Promise<string> {
    const key = await crypto.subtle.importKey('raw', encoder.encode(this.#secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
    return toBase64Url(new Uint8Array(signature));
  }

  /**
   * Encode and HMAC-sign an OIDC transaction payload
   */
  async encode(transaction: OidcTransaction): Promise<string> {
    const payload = JSONUtil.toBase64(transaction);
    const signature = await this.#sign(payload);
    return `${payload}.${signature}`;
  }

  /**
   * Verify and decode a signed OIDC transaction payload
   */
  async decode(value: string | undefined): Promise<OidcTransaction | undefined> {
    if (!value) {
      return undefined;
    }
    const separatorIndex = value.lastIndexOf('.');
    if (separatorIndex <= 0) {
      return undefined;
    }
    const payload = value.slice(0, separatorIndex);
    const signature = value.slice(separatorIndex + 1);
    const expectedSignature = await this.#sign(payload);
    if (!timingSafeEqualString(signature, expectedSignature)) {
      return undefined;
    }
    try {
      const transaction = JSONUtil.fromBase64<OidcTransaction>(payload);
      if (Date.now() - transaction.createdAt > this.#maxAgeSeconds * 1000) {
        return undefined;
      }
      return transaction;
    } catch {
      return undefined;
    }
  }

  /**
   * Read the raw transaction cookie value from an incoming WebRequest
   */
  readCookie(request: WebRequest): string | undefined {
    const cookies = WebHeaderUtil.parseCookieHeader(request.headers.get('Cookie') ?? '');
    return cookies.find(cookie => cookie.name === this.#cookieName)?.value;
  }

  /**
   * Build the Set-Cookie header value storing the signed transaction state
   */
  buildSetCookieHeader(signedValue: string): string {
    const attributes = [`${this.#cookieName}=${signedValue}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${this.#maxAgeSeconds}`];
    if (this.#cookieSecure) {
      attributes.push('Secure');
    }
    return attributes.join('; ');
  }

  /**
   * Build the Set-Cookie header value clearing the transaction cookie
   */
  buildClearCookieHeader(): string {
    const attributes = [`${this.#cookieName}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
    if (this.#cookieSecure) {
      attributes.push('Secure');
    }
    return attributes.join('; ');
  }
}
