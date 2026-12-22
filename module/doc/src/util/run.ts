import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import util from 'node:util';

import { type Package, PackageUtil } from '@travetto/manifest';
import { Env, ExecUtil, Runtime, RuntimeIndex } from '@travetto/runtime';

import type { RunConfig } from './types.ts';

export const COMMON_DATE = new Date('2029-03-14T00:00:00.000-0400').getTime();

class DocState {
  baseline = COMMON_DATE;
  _s = 37;
  ids: Record<string, string> = {};

  rng(): number {
    this._s = Math.sin(this._s) * 10000;
    return this._s - Math.floor(this._s);
  }

  getDate(d: string): string {
    this.baseline += this.rng() * 1000;
    return new Date(this.baseline).toISOString();
  }

  getId(id: string): string {
    if (!this.ids[id]) {
      this.ids[id] = ' '
        .repeat(id.length)
        .split('')
        .map(_ => Math.trunc(this.rng() * 16).toString(16))
        .join('');
    }
    return this.ids[id];
  }
}

/**
 * Utils for running commands within a doc
 */
export class DocRunUtil {
  static #docState = new DocState();

  /** Build working directory from config */
  static workingDirectory(config: RunConfig): string {
    return path.resolve(
      config.module
        ? (RuntimeIndex.getModule(config.module)?.sourcePath ?? PackageUtil.resolvePackagePath(config.module, Runtime.mainSourcePath))
        : Runtime.mainSourcePath
    );
  }

  /**
   * Create an ephemeral standalone workspace in the OS temp directory (linked to workspace node_modules)
   * that is automatically cleaned up on process exit.
   */
  static async createTemporaryWorkspace(packageConfig: Partial<Package>): Promise<string> {
    const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'trv-doc-workspace-'));
    process.once('exit', () => rmSync(temporaryDirectory, { recursive: true, force: true }));

    await fs.writeFile(
      path.join(temporaryDirectory, 'package.json'),
      JSON.stringify({ type: 'module', ...packageConfig }, null, 2),
      'utf8'
    );
    await fs.symlink(
      path.resolve(Runtime.workspace.path, 'node_modules'),
      path.join(temporaryDirectory, 'node_modules'),
      process.platform === 'win32' ? 'junction' : 'dir'
    );

    return temporaryDirectory;
  }

  /**
   * Clean run output
   */
  static cleanRunOutput(text: string, config: RunConfig): string {
    const rootPath = this.workingDirectory(config);
    text = util
      .stripVTControlCharacters(text.trim())
      .replaceAll(rootPath, '.')
      .replaceAll(os.tmpdir(), '/tmp')
      .replaceAll(Runtime.workspace.path, '<workspace-root>')
      .replace(/[/]tmp[/][a-z_A-Z0-9/-]+/g, '/tmp/<temp-folder>')
      .replace(/^(\s*framework:\s*')(\d+[.]\d+)[^']*('[,]?\s*)$/gm, (_, pre, ver, post) => `${pre}${ver}.x${post}`)
      .replace(/^(\s*nodeVersion:\s*'v)(\d+)[^']*('[,]?\s*)$/gm, (_, pre, ver, post) => `${pre}${ver}.x.x${post}`)
      .replace(/^(.{1,4})?Compiling[.]*/, '') // Compiling message, remove
      .replace(/[A-Za-z0-9_./\\-]+\/travetto\/module\//g, '@travetto/')
      .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}([.]\d{3})?Z?/g, this.#docState.getDate.bind(this.#docState))
      .replace(/\b[0-9a-f]{4}[0-9a-f-]{8,40}\b/gi, this.#docState.getId.bind(this.#docState))
      .replace(/127\.0\.0\.1:\d+/g, '127.0.0.1:25539')
      .replace(/pid=\d+/g, 'pid=000000')
      .replace(/(\d+[.]\d+[.]\d+)-(alpha|rc)[.]\d+/g, (all, value) => value);
    if (config.filter || config.rewrite) {
      text = text
        .split(/\n/g)
        .filter(line => config.filter?.(line) ?? true)
        .map(line => config.rewrite?.(line) ?? line)
        .join('\n');
    }
    return text;
  }

  /**
   * Run command synchronously and return output
   */
  static async run(cmd: string, args: string[], config: RunConfig = {}): Promise<string> {
    let final: string;
    try {
      const spawnCommand = config.spawn ?? (cmd === 'trv' || cmd === 'trvc' ? ExecUtil.spawnPackageCommand.bind(ExecUtil) : spawn);
      const subProcess = spawnCommand(cmd, args, {
        ...config,
        cwd: config.workingDirectory ? path.resolve(this.workingDirectory(config), config.workingDirectory) : this.workingDirectory(config),
        env: {
          ...process.env,
          ...Env.DEBUG.export(false),
          ...Env.TRV_CLI_IPC.export(undefined),
          ...Env.TRV_MANIFEST.export(''),
          ...Env.TRV_LOG_LEVEL.export('info'),
          ...Env.TRV_ROLE.export(undefined),
          ...Env.TRV_MODULE.export(config.module ?? ''),
          ...config.env
        }
      });

      const result = await ExecUtil.getResult(subProcess, { catch: true });
      if (!result.valid) {
        throw new Error(result.message || result.stderr || 'Execution failed');
      }
      final = util.stripVTControlCharacters(result.stdout).trim() || util.stripVTControlCharacters(result.stderr).trim();
    } catch (error) {
      if (error instanceof Error) {
        final = error.message;
      } else {
        throw error;
      }
    }

    return this.cleanRunOutput(final, config);
  }
}
