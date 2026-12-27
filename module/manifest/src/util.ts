import { statSync } from 'node:fs';

import { getManifestContext } from './context.ts';
import { ManifestFileUtil } from './file.ts';
import { ManifestModuleUtil } from './module.ts';
import { PackageUtil } from './package.ts';
import { path } from './path.ts';
import type { ChangeEventType } from './types/common.ts';
import type { ManifestContext } from './types/context.ts';
import type { ManifestModule, ManifestRoot } from './types/manifest.ts';
import { PACKAGE_MANAGERS } from './types/package.ts';

const MANIFEST_FILE = 'manifest.json';
const EXTERNAL_CACHE_FILE = 'external-modules.json';

type ExternalModulesCache = {
  mtime: number;
  modules: Record<string, ManifestModule>;
};

const getMtime = (filePath: string): number => statSync(filePath, { throwIfNoEntry: false })?.mtimeMs ?? 0;

/**
 * Manifest utils
 */
export class ManifestUtil {
  static #getRootDependencyMtime(ctx: ManifestContext): number {
    const manager = PACKAGE_MANAGERS.find(item => item.type === ctx.workspace.manager);
    return Math.max(
      getMtime(path.resolve(ctx.workspace.path, 'package.json')),
      manager ? getMtime(path.resolve(ctx.workspace.path, manager.lock)) : 0,
      manager?.workspaceFile ? getMtime(path.resolve(ctx.workspace.path, manager.workspaceFile)) : 0
    );
  }

  static #getMaxPackageMtime(ctx: ManifestContext, manifest: ManifestRoot, rootDependencyMtime: number): number {
    let latest = rootDependencyMtime;
    for (const module of Object.values(manifest.modules)) {
      if (module.workspace) {
        latest = Math.max(latest, getMtime(path.resolve(ctx.workspace.path, module.sourceFolder, 'package.json')));
      }
    }
    return latest;
  }

  static async #scanWorkspaceModuleFiles(
    ctx: ManifestContext,
    module: ManifestModule
  ): Promise<{ changed: boolean; files: ManifestModule['files'] }> {
    const modulePath = path.resolve(ctx.workspace.path, module.sourceFolder);
    const scanned = await ManifestModuleUtil.scanFolder(ctx, modulePath, !!module.main, module.entryPoints);
    const existingFiles = Object.values(module.files)
      .flat()
      .map(entry => entry[0])
      .toSorted();
    const currentFiles = [...scanned].toSorted();
    const changed = existingFiles.length !== currentFiles.length || existingFiles.some((file, index) => file !== currentFiles[index]);

    if (!changed) {
      return { changed: false, files: module.files };
    }

    const files: ManifestModule['files'] = {};
    for (const moduleFile of scanned) {
      const key = ManifestModuleUtil.getFolderKey(moduleFile, module.entryPoints);
      (files[key] ??= []).push(ManifestModuleUtil.transformFile(moduleFile));
    }
    return { changed: true, files };
  }

  static async #writeExternalCache(ctx: ManifestContext, manifest: ManifestRoot, rootDependencyMtime: number): Promise<void> {
    const externalModules = Object.fromEntries(Object.entries(manifest.modules).filter(([, module]) => !module.workspace));
    const cacheLocation = path.resolve(ctx.workspace.path, '.trv', EXTERNAL_CACHE_FILE);
    const payload: ExternalModulesCache = { mtime: rootDependencyMtime, modules: externalModules };
    await ManifestFileUtil.bufferedFileWrite(cacheLocation, JSON.stringify(payload));
  }

  static #readExistingOutputFolder(context: ManifestContext, existing?: ManifestRoot): string | undefined {
    if (existing?.build?.outputFolder) {
      return existing.build.outputFolder;
    }
    const candidates = [
      this.getManifestLocation(context, context.main.name),
      ...(context.main.name !== context.workspace.name ? [this.getManifestLocation(context)] : [])
    ];
    for (const candidate of candidates) {
      try {
        const outputFolder = this.readManifestSync(candidate).build?.outputFolder;
        if (outputFolder) {
          return outputFolder;
        }
      } catch {
        // Ignore missing or unreadable manifest candidates
      }
    }
    return undefined;
  }

  /**
   * Ensure the on-disk manifest is present and structurally up-to-date without a compiler daemon
   */
  static async ensureManifest(inputContext?: ManifestContext): Promise<ManifestRoot> {
    ManifestModuleUtil.clearScanCache();
    const hasExplicitContext = !!inputContext;
    const ctx = inputContext ?? getManifestContext();
    const manifestLocation = this.getManifestLocation(ctx, ctx.main.name);
    const manifestMtime = getMtime(manifestLocation);
    const rootDependencyMtime = this.#getRootDependencyMtime(ctx);
    let existing: ManifestRoot | undefined;

    if (manifestMtime > 0) {
      try {
        existing = this.readManifestSync(manifestLocation);
        const maxPackageMtime = this.#getMaxPackageMtime(ctx, existing, rootDependencyMtime);
        const outputFolderMatches = !hasExplicitContext || existing.build.outputFolder === ctx.build.outputFolder;

        if (outputFolderMatches && maxPackageMtime <= manifestMtime) {
          let anyChanged = false;
          const workspaceModules = Object.values(existing.modules).filter(module => module.workspace);
          const scanResults = await Promise.all(
            workspaceModules.map(async module => ({
              module,
              scanned: await this.#scanWorkspaceModuleFiles(ctx, module)
            }))
          );
          for (const { module, scanned } of scanResults) {
            if (scanned.changed) {
              module.files = scanned.files;
              anyChanged = true;
            }
          }

          if (!anyChanged) {
            return existing;
          }

          const cacheLocation = path.resolve(ctx.workspace.path, '.trv', EXTERNAL_CACHE_FILE);
          const externalCache =
            getMtime(cacheLocation) > 0 ? ManifestFileUtil.readAsJsonSync<ExternalModulesCache>(cacheLocation) : undefined;
          if (externalCache && externalCache.mtime >= rootDependencyMtime) {
            const workspaceEntries = Object.entries(existing.modules).filter(([, module]) => module.workspace);
            existing.modules = { ...Object.fromEntries(workspaceEntries), ...externalCache.modules };
            existing.generated = Date.now();
            await this.writeManifest(existing);
            await this.writeDependentManifests(existing);
            return existing;
          }
        }
      } catch {
        // Fall through to full rebuild on corrupt/unreadable manifest
      }
    }

    const preservedOutputFolder = !hasExplicitContext ? this.#readExistingOutputFolder(ctx, existing) : undefined;
    const buildContext =
      preservedOutputFolder && preservedOutputFolder !== ctx.build.outputFolder
        ? { ...ctx, build: { ...ctx.build, outputFolder: preservedOutputFolder } }
        : ctx;

    const manifest = await this.buildManifest(buildContext);
    await this.#writeExternalCache(buildContext, manifest, rootDependencyMtime);
    await this.writeManifest(manifest);
    await this.writeDependentManifests(manifest);
    return manifest;
  }
  /**
   * Produce manifest in memory
   */
  static async buildManifest(ctx: ManifestContext): Promise<ManifestRoot> {
    return {
      generated: Date.now(),
      workspace: ctx.workspace,
      build: ctx.build,
      main: ctx.main,
      modules: await ManifestModuleUtil.produceModules(ctx)
    };
  }

  /**
   * Produce a manifest location given a current context and a module name
   */
  static getManifestLocation(ctx: ManifestContext, module?: string): string {
    if (!module || module === ctx.workspace.name) {
      return path.resolve(ctx.workspace.path, '.trv', MANIFEST_FILE);
    }
    return path.resolve(ctx.workspace.path, '.trv', 'manifests', `${module}.json`);
  }

  /**
   * Produce a production manifest from a given manifest
   */
  static createProductionManifest(manifest: ManifestRoot): ManifestRoot {
    const modules = Object.values(manifest.modules).filter(module => module.production);
    const moduleNames = new Set([...modules.map(module => module.name)]);
    return {
      generated: manifest.generated,
      workspace: {
        ...manifest.workspace,
        // Mark workspace path as portable
        path: '$$PRODUCTION$$'
      },
      build: manifest.build,
      main: manifest.main,
      modules: Object.fromEntries(
        modules.map(module => [
          module.name,
          {
            ...module,
            parents: module.parents.filter(parent => moduleNames.has(parent))
          }
        ])
      )
    };
  }

  /**
   * Read manifest, synchronously
   *
   * @param file
   * @returns
   */
  static readManifestSync(file: string): ManifestRoot {
    file = path.resolve(file);
    if (!file.endsWith('.json')) {
      file = path.resolve(file, MANIFEST_FILE);
    }
    const manifest: ManifestRoot = ManifestFileUtil.readAsJsonSync(file);
    // Support packaged environments by resolving portable production workspace path
    if (manifest.workspace.path === '$$PRODUCTION$$') {
      manifest.workspace.path = path.resolve();
    }
    return manifest;
  }

  /**
   * Write manifest for a given context, return location
   */
  static writeManifest(manifest: ManifestRoot): Promise<string> {
    return this.writeManifestToFile(this.getManifestLocation(manifest, manifest.main.name), manifest);
  }

  /**
   * Write mono repo manifests, return names written
   */
  static async writeDependentManifests(manifest: ManifestRoot): Promise<void> {
    if (manifest.workspace.mono) {
      const modules = Object.values(manifest.modules).filter(module => module.workspace && module.name !== manifest.workspace.name);
      for (const module of modules) {
        const moduleCtx = this.getModuleContext(manifest, module.sourceFolder, true);
        const moduleManifest = await this.buildManifest(moduleCtx);
        await this.writeManifest(moduleManifest);
      }
    }
  }

  /**
   * Write a manifest to a specific file, if no file extension provided, the file is assumed to be a folder
   */
  static async writeManifestToFile(location: string, manifest: ManifestRoot): Promise<string> {
    if (!location.endsWith('.json')) {
      location = path.resolve(location, MANIFEST_FILE);
    }

    await ManifestFileUtil.bufferedFileWrite(location, JSON.stringify(manifest));

    return location;
  }

  /**
   * Produce the manifest context for the workspace module
   */
  static getWorkspaceContext(ctx: ManifestContext): ManifestContext {
    return ctx.workspace.mono
      ? {
          workspace: ctx.workspace,
          build: ctx.build,
          main: {
            name: ctx.workspace.name,
            folder: '',
            version: '0.0.0'
          }
        }
      : ctx;
  }

  /**
   * Produce the manifest context for a given module module
   */
  static getModuleContext(ctx: ManifestContext, folder: string, ensureLatest = false): ManifestContext {
    const modulePath = path.resolve(ctx.workspace.path, folder);
    const pkg = PackageUtil.readPackage(modulePath, ensureLatest);

    return {
      workspace: ctx.workspace,
      build: ctx.build,
      main: {
        name: pkg.name,
        folder,
        version: pkg.version,
        description: pkg.description
      }
    };
  }

  /**
   * Efficient lookup for path-based graphs
   */
  static lookupTrie<T>(
    inputs: T[],
    getPath: (value: T) => string[],
    validateUnknown?: (inputPath: string[]) => boolean
  ): (inputPath: string[]) => T | undefined {
    type TrieNode = { value?: T; subPaths: Record<string, TrieNode> };
    const root: TrieNode = { subPaths: {} };
    for (const item of inputs) {
      const inputPath = getPath(item);
      let node = root;
      for (const subPath of inputPath) {
        if (subPath) {
          node = node.subPaths[subPath] ??= { subPaths: {} };
        }
      }
      node.value = item;
    }

    return inputPath => {
      let node = root;
      let value = node.value;
      let index = 0;

      for (const subPath of inputPath) {
        index += 1;
        if (node) {
          node = node.subPaths[subPath];
          value = node?.value ?? value;
        }
        if (validateUnknown && !node && !validateUnknown(inputPath.slice(0, index))) {
          value = undefined;
          break;
        }
      }

      return value;
    };
  }

  /**
   * Update manifest for a given module and relative file, with a specified action
   */
  static updateManifest(manifest: ManifestRoot, moduleName: string, moduleFile: string, action: ChangeEventType): void {
    if (action === 'update') {
      return; // Do nothing
    }
    const folderKey = ManifestModuleUtil.getFolderKey(moduleFile, manifest.modules[moduleName]?.entryPoints);
    const fileType = ManifestModuleUtil.getFileType(moduleFile);
    const roleType = ManifestModuleUtil.getFileRole(moduleFile);

    const manifestModuleFiles = (manifest.modules[moduleName].files[folderKey] ??= []);
    const idx = manifestModuleFiles.findIndex(indexedFile => indexedFile[0] === moduleFile);
    const wrappedIdx = idx < 0 ? manifestModuleFiles.length : idx;

    switch (action) {
      case 'create':
        manifestModuleFiles[wrappedIdx] = roleType ? [moduleFile, fileType, roleType] : [moduleFile, fileType];
        break;
      case 'delete':
        idx >= 0 && manifestModuleFiles.splice(idx, 1);
        break;
    }
  }
}
