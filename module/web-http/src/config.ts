import { Config, EnvVar } from '@travetto/config';
import { PostConstruct } from '@travetto/di';
import { RuntimeError, RuntimeResources } from '@travetto/runtime';
import { Ignore, Secret } from '@travetto/schema';
import { NetUtil } from '@travetto/web';

import type { WebSecureCert } from './types.ts';

/**
 * Web HTTP configuration
 */
@Config('web.http')
export class WebHttpConfig {
  /**
   * What version of HTTP to use
   * Version 2 requires SSL for direct browser access
   */
  @EnvVar('WEB_HTTP_VERSION')
  httpVersion: '1.1' | '2' = '1.1';

  /**
   * The host:port endpoint to bind to (e.g. `:3000`, `127.0.0.1:8080`, '0.0.0.0:-1' or `[::1]:8080`).
   */
  @EnvVar('WEB_HTTP_ENDPOINT', { expand: true })
  endpoint: string = ':3000';

  /**
   * Is TLS active
   */
  @EnvVar('WEB_HTTP_TLS')
  tls?: boolean;

  /**
   * TLS Keys
   */
  @Secret()
  tlsKeys?: WebSecureCert;

  @Ignore()
  host: string;

  @Ignore()
  port: number;

  @Ignore()
  url: string;

  @PostConstruct()
  async finalizeConfig(): Promise<void> {
    this.tls ??= this.httpVersion === '2' || !!this.tlsKeys;

    const resolved = await NetUtil.resolveEndpoint(this.endpoint, this.tls ? 'https:' : 'http:');
    this.host = resolved.host;
    this.port = resolved.port;
    this.url = resolved.url;
    this.endpoint = `${resolved.host.includes(':') ? `[${resolved.host}]` : resolved.host}:${resolved.port}`;

    if (!this.tls) {
      // Clear out keys if tls is not set
      this.tlsKeys = undefined;
    } else if (this.tlsKeys) {
      if (this.tlsKeys.key.length < 100) {
        // We have files or resources
        this.tlsKeys.key = await RuntimeResources.readUTF8(this.tlsKeys.key);
        this.tlsKeys.cert = await RuntimeResources.readUTF8(this.tlsKeys.cert);
      }
    } else {
      throw new RuntimeError(
        'TLS requested, but no keys provided.  Please specify a config value at web.tls.keys or web.tlsKeys, or run `npx trv web:tls-dev` to generate a local cert.',
        {
          category: 'notfound'
        }
      );
    }
  }
}
