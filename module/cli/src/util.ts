import { type ChildProcess, spawn } from 'node:child_process';

import { Env, ExecUtil, JSONUtil, Runtime, RuntimeError, ShutdownManager, Util, WatchUtil } from '@travetto/runtime';

const IPC_VALID_ENV = new Set(['NODE_OPTIONS', 'PATH', Env.DEBUG.key, Env.NODE_ENV.key]);
const IPC_INVALID_ENV = new Set(
  [Env.TRV_CLI_IPC, Env.TRV_DEBUG_IPC, Env.TRV_DEBUG_BREAK, Env.TRV_MANIFEST, Env.TRV_MODULE, Env.TRV_RESTART_TARGET].map(item => item.key)
);
const validEnv = ([key]: [key: string, value: unknown]): boolean =>
  IPC_VALID_ENV.has(key) || (key.startsWith('TRV_') && !IPC_INVALID_ENV.has(key));

export class CliUtil {
  /**
   * Get a simplified version of a module name
   */
  static getSimpleModuleName(placeholder: string, module?: string): string {
    const simple = (module ?? Runtime.main.name).replace(/[/]/, '_').replace(/@/, '');
    return simple ? placeholder.replace('<module>', simple) : placeholder;
  }

  /**
   * Run a command as restartable, linking into self
   */
  static async runWithRestartOnChange(restartOnChange?: boolean): Promise<void> {
    if (Env.TRV_RESTART_TARGET.isTrue) {
      Env.TRV_RESTART_TARGET.clear();
      ShutdownManager.disableInterrupt();
      return;
    } else if (restartOnChange !== true) {
      return; // Not restarting, run normal
    }

    ShutdownManager.disableInterrupt();

    let child: ChildProcess | undefined;
    const stop = (reason: 'restart' | 'quit') => () => ShutdownManager.shutdownWithChild(child, { reason, mode: 'exit' });
    const { OutputWatcher, WorkspaceWatcher } = await import('@travetto/watch');
    const outputWatcher = new OutputWatcher({ signal: ShutdownManager.signal });
    const workspaceWatcher = new WorkspaceWatcher({ signal: ShutdownManager.signal });

    void (async () => {
      for await (const batch of outputWatcher) {
        if (batch.length) {
          stop('restart')();
        }
      }
    })();

    void (async () => {
      for await (const batch of workspaceWatcher) {
        if (batch.some(event => event.folder === 'resources')) {
          stop('restart')();
        }
      }
    })();

    process
      .on('message', message => child?.send?.(message!))
      .on('SIGINT', stop('quit'))
      .on('SIGTERM', stop('quit'));

    const env = { ...process.env, ...Env.TRV_RESTART_TARGET.export(true) };

    await WatchUtil.runWithRetry(
      async () => {
        child = spawn(process.argv0, process.argv.slice(1), { env, stdio: ['pipe', 1, 2, 'ipc'] });
        const { code } = await ExecUtil.getResult(child, { catch: true });
        return ShutdownManager.reasonForExitCode(code);
      },
      {
        maxRetries: 5,
        onRetry: async (state, config) => {
          const duration = WatchUtil.computeRestartDelay(state, config);
          await Util.nonBlockingTimeout(duration);
        }
      }
    );

    await ShutdownManager.shutdown({ mode: 'exit' });
  }

  /**
   * Dispatch IPC payload
   */
  static async runWithDebugIpc(name: string): Promise<void> {
    if (!Env.TRV_CLI_IPC.isSet) {
      return; // Not debugging, run normal
    }

    const doFetch = fetch.bind(null, Env.TRV_CLI_IPC.value!);

    const info = await doFetch().catch(() => ({ ok: false }));
    if (!info.ok) {
      return; // Server not running, run normal
    }

    const request = {
      type: '@travetto/cli:run',
      data: {
        name,
        env: Object.fromEntries(Object.entries(process.env).filter(validEnv)),
        cwd: process.cwd(),
        args: process.argv.slice(3)
      }
    };

    console.log('Triggering IPC request', request);
    const sent = await doFetch({ method: 'POST', body: JSONUtil.toUTF8(request) });

    if (!sent.ok) {
      throw new RuntimeError(`IPC Request failed: ${sent.status} ${await sent.text()}`);
    }

    await ShutdownManager.shutdown({ mode: 'exit' });
  }

  /**
   * Write data to channel and ensure its flushed before continuing
   */
  static async writeAndEnsureComplete(data: unknown, channel: 'stdout' | 'stderr' = 'stdout'): Promise<void> {
    await new Promise<unknown>(resolve => process[channel].write(typeof data === 'string' ? data : JSONUtil.toUTF8Pretty(data), resolve));
  }

  /**
   * Read extended options from cli inputs, in the form of -o key:value or -o key
   */
  static readExtendedOptions(options?: string[]): Record<string, string | boolean> {
    return Object.fromEntries((options ?? [])?.map(option => [...option.split(':'), true]));
  }
}
