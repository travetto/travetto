import { castTo, isUnsafeProperty, JSONUtil, type UnknownRecord } from '@travetto/runtime';
import type { WebFilterContext, WebRequest } from '@travetto/web';

/**
 * Passport utilities
 */
export class PassportUtil {
  /**
   * Read passport state string as bas64 encoded JSON value
   * @param input The input for a state read (string, or a request)
   */
  static decodeState<T = UnknownRecord>(input?: string | WebRequest): T | undefined {
    const state =
      typeof input === 'string' ? input : typeof input?.context.httpQuery.state === 'string' ? input?.context.httpQuery.state : '';
    if (state) {
      try {
        return JSONUtil.fromBase64(state);
      } catch {}
    }
  }

  /**
   * Write state value from plain object
   * @param state
   * @returns base64 encoded state value, if state is provided
   */
  static encodeState(state?: UnknownRecord): string | undefined {
    return state ? JSONUtil.toBase64(state) : undefined;
  }

  /**
   * Add to a given state value
   * @param state The new state data to inject
   * @param currentState The optional, current state/request
   * @param key Optional location to nest new state data
   * @returns
   */
  static addToState(state: string | UnknownRecord, current?: string | WebRequest, key?: string): string {
    const original = this.decodeState(current) ?? {};
    if (key && isUnsafeProperty(key)) {
      return this.encodeState(original)!;
    }
    const toAdd: UnknownRecord = typeof state === 'string' ? JSONUtil.fromUTF8(state) : state;
    const base: UnknownRecord = key ? castTo((original[key] ??= {})) : original;
    for (const property of Object.keys(toAdd)) {
      if (isUnsafeProperty(property)) {
        continue;
      }
      base[property] = toAdd[property];
    }
    return this.encodeState(original)!;
  }

  /**
   * Enhance passport state with additional information information
   * @param ctx The travetto filter context
   * @param currentState The current state, if any
   */
  static enhanceState({ request }: WebFilterContext, currentState?: string): string {
    return this.addToState({ referrer: request.headers.get('Referer') }, currentState);
  }
}
