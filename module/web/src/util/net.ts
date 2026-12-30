import { spawn } from 'node:child_process';
import net from 'node:net';
import os from 'node:os';

import { ExecUtil, RuntimeError } from '@travetto/runtime';

/** Net utilities */
export class NetUtil {
  /** Is an error an address in use error */
  static isPortUsedError(error: unknown): error is Error & { port: number } {
    return !!error && error instanceof Error && error.message.includes('EADDRINUSE') && 'port' in error && typeof error.port === 'number';
  }

  /** Get the port process id */
  static async getPortProcessId(port: number): Promise<number | undefined> {
    const subProcess = spawn('lsof', ['-t', '-i', `tcp:${port}`]);
    const result = await ExecUtil.getResult(subProcess, { catch: true });
    const [processId] = result.stdout.trim().split(/\n/g);
    if (processId && +processId > 0) {
      return +processId;
    }
  }

  /** Find free port */
  static async getFreePort(host: string = '127.0.0.1'): Promise<number> {
    return new Promise<number>((resolve, reject) => {
      const server = net.createServer();
      server.unref();
      server.on('error', reject);

      server.listen({ port: 0, host }, () => {
        const address = server.address();
        if (!address || typeof address === 'string') {
          reject(new Error('Unable to get a free port'));
          return;
        }
        const { port } = address;
        server.close(() => {
          resolve(port);
        });
      });
    });
  }

  /**
   * Get local address for listening
   */
  static getLocalAddress(): string {
    const useIPv4 = !![...Object.values(os.networkInterfaces())].find(interfaces => interfaces?.find(item => item.family === 'IPv4'));

    return useIPv4 ? '0.0.0.0' : '::';
  }

  /**
   * Resolve an HTTP URL from an optional `host:port` endpoint or explicit host, port, and TLS flag.
   * Normalizes wildcard bind addresses (`0.0.0.0` / `::`) to loopback and brackets IPv6 hosts.
   */
  static resolveUrl(endpoint?: string, host?: string, port?: number, tls?: boolean): URL {
    const protocol = tls ? 'https:' : 'http:';
    if (endpoint) {
      let parsed: URL;
      try {
        parsed = new URL(`${protocol}//${endpoint}`);
      } catch {
        throw new RuntimeError(`Invalid endpoint value: ${endpoint}`, { category: 'data' });
      }
      if (!parsed.hostname || !parsed.port) {
        throw new RuntimeError(`Invalid endpoint value (expected host:port): ${endpoint}`, { category: 'data' });
      }
      return parsed;
    }

    const resolvedHost =
      !host || host === '0.0.0.0' ? '127.0.0.1' : host === '::' ? '[::1]' : host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
    return new URL(`${protocol}//${resolvedHost}${port !== undefined ? `:${port}` : ''}`);
  }

  /**
   * Free a port if it is in use, typically used to resolve port conflicts.
   * @param error The error that may indicate a port conflict
   * @returns Returns true if the port was freed, false if not handled
   */
  static async freePortOnConflict(error: unknown): Promise<{ processId?: number; port: number } | undefined> {
    if (this.isPortUsedError(error)) {
      const processId = await this.getPortProcessId(error.port);
      if (processId) {
        process.kill(processId);
      }
      return { port: error.port, processId };
    }
  }
}
