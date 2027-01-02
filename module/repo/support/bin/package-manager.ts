import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

import { CliModuleUtil } from '@travetto/cli';
import { type IndexedModule, ManifestExtensionUtil, ManifestModuleUtil, type Package, PackageUtil } from '@travetto/manifest';
import { ExecUtil, type ExecutionResult, JSONUtil, Runtime } from '@travetto/runtime';

export type SemverLevel = 'minor' | 'patch' | 'major' | 'prerelease' | 'premajor' | 'preminor' | 'prepatch';

/* cspell:words EOTP EPUBLISHCONFLICT ENEEDAUTH */

const IMPORT_SPECIFIER_PATTERN =
  /(?:^[ \t]*(?:import|export)\s+(?:[^;\n]{0,200}\s+from\s+)?|(?:\bimport|\brequire|\bresolveImport)\s*\(\s*)['"]((?:@[a-z0-9-~][a-z0-9-._~]{0,100}\/)?[a-z0-9-~][a-z0-9-._~]{0,100}(?:\/[^'"\n]{0,200})?)['"]/gm;
const TYPE_ONLY_DEPENDENCY_PATTERN = /^@types\//;

const toPackageName = (specifier: string): string | undefined => {
  if (specifier.startsWith('.') || specifier.startsWith('node:') || specifier.startsWith('/') || /^[a-z]+:/i.test(specifier)) {
    return undefined;
  }
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
};

/**
 * Utilities for working with package managers
 */
export class PackageManager {
  /**
   * Ensure the user is authenticated with npm, running `npm login` interactively if needed
   */
  static async ensureLoggedIn(): Promise<void> {
    const check = await ExecUtil.getResult(spawn('npm', ['whoami']), { catch: true });
    if (check.valid) {
      return;
    }
    console.log('Not logged in to npm. Starting "npm login"...');
    const login = await ExecUtil.getResult(spawn('npm', ['login'], { stdio: 'inherit' }), { catch: true });
    if (!login.valid) {
      throw new Error('npm login failed or was cancelled.');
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
   * Cross-reference imports in packed dist JS/declaration files against declared package dependencies
   */
  static async validateDependencies(module: IndexedModule, modulePackage: Package, packedFiles: string[]): Promise<string[]> {
    const errors: string[] = [];
    const imported = new Set<string>();
    const filesToScan = packedFiles.filter(file => {
      if (!file.startsWith('dist/')) {
        return false;
      }
      const metadata = ManifestExtensionUtil.getExtensionMetadata(file);
      return metadata?.type === 'js' || (metadata?.isTypes && !metadata.isMap);
    });

    await Promise.all(
      filesToScan.map(async file => {
        const content = await fs.readFile(path.resolve(module.sourcePath, file), 'utf8').catch(() => '');
        for (const match of content.matchAll(IMPORT_SPECIFIER_PATTERN)) {
          const packageName = toPackageName(match[1]);
          if (packageName && packageName !== modulePackage.name) {
            imported.add(packageName);
          }
        }
      })
    );

    const declared = new Set([
      ...Object.keys(modulePackage.dependencies ?? {}),
      ...Object.keys(modulePackage.peerDependencies ?? {}),
      ...Object.keys(modulePackage.optionalDependencies ?? {})
    ]);
    for (const dependency of [...declared]) {
      if (TYPE_ONLY_DEPENDENCY_PATTERN.test(dependency)) {
        declared.add(dependency.replace(TYPE_ONLY_DEPENDENCY_PATTERN, ''));
      }
    }

    const missing = [...imported].filter(name => !declared.has(name)).toSorted();
    if (missing.length > 0) {
      errors.push(`Missing dependencies: ${missing.join(', ')}`);
    }

    const unused = Object.keys(modulePackage.dependencies ?? {})
      .filter(name => name !== 'tslib' && !TYPE_ONLY_DEPENDENCY_PATTERN.test(name) && !imported.has(name))
      .toSorted();
    if (unused.length > 0) {
      errors.push(`Unused dependencies: ${unused.join(', ')}`);
    }

    return errors;
  }

  /**
   * Validate packed tarball contents for a workspace module
   */
  static async validatePackedTarball(module: IndexedModule, result?: ExecutionResult): Promise<string[]> {
    const executionResult = result ?? (await ExecUtil.getResult(this.dryRunPackaging(module), { catch: true }));
    const packedFiles = this.parsePackedFiles(executionResult);
    const packedSet = new Set(packedFiles);
    const errors: string[] = [];

    const rawPackage = await fs.readFile(path.resolve(module.sourcePath, 'package.json'), 'utf8').catch(() => '');
    const modulePackage = rawPackage ? JSONUtil.fromUTF8<Package>(rawPackage) : undefined;
    if (modulePackage?.exports && modulePackage.exports['./package.json'] !== './package.json') {
      errors.push('package.json "exports" must expose "./package.json": "./package.json"');
    }

    const jsFiles = packedFiles.filter(file => file.startsWith('dist/') && ManifestModuleUtil.getFileType(file) === 'js');
    if (jsFiles.length === 0) {
      errors.push('Missing compiled dist/*.js files');
    }

    for (const jsFile of jsFiles) {
      const declarationFile = ManifestExtensionUtil.withExtension(jsFile, 'types');
      const sourceMapFile = ManifestExtensionUtil.withExtension(jsFile, 'outputMap');
      if (!packedSet.has(declarationFile)) {
        errors.push(`Missing declaration file ${declarationFile}`);
      }
      if (!packedSet.has(sourceMapFile)) {
        errors.push(`Missing source map file ${sourceMapFile}`);
      } else {
        const rawMap = await fs.readFile(path.resolve(module.sourcePath, sourceMapFile), 'utf8').catch(() => '');
        const parsedMap = rawMap ? JSONUtil.fromUTF8<{ sourceRoot?: string; sourcesContent?: unknown[] }>(rawMap) : undefined;
        if (!Array.isArray(parsedMap?.sourcesContent) || parsedMap.sourcesContent.length === 0) {
          errors.push(`Source map ${sourceMapFile} is missing inlineSources (sourcesContent)`);
        }
        if (parsedMap?.sourceRoot && path.isAbsolute(parsedMap.sourceRoot)) {
          errors.push(`Source map ${sourceMapFile} contains absolute sourceRoot ${parsedMap.sourceRoot}`);
        }
      }
    }

    const forbiddenFiles = packedFiles.filter(file => {
      const folder = ManifestModuleUtil.getFolderKeyOptional(file);
      const metadata = ManifestExtensionUtil.getExtensionMetadata(file);
      return folder === 'src' || folder === 'test' || folder === 'test/fixtures' || !!(metadata?.isTypes && metadata.isMap);
    });
    if (forbiddenFiles.length > 0) {
      errors.push(`Contains forbidden files: ${forbiddenFiles.slice(0, 5).join(', ')}`);
    }

    if (modulePackage) {
      errors.push(...(await this.validateDependencies(module, modulePackage, packedFiles)));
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
