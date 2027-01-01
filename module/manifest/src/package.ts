import { execSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';

import { DEFAULT_OUTPUT_FOLDER } from './context.ts';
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
  static #outputFolders: Record<string, string> = {};

  /**
   * Resolve and cache the module-relative output folder for a file or directory from its nearest tsconfig.json
   */
  static getOutputFolderForFile(file: string): string {
    const start = statSync(file, { throwIfNoEntry: false })?.isDirectory() ? file : path.dirname(file);
    const key = path.toPosix(start);
    if (key.includes('/node_modules/')) {
      return DEFAULT_OUTPUT_FOLDER;
    }
    if (key in this.#outputFolders) {
      return this.#outputFolders[key];
    }
    const visited: string[] = [];
    let current = key;
    let outDir = DEFAULT_OUTPUT_FOLDER;
    while (true) {
      if (current in this.#outputFolders) {
        outDir = this.#outputFolders[current];
        break;
      }
      visited.push(current);
      const tsconfigFile = path.resolve(current, 'tsconfig.json');
      if (existsSync(tsconfigFile)) {
        try {
          const parsed = ManifestFileUtil.readAsJsonSync<{ compilerOptions?: { outDir?: string } }>(tsconfigFile);
          const rawOutDir = parsed.compilerOptions?.outDir;
          if (rawOutDir) {
            outDir = path.toPosix(path.relative(current, path.resolve(current, rawOutDir))) || DEFAULT_OUTPUT_FOLDER;
          }
        } catch {
          // Fall back to DEFAULT_OUTPUT_FOLDER if tsconfig.json cannot be parsed
        }
        break;
      }
      if (existsSync(path.resolve(current, 'package.json'))) {
        break;
      }
      const parent = path.dirname(current);
      if (parent === current) {
        break;
      }
      current = parent;
    }
    for (const directory of visited) {
      this.#outputFolders[directory] = outDir;
    }
    return outDir;
  }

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
    this.#outputFolders = {};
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
        args = ['workspaces', 'list', '--json'];
        break;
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
    }).trim();

    const raw = text.includes('\n{') ? `[${text.replace(/(\r?\n)+/g, ',')}]` : text;
    type WorkspaceEntry = { name: string; path?: string; location?: string };
    const out: Partial<WorkspaceEntry>[] | Partial<WorkspaceEntry>[][] = [JSON.parse(raw)];
    return out
      .flat()
      .filter((item): item is WorkspaceEntry => !!item.name && !!(item.path ?? item.location))
      .map(item => ({ name: item.name, path: path.resolve(ctx.workspace.path, (item.path ?? item.location)!) }))
      .filter(item => item.path !== ctx.workspace.path);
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
