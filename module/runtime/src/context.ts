import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { type ManifestContext, type ManifestIndex, ManifestExtensionUtil, ManifestModuleUtil, ManifestUtil } from '@travetto/manifest';

import { Env, type Role } from './env.ts';
import { JSONUtil } from './json.ts';
import { RuntimeIndex } from './manifest-index.ts';

/** Constrained version of {@type ManifestContext} */
class $Runtime {
  #idx: ManifestIndex;
  #resourceOverrides?: Record<string, string>;

  constructor(idx: ManifestIndex, resourceOverrides?: Record<string, string>) {
    this.#idx = idx;
    this.#resourceOverrides = resourceOverrides;
  }

  get #moduleAliases(): Record<string, string> {
    return {
      '@': this.#idx.mainModule.sourcePath,
      '@@': this.#idx.manifest.workspace.path
    };
  }

  /** The role we are running as */
  get role(): Role {
    return (Env.TRV_ROLE.value as Role) ?? 'std';
  }

  /** Are we in production mode */
  get production(): boolean {
    return process.env.NODE_ENV === 'production';
  }

  /** Are we in development mode */
  get localDevelopment(): boolean {
    return !this.production && this.role === 'std';
  }

  /** Get debug value */
  get debug(): false | string {
    return Env.DEBUG.isFalse ? false : Env.DEBUG.value || false;
  }

  /** Manifest main */
  get main(): ManifestContext['main'] {
    return this.#idx.manifest.main;
  }

  /** Manifest workspace */
  get workspace(): ManifestContext['workspace'] {
    return this.#idx.manifest.workspace;
  }

  /** Are we running from a mono-root? */
  get monoRoot(): boolean {
    return !!this.workspace.mono && !this.main.folder;
  }

  /** Main source path */
  get mainSourcePath(): string {
    return this.#idx.mainModule.sourcePath;
  }

  /** Produce a workspace relative path */
  workspaceRelative(...parts: string[]): string {
    return path.resolve(this.workspace.path, ...parts);
  }

  /** Strip off the workspace path from a file */
  stripWorkspacePath(full: string): string {
    return full === this.workspace.path ? '' : full.replace(`${this.workspace.path}/`, '');
  }

  /** Produce a workspace path for tooling, with '@' being replaced by node_module/name folder */
  toolPath(...parts: string[]): string {
    parts = parts.flatMap(part => (part === '@' ? ['node_modules', this.#idx.manifest.main.name] : [part]));
    return path.resolve(this.workspace.path, this.#idx.manifest.build.toolFolder, ...parts);
  }

  /** Resolve single module path */
  modulePath(modulePath: string, overrides?: Record<string, string>): string {
    const combined = { ...this.#resourceOverrides, ...overrides };
    const [base, sub] = (combined[modulePath] ?? modulePath)
      .replace(/^([^#]*)(#|$)/g, (_, module, relativePath) => `${this.#moduleAliases[module] ?? module}${relativePath}`)
      .split('#');
    return path.resolve(this.#idx.getModule(base)?.sourcePath ?? base, sub ?? '.');
  }

  /** Resolve resource paths */
  resourcePaths(paths: string[] = []): string[] {
    return [
      ...new Set([...paths, ...(Env.TRV_RESOURCES.list ?? []), '@#resources', '@@#resources'].map(module => this.modulePath(module)))
    ];
  }

  /** Import from a given path */
  async importFrom<T = unknown>(location?: string): Promise<T> {
    const file = path.resolve(this.#idx.mainModule.sourcePath, location!);
    if (await fs.stat(file, { throwIfNoEntry: false })) {
      location = this.#idx.getFromSource(file)?.import;
    }

    if (!location) {
      throw new Error(`Unable to find ${location}, not in the manifest`);
    } else if (location.endsWith('.json')) {
      location = this.#idx.getFromImport(location)?.sourceFilePath ?? location;
      return fs.readFile(location).then(JSONUtil.fromBinaryArray<T>);
    }

    const fileType = ManifestModuleUtil.getFileType(location);
    if (fileType === 'ts' || fileType === 'js') {
      location = ManifestExtensionUtil.withExtension(location, 'output');
    } else if (!location.startsWith('@') || /[/].*?[/]/.test(location)) {
      location = `${location}.js`;
    }

    const dynamicImport = <R = T>(id: string): Promise<R> =>
      (globalThis as { __trv_imp?: <V>(target: string) => Promise<V> }).__trv_imp?.(id) ?? import(id);

    const entry = this.#idx.getFromImport(location);
    if (entry) {
      try {
        return await dynamicImport(location);
      } catch {
        return import(pathToFileURL(entry.outputFilePath).href);
      }
    }
    if (this.workspace.mono && location.startsWith(`${this.workspace.name}/`)) {
      const workspaceOutputUrl = await this.#resolveWorkspaceRootImport(location);
      if (workspaceOutputUrl) {
        return import(workspaceOutputUrl);
      }
    }
    return dynamicImport(location);
  }

  async #resolveWorkspaceRootImport(location: string): Promise<string | undefined> {
    /**
     * In a monorepo, the workspace root is not symlinked into node_modules and is omitted from per-module manifests;
     * resolve <workspace.name>/... imports from submodules (e.g., workspace-level doc hooks) against the root output folder.
     */
    const rootManifest = ManifestUtil.readManifestSync(ManifestUtil.getManifestLocation(this.#idx.manifest));
    const rootOutputFolder = rootManifest.modules[this.workspace.name]?.outputFolder;
    if (!rootOutputFolder) {
      return undefined;
    }
    const workspaceOutput = path.resolve(this.workspace.path, rootOutputFolder, location.slice(this.workspace.name.length + 1));
    return (await fs.stat(workspaceOutput, { throwIfNoEntry: false })) ? pathToFileURL(workspaceOutput).href : undefined;
  }

  /** Get an install command for a given npm module */
  getInstallCommand(pkg: string, production?: boolean): string {
    if (production === undefined) {
      const module = RuntimeIndex.getModule(pkg);
      if (module !== undefined) {
        production = module.production;
      }
    }
    switch (this.workspace.manager) {
      case 'npm':
        return `npm install ${production ? '' : '--save-dev '}${pkg}`;
      case 'yarn':
        return `yarn add ${production ? '' : '--dev '}${pkg}`;
      case 'pnpm':
        return `pnpm add ${production ? '' : '--dev '}${pkg}`;
    }
  }
}

export const Runtime = new $Runtime(RuntimeIndex, Env.TRV_RESOURCE_OVERRIDES.object);
