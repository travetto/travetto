import { type ChildProcess, type SpawnOptions, spawn } from 'node:child_process';
import timers from 'node:timers/promises';

import { type BinaryArray, BinaryUtil } from './binary.ts';
import { CodecUtil } from './codec.ts';
import { JSONUtil } from './json.ts';
import { RuntimeIndex } from './manifest-index.ts';
import { castTo } from './types.ts';

const ResultSymbol = Symbol();
const PACKAGE_COMMAND_MAP: Record<string, string> = { trv: '@travetto/cli', trvc: '@travetto/compiler' };
const WHITESPACE = new Set([32, 9, 13, 10]);

/**
 * Result of an execution
 */
export interface ExecutionResult<T extends string | BinaryArray = string | BinaryArray> {
  /**
   * Stdout
   */
  stdout: T;
  /**
   * Stderr
   */
  stderr: T;
  /**
   * Exit code
   */
  code: number;
  /**
   * Execution result message, should be inline with code
   */
  message?: string;
  /**
   * Whether or not the execution completed successfully
   */
  valid: boolean;
}

type ExecutionBaseResult = Omit<ExecutionResult, 'stdout' | 'stderr'>;

/**
 * Standard utilities for managing executions
 */
export class ExecUtil {
  /** Read stream as string from a result */
  static toString(result: ExecutionResult<BinaryArray | string>, stream: 'stdout' | 'stderr' | 'any'): string {
    if (stream === 'any') {
      return this.toString(result, 'stderr') || this.toString(result, 'stdout');
    }
    const value = result[stream];
    if (typeof value === 'string') {
      return value.trim();
    }
    return CodecUtil.toUTF8String(value).trim();
  }

  /**
   * Take a child process, and some additional options, and produce a promise that
   * represents the entire execution.  On successful completion the promise will resolve, and
   * on failed completion the promise will reject.
   *
   * @param subProcess The process to enhance
   * @param options The options to use to enhance the process
   */
  static getResult(subProcess: ChildProcess): Promise<ExecutionResult<string>>;
  static getResult(subProcess: ChildProcess, options: { catch?: boolean; binary?: false }): Promise<ExecutionResult<string>>;
  static getResult(subProcess: ChildProcess, options: { catch?: boolean; binary: true }): Promise<ExecutionResult<BinaryArray>>;
  static getResult<T extends string | BinaryArray>(
    subProcess: ChildProcess,
    options: { catch?: boolean; binary?: boolean } = {}
  ): Promise<ExecutionResult<T>> {
    const typed: ChildProcess & { [ResultSymbol]?: Promise<ExecutionResult> } = subProcess;
    const result = (typed[ResultSymbol] ??= new Promise<ExecutionResult>(resolve => {
      const encoding = subProcess.stdout?.readableEncoding ?? subProcess.stderr?.readableEncoding;
      const stdout: BinaryArray[] = [];
      const stderr: BinaryArray[] = [];
      let done = false;
      const finish = (finalResult: ExecutionBaseResult): void => {
        if (done) {
          return;
        }
        done = true;

        const buffers = {
          stdout: BinaryUtil.combineBinaryArrays(stdout),
          stderr: BinaryUtil.combineBinaryArrays(stderr)
        };

        const final = {
          stdout: options.binary ? buffers.stdout : buffers.stdout.toString(encoding ?? 'utf8'),
          stderr: options.binary ? buffers.stderr : buffers.stderr.toString(encoding ?? 'utf8'),
          ...finalResult
        };

        resolve(!final.valid ? { ...final, message: `${final.message || final.stderr || final.stdout || 'failed'}` } : final);
      };

      subProcess.stdout?.on('data', data => stdout.push(CodecUtil.readChunk(data, encoding)));
      subProcess.stderr?.on('data', data => stderr.push(CodecUtil.readChunk(data, encoding)));

      subProcess.on('error', (error: Error) => finish({ code: 1, message: error.message, valid: false }));
      subProcess.on('close', (code: number) => finish({ code, valid: code === null || code === 0 }));

      if (subProcess.exitCode !== null) {
        // We are already done
        finish({ code: subProcess.exitCode, valid: subProcess.exitCode === 0 });
      }
    }));

    return castTo(
      options.catch
        ? result
        : result.then(executionResult => {
            if (executionResult.valid) {
              return executionResult;
            } else {
              throw new Error(executionResult.message);
            }
          })
    );
  }

