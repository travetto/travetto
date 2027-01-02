type Prim = number | boolean | string;
type HeaderValue = Prim | Prim[] | readonly Prim[];
export type WebHeadersInit = Headers | Record<string, undefined | null | HeaderValue> | [string, HeaderValue][];

/**
 * Simple Headers wrapper with additional logic for common patterns
 */
export class WebHeaders extends Headers {
  constructor(input?: WebHeadersInit) {
    const passed = input instanceof Headers;
    super(passed ? input : undefined);

    if (input && !passed) {
      for (const [key, value] of Array.isArray(input) ? input : Object.entries(input)) {
        if (value !== undefined && value !== null && !key.startsWith(':')) {
          if (Array.isArray(value)) {
            for (const entry of value) {
              this.append(key, `${entry}`);
            }
          } else {
            this.append(key, `${value}`);
          }
        }
      }
    }
  }

  /** Set if key not already set */
  setIfAbsent(key: string, value: string): void {
    if (!this.has(key)) {
      this.set(key, value);
    }
  }

  /**
   * Get a header value as a list, breaking on commas except for cookies
   */
  getList(key: string): string[] | undefined {
    const value = this.get(key);
    if (!value) {
      return;
    }
    const lowerKey = key.toLowerCase();
    if (lowerKey === 'set-cookie') {
      return this.getSetCookie();
    }
    return value.split(lowerKey === 'cookie' ? /\s{0,3};\s{0,3}/ : /\s{0,3},\s{0,3}/);
  }

  /**
   * Set header value with a prefix
   */
  setWithPrefix(key: string, value: string | undefined, prefix: string = ''): void {
    value ? this.set(key, `${prefix} ${value}`.trim()) : this.delete(key);
  }

  /**
   * Get with prefix
   */
  getWithPrefix(key: string, prefix: string = ''): string | undefined {
    return this.get(key)?.replace(prefix, '').trim();
  }
}
