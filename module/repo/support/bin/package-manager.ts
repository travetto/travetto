import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

import { CliModuleUtil } from '@travetto/cli';
import { type IndexedModule, type Package, PackageUtil } from '@travetto/manifest';
import { ExecUtil, type ExecutionResult, JSONUtil, Runtime } from '@travetto/runtime';
import { TerminalUtil } from '@travetto/terminal';

export type SemverLevel = 'minor' | 'patch' | 'major' | 'prerelease' | 'premajor' | 'preminor' | 'prepatch';

/* cspell:words EOTP EPUBLISHCONFLICT ENEEDAUTH */

/**
 * Utilities for working with package managers
 */
export class PackageManager {
  /**
   * Check if npm login is needed
   */
  static async needsLogin(): Promise<boolean> {
    const result = await ExecUtil.getResult(spawn('npm', ['whoami']), { catch: true });
    return !result.valid;
  }

  /**
   * Check if OTP is needed for publishing
   */
  static async needsOtp(): Promise<boolean> {
    try {
      const result = await ExecUtil.getResult(spawn('npm', ['profile', 'get', '--json']), { catch: true });
      if (result.valid) {
        const info = JSONUtil.fromUTF8<{ tfa?: { mode?: string } }>(result.stdout);
        return !!info?.tfa?.mode;
      }
    } catch {
      // Ignore errors checking for OTP profile
    }
    return false;
  }

  /**
   * Request an OTP token if required
   */
  static async requestOtp(): Promise<string | undefined> {
    if (TerminalUtil.isInteractive()) {
      console.log(
        [
          'Enter an OTP token to publish with one-time password authentication,',
          'or leave blank to authenticate via your package manager (e.g., browser/web MFA).'
        ].join(' ')
      );
      return (await TerminalUtil.prompt('Enter OTP token (optional): ')).trim() || undefined;
    }
  }

  /**
   * Classify publish error from execution result
   */
  static classifyPublishError(result: ExecutionResult): string {
    const errorText = ExecUtil.toString(result, 'any');
    if (/EOTP|one-time password|two-factor|OTP/i.test(errorText)) {
      return 'Two-factor authentication (OTP) failed or was missing.';
    }
    if (/EPUBLISHCONFLICT|E403(.){,100}previously published|cannot publish over/i.test(errorText)) {
      return 'Version conflict: This version has already been published to the registry.';
    }
    if (/ENEEDAUTH|E401|login|unauthorized/i.test(errorText)) {
      return 'Authentication failed: Please log in or check your registry credentials.';
    }
    if (/E403|permission|not allowed/i.test(errorText)) {
      return 'Permission denied: You do not have access to publish this package.';
    }

    return errorText || 'Unknown publishing error.';
  }

  /**
   * Is a module already published
   */
  static isPublished(module: IndexedModule): ChildProcess {
    const modulePackage = PackageUtil.readPackage(module.sourcePath, true);
    let args: string[];
    switch (Runtime.workspace.manager) {
      case 'npm':
      case 'yarn':
      case 'pnpm':
        args = ['info', `${modulePackage.name}@${modulePackage.version}`, '--json'];
        break;
    }
    return spawn(Runtime.workspace.manager, args, { cwd: module.sourceFolder });
  }

  /**
   * Validate published result
   */
  static validatePublishedResult(result: ExecutionResult): boolean {
    const stdout = ExecUtil.toString(result, 'stdout');
    const stderr = ExecUtil.toString(result, 'stderr') || stdout;

    if (!result.valid && !/E404|NOT_FOUND/i.test(stderr)) {
      throw new Error(stderr);
    }

    type PackageInfo = { dist?: { integrity?: string } };
    let parsed = JSONUtil.fromUTF8<PackageInfo | { data: PackageInfo }>(stdout || '{}');
    if ('data' in parsed) {
      // Yarn support
      parsed = parsed.data;
    }
    return parsed.dist?.integrity !== undefined;
  }

  /**
   * Setting the version
   */
  static version(modules: IndexedModule[], level: SemverLevel, preid?: string): ChildProcess {
    let args: string[];
    switch (Runtime.workspace.manager) {
      case 'npm':
      case 'yarn': {
        const moduleArgs = modules.flatMap(module => ['-w', module.sourceFolder]);
        args = ['version', '--no-workspaces-update', level, ...(preid ? ['--preid', preid] : []), ...moduleArgs];
        break;
      }
      case 'pnpm': {
        const moduleArgs = modules.flatMap(module => ['--filter', module.name]);
        args = ['version', '-r', '--no-git-tag-version', '--no-git-checks', level, ...(preid ? ['--preid', preid] : []), ...moduleArgs];
        break;
      }
    }
    return spawn(Runtime.workspace.manager, args, { cwd: Runtime.workspace.path, stdio: 'inherit' });
  }

  /**
   * Dry-run packaging
   */
  static dryRunPackaging(module: IndexedModule): ChildProcess {
    let args: string[];
    switch (Runtime.workspace.manager) {
      case 'npm':
      case 'pnpm':
        args = ['pack', '--dry-run', '--json'];
        break;
      case 'yarn':
        args = ['pack', '--dry-run'];
        break;
    }
    return spawn(Runtime.workspace.manager, args, { cwd: module.sourcePath });
  }

