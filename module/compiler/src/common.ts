import path from 'node:path';
import timers from 'node:timers/promises';

import { type ManifestContext, toPosix } from '@travetto/manifest';

export class CommonUtil {
  /**
   * Queue new macro task
   */
  static queueMacroTask(): Promise<void> {
    return timers.setImmediate(undefined);
  }

  /**
   * Resolve path for workspace, ensuring posix compliant slashes
   */
  static resolveWorkspace(ctx: ManifestContext, ...args: string[]): string {
    return toPosix(path.resolve(ctx.workspace.path, ...args));
  }

  /**
   * Enable source maps for compilation and child processes
   */
  static enableSourceMaps(): void {
    process.setSourceMapsEnabled(true);
    if (!process.env.NODE_OPTIONS?.includes('--enable-source-maps')) {
      process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ''} --enable-source-maps`.trim();
    }
    Error.stackTraceLimit = Number.POSITIVE_INFINITY;
  }
}