  /**
   * Split a shell-style argument string into individual arguments
   */
  static splitArgs(text: string): string[] {
    const args: string[] = [];
    let current = '';
    let quote: number | undefined;
    let escaped = false;
    let hasToken = false;

    for (let index = 0; index < text.length; index += 1) {
      const code = text.charCodeAt(index);
      if (escaped) {
        current += text[index];
        escaped = false;
        hasToken = true;
      } else if (code === 92 /* backslash */) {
        escaped = true;
        hasToken = true;
      } else if (quote === code) {
        quote = undefined;
      } else if (quote === undefined && (code === 39 /* single quote */ || code === 34) /* double quote */) {
        quote = code;
        hasToken = true;
      } else if (quote === undefined && WHITESPACE.has(code)) {
        if (hasToken) {
          args.push(current);
          current = '';
          hasToken = false;
        }
      } else {
        current += text[index];
        hasToken = true;
      }
    }

    if (hasToken) {
      args.push(current);
    }
    return args;
  }

  /** Spawn a package command */
  static spawnPackageCommand(cmd: string, args: string[], config: SpawnOptions = {}): ChildProcess {
    const packageName = PACKAGE_COMMAND_MAP[cmd] ?? cmd;
    return spawn(process.argv0, [RuntimeIndex.resolvePackageCommand(packageName, cmd), ...args], config);
  }

  static async #findWindowsProcesses(): Promise<{ processId: number; commandLine: string }[]> {
    const command =
      "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress";
    const { valid, stdout } = await this.getResult(
      spawn('powershell', ['-NoProfile', '-Command', command], { stdio: ['ignore', 'pipe', 'ignore'] }),
      { catch: true }
    );
    if (!valid || !stdout.trim()) {
      return [];
    }
    return [JSONUtil.fromUTF8<{ ProcessId?: number; CommandLine?: string } | { ProcessId?: number; CommandLine?: string }[]>(stdout)]
      .flat()
      .filter(
        (item): item is { ProcessId: number; CommandLine: string } =>
          typeof item?.ProcessId === 'number' && typeof item?.CommandLine === 'string'
      )
      .map(item => ({ processId: item.ProcessId, commandLine: item.CommandLine }));
  }

  static async #findPosixProcesses(): Promise<{ processId: number; commandLine: string }[]> {
    const { valid, stdout } = await this.getResult(spawn('ps', ['-ax', '-o', 'pid=,command='], { stdio: ['ignore', 'pipe', 'ignore'] }), {
      catch: true
    });
    if (!valid || !stdout.trim()) {
      return [];
    }
    return stdout
      .split(/\r?\n/)
      .map(line => line.trim().match(/^(\d+)\s+(.*)$/))
      .filter((match): match is RegExpMatchArray => !!match)
      .map(match => ({ processId: +match[1], commandLine: match[2] }));
  }

  /**
   * Find running OS processes, optionally filtered by a matcher predicate
   */
  static async findProcesses(
    matcher?: (commandLine: string, processId: number) => boolean
  ): Promise<{ processId: number; commandLine: string }[]> {
    try {
      const entries = await (process.platform === 'win32' ? this.#findWindowsProcesses() : this.#findPosixProcesses());
      return matcher ? entries.filter(entry => matcher(entry.commandLine, entry.processId)) : entries;
    } catch {
      return [];
    }
  }

  /**
   * Terminate a process by ID, escalating from SIGTERM to SIGKILL if it does not exit in time
   */
  static async killProcess(processId: number, timeoutMilliseconds = 2000): Promise<void> {
    const alive = (): boolean => {
      try {
        process.kill(processId, 0);
        return true;
      } catch (error) {
        return (error as NodeJS.ErrnoException)?.code === 'EPERM';
      }
    };
    const sendSignal = (signal: NodeJS.Signals): void => {
      try {
        process.kill(processId, signal);
      } catch {}
    };

    const pollIntervalMilliseconds = 50;
    const deadline = Date.now() + timeoutMilliseconds;
    sendSignal('SIGTERM');
    while (Date.now() < deadline && alive()) {
      await timers.setTimeout(pollIntervalMilliseconds);
    }
    if (alive()) {
      sendSignal('SIGKILL');
    }
  }
}