  /**
   * Parse packed file paths from dry-run packaging output
   */
  static parsePackedFiles(result: ExecutionResult): string[] {
    if (!result.valid) {
      throw new Error(ExecUtil.toString(result, 'any') || 'Dry-run packaging failed');
    }
    const stdout = ExecUtil.toString(result, 'stdout').trim();
    if (Runtime.workspace.manager === 'npm' || Runtime.workspace.manager === 'pnpm') {
      type PackEntry = { files?: { path: string }[] };
      const parsed = JSONUtil.fromUTF8<PackEntry | PackEntry[]>(stdout || '[]');
      const entry = Array.isArray(parsed) ? parsed[0] : parsed;
      return entry?.files?.map(file => file.path) ?? [];
    }
    return stdout
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(line => !!line);
  }

  /**
   * Validate packed tarball contents for a workspace module
   */
  static async validatePackedTarball(module: IndexedModule, result?: ExecutionResult): Promise<string[]> {
    const executionResult = result ?? (await ExecUtil.getResult(this.dryRunPackaging(module), { catch: true }));
    const packedFiles = this.parsePackedFiles(executionResult);
    const packedSet = new Set(packedFiles);
    const errors: string[] = [];

    const jsFiles = packedFiles.filter(file => file.startsWith('dist/') && file.endsWith('.js'));
    if (jsFiles.length === 0) {
      errors.push('Missing compiled dist/*.js files');
    }

    for (const jsFile of jsFiles) {
      const basePath = jsFile.slice(0, -3);
      const declarationFile = `${basePath}.d.ts`;
      const sourceMapFile = `${basePath}.js.map`;
      if (!packedSet.has(declarationFile)) {
        errors.push(`Missing declaration file ${declarationFile}`);
      }
      if (!packedSet.has(sourceMapFile)) {
        errors.push(`Missing source map file ${sourceMapFile}`);
      } else {
        const rawMap = await fs.readFile(path.resolve(module.sourcePath, sourceMapFile), 'utf8').catch(() => '');
        const parsedMap = rawMap ? JSONUtil.fromUTF8<{ sourcesContent?: unknown[] }>(rawMap) : undefined;
        if (!Array.isArray(parsedMap?.sourcesContent) || parsedMap.sourcesContent.length === 0) {
          errors.push(`Source map ${sourceMapFile} is missing inlineSources (sourcesContent)`);
        }
      }
    }

    const forbiddenFiles = packedFiles.filter(file => file.startsWith('src/') || file.startsWith('test/') || file.endsWith('.d.ts.map'));
    if (forbiddenFiles.length > 0) {
      errors.push(`Contains forbidden files: ${forbiddenFiles.slice(0, 5).join(', ')}`);
    }

    if (errors.length > 0) {
      throw new Error(errors.join('; '));
    }

    return packedFiles;
  }

  /**
   * Publish a module
   */
  static publish(module: IndexedModule, dryRun: boolean | undefined, otp?: string, inheritStdio = false): ChildProcess {
    if (dryRun) {
      return this.dryRunPackaging(module);
    }

    const modulePackage = PackageUtil.readPackage(module.sourcePath, true);
    const versionTag = modulePackage.version.match(/^.*-(rc|alpha|beta|next)[.]\d+/)?.[1] ?? 'latest';
    let args: string[];
    switch (Runtime.workspace.manager) {
      case 'npm':
      case 'yarn':
        args = ['publish', '--tag', versionTag, '--access', 'public', ...(otp ? ['--otp', otp] : [])];
        break;
      case 'pnpm':
        args = ['publish', '--tag', versionTag, '--access', 'public', '--no-git-checks', ...(otp ? ['--otp', otp] : [])];
        break;
    }
    return spawn(Runtime.workspace.manager, args, {
      cwd: module.sourcePath,
      ...(inheritStdio ? { stdio: 'inherit' as const } : {})
    });
  }

  /**
   * Write package
   */
  static async writePackageIfChanged(modulePath: string, pkg: Package): Promise<void> {
    const final = JSONUtil.toUTF8Pretty(pkg);
    const target = path.resolve(modulePath, 'package.json');
    const current = (await fs.readFile(target, 'utf8').catch(() => '')).trim();
    if (final !== current) {
      await fs.writeFile(target, `${final}\n`, 'utf8');
    }
  }

  /**
   * Synchronize all workspace modules to have the correct versions from the current packages
   */
  static async synchronizeVersions(): Promise<Record<string, string>> {
    const versions: Record<string, string> = {};
    const folders = (await CliModuleUtil.findModules('workspace')).map(module => module.sourcePath);
    const packages = folders.map(folder => {
      const pkg = PackageUtil.readPackage(folder, true);
      versions[pkg.name] = `^${pkg.version}`;
      return { folder, pkg };
    });

    for (const { pkg } of packages) {
      for (const group of [pkg.dependencies ?? {}, pkg.devDependencies ?? {}, pkg.optionalDependencies ?? {}, pkg.peerDependencies ?? {}]) {
        for (const [module, ver] of Object.entries(versions)) {
          if (module in group && /^[\^~]?\d/.test(group[module])) {
            group[module] = ver;
          }
        }
      }
    }

    for (const { folder, pkg } of packages) {
      await this.writePackageIfChanged(folder, pkg);
    }

    return versions;
  }
}
