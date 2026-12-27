import { execSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';

import { ManifestFileUtil } from './file.ts';
import { path } from './path.ts';
import type { ManifestContext } from './types/context.ts';
import { PACKAGE_MANAGERS, type Package, PackagePathSymbol, type PackageWorkspaceEntry } from './types/package.ts';

/**
 * Utilities for querying, traversing and reading package.json files.
 */
export class PackageUtil {
  static #resolvers: Record<string, (imp: string) => string> = {};
  static #cache: Record<string, Package> = {};
  static #workspaces: Record<string, PackageWorkspaceEntry[]> = {};

  /**
   * Resolve import given a manifest context
   */
  static resolveImport(imp: string, root?: string): string {
    const loc = path.resolve(root ?? '.', 'package.json');
    return (this.#resolvers[loc] ??= createRequire(loc).resolve.bind(null))(imp);
  }

  /**
   * Resolve version path, if file: url
   */
  static resolveVersionPath(root: Package, ver: string): string | undefined {
    if (ver.startsWith('file:')) {
      const resolved = path.resolve(this.getPackagePath(root), ver.replace('file:', ''));
      if (existsSync(resolved) && statSync(resolved).isDirectory()) {
        return resolved;
      }
    }
    return undefined;
  }

  /**
   * Find package.json folder for a given dependency
   */
  static resolvePackagePath(name: string, root?: string): string {
    try {
      return path.dirname(this.resolveImport(`${name}/package.json`, root));
    } catch {
      try {
        const resolved = path.toPosix(this.resolveImport(name, root));
        const marker = `/node_modules/${name}/`;
        const markerIndex = resolved.lastIndexOf(marker);
        return markerIndex >= 0 ? resolved.slice(0, markerIndex + marker.length - 1) : path.join(resolved.split(name)[0], name);
      } catch {
        // When import lookup fails
        let folder = root ?? process.cwd();
        let previous = '';
        while (folder !== previous) {
          const pkg = path.resolve(folder, 'node_modules', name, 'package.json');
          if (existsSync(pkg)) {
            return path.dirname(pkg);
          }
          previous = folder;
          folder = path.dirname(folder);
        }
      }
    }
    throw new Error(`Unable to resolve: ${name}`);
  }

  /**
   * Read a package.json from a given folder
   */
  static readPackage(modulePath: string, forceRead = false): Package {
    if (forceRead) {
      delete this.#cache[modulePath];
    }
    const nodePackage = (this.#cache[modulePath] ??= ManifestFileUtil.readAsJsonSync(
      modulePath.endsWith('.json') ? modulePath : path.resolve(modulePath, 'package.json')
    ));

    nodePackage.name ??= 'untitled'; // If a package.json (root-only) is missing a name, allows for execution

    nodePackage[PackagePathSymbol] = modulePath;
    return nodePackage;
  }

  /**
   * Resolve a package's runtime entrypoint target from an export value
   */
  static #extractExportTarget(value: string | Record<string, string> | undefined): string | undefined {
    if (typeof value === 'string') {
      return value;
    }
    if (!value || typeof value !== 'object') {
      return undefined;
    }
    for (const condition of ['import', 'default', 'node']) {
      const candidate = value[condition];
      if (typeof candidate === 'string' && !/[.]d[.][cm]?ts$/.test(candidate)) {
        return candidate;
      }
    }
    for (const candidate of Object.values(value)) {
      if (typeof candidate === 'string' && !/[.]d[.][cm]?ts$/.test(candidate)) {
        return candidate;
      }
    }
    return undefined;
  }

  /**
   * Normalize a declared package entrypoint path relative to the module root,
   * stripping any leading "./" and matching outputFolder prefix (e.g. "dist/").
   */
  static #normalizeEntryPoint(target: string, outputFolder?: string): string | undefined {
    if (target.includes('*')) {
      return undefined;
    }
    let normalized = path.toPosix(target).replace(/^[.]\//, '');
    const outputPrefix = outputFolder ? `${path.toPosix(outputFolder).replace(/^[.]\/|\/+$/g, '')}/` : undefined;
    if (outputPrefix && outputPrefix !== '/' && normalized.startsWith(outputPrefix)) {
      normalized = normalized.slice(outputPrefix.length);
    }
    return normalized && !normalized.startsWith('../') ? normalized : undefined;
  }

  /**
   * Resolve declared package entrypoints (subpath -> normalized relative path) from package.json
   */
  static resolveEntryPoints(pkg: Package, outputFolder?: string): Record<string, string> | undefined {
    const entryPoints: Record<string, string> = {};

    if (typeof pkg.exports === 'string') {
      const target = this.#normalizeEntryPoint(pkg.exports, outputFolder);
      if (target) {
        entryPoints['.'] = target;
      }
    } else if (pkg.exports && typeof pkg.exports === 'object') {
      const entries = Object.entries(pkg.exports);
      const isSubpathMap = entries.some(([key]) => key === '.' || key.startsWith('./'));
      if (isSubpathMap) {
        for (const [subpath, value] of entries) {
          if (subpath === './package.json' || subpath.includes('*')) {
            continue;
          }
          const rawTarget = this.#extractExportTarget(value);
          const target = rawTarget ? this.#normalizeEntryPoint(rawTarget, outputFolder) : undefined;
          if (target) {
            entryPoints[subpath] = target;
          }
        }
      } else {
        const rawTarget = this.#extractExportTarget(pkg.exports as Record<string, string>);
        const target = rawTarget ? this.#normalizeEntryPoint(rawTarget, outputFolder) : undefined;
        if (target) {
          entryPoints['.'] = target;
        }
      }
    }

    if (!entryPoints['.'] && typeof pkg.main === 'string') {
      const target = this.#normalizeEntryPoint(pkg.main, outputFolder);
      if (target) {
        entryPoints['.'] = target;
      }
    }

    return Object.keys(entryPoints).length > 0 ? entryPoints : undefined;
  }

  /**
   * Get the package path
   */
  static getPackagePath(pkg: Package): string {
    return pkg[PackagePathSymbol]!;
  }

  /**
   * Clear all package caches
   */
  static clearCache(): void {
    this.#resolvers = {};
    this.#cache = {};
    this.#workspaces = {};
  }

  static #readCachedWorkspaces(ctx: Pick<ManifestContext, 'workspace'>): PackageWorkspaceEntry[] | undefined {
    const rootPath = ctx.workspace.path;
    const cache = path.resolve(rootPath, '.trv', 'workspaces.json');
    try {
      const cacheStats = statSync(cache);
      const workspaceFileName = PACKAGE_MANAGERS.find(item => item.type === ctx.workspace.manager)?.workspaceFile;
      const workspaceFile = workspaceFileName ? path.resolve(rootPath, workspaceFileName) : undefined;
      const latestSourceMtime = Math.max(
        statSync(path.resolve(rootPath, 'package.json')).mtimeMs,
        workspaceFile && existsSync(workspaceFile) ? statSync(workspaceFile).mtimeMs : 0
      );
      if (latestSourceMtime > cacheStats.mtimeMs) {
        delete this.#workspaces[rootPath];
        return undefined;
      }
      return (this.#workspaces[rootPath] ??= ManifestFileUtil.readAsJsonSync(cache));
    } catch {
      return undefined;
    }
  }

  /**
   * Query workspace entries directly from the active package manager
   */
  static queryWorkspaces(ctx: Pick<ManifestContext, 'workspace'>): PackageWorkspaceEntry[] {
    let args: string[];
    switch (ctx.workspace.manager) {
      case 'yarn':
      case 'npm':
        args = ['query', '.workspace'];
        break;
      case 'pnpm':
        args = ['ls', '-r', '--depth', '-1', '--json'];
        break;
    }

    const env = { PATH: process.env.PATH, NODE_PATH: process.env.NODE_PATH };
    const text = execSync(`${ctx.workspace.manager} ${args.join(' ')}`, {
      cwd: ctx.workspace.path,
      encoding: 'utf8',
      env,
      stdio: ['pipe', 'pipe']
    });
    const out: PackageWorkspaceEntry[] = JSON.parse(text.trim());
    return out
      .map(item => ({ name: item.name, path: path.resolve(item.path) }))
      .filter(item => !!item.name && item.path !== ctx.workspace.path);
  }

  /**
   * Find workspace values synchronously from cache or package manager without writing cache
   */
  static resolveWorkspacesSync(ctx: Pick<ManifestContext, 'workspace'>): PackageWorkspaceEntry[] {
    return this.#readCachedWorkspaces(ctx) ?? (this.#workspaces[ctx.workspace.path] ??= this.queryWorkspaces(ctx));
  }

  /**
   * Find workspace values from rootPath
   */
  static async resolveWorkspaces(ctx: Pick<ManifestContext, 'workspace'>): Promise<PackageWorkspaceEntry[]> {
    const cached = this.#readCachedWorkspaces(ctx);
    if (cached) {
      return cached;
    }
    const rootPath = ctx.workspace.path;
    const filtered = (this.#workspaces[rootPath] ??= this.queryWorkspaces(ctx));
    const cache = path.resolve(rootPath, '.trv', 'workspaces.json');
    await ManifestFileUtil.bufferedFileWrite(cache, JSON.stringify(filtered));
    return filtered;
  }
}
