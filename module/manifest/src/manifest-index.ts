import { existsSync } from 'node:fs';

import { getManifestContext } from './context.ts';
import { ManifestModuleUtil } from './module.ts';
import { PackageUtil } from './package.ts';
import { path } from './path.ts';
import type { ManifestModuleFolderType } from './types/common.ts';
import type { FindConfig, IndexedFile, IndexedModule, ManifestModule, ManifestModuleFile, ManifestRoot } from './types/manifest.ts';
import { ManifestUtil } from './util.ts';

const TypedObject: {
  keys<T = unknown, K extends keyof T = keyof T>(item: T): K[];
  fromEntries<K extends string | symbol, V>(items: ([K, V] | readonly [K, V])[]): Record<K, V>;
  entries<K extends Record<symbol | string, unknown>>(record: K): [keyof K, K[keyof K]][];
} & ObjectConstructor = Object;

/**
 * Manifest index
 */
export class ManifestIndex {
  #arbitraryLookup?: (parts: string[]) => ManifestModule | undefined;
  #manifest: ManifestRoot;
  #modules: IndexedModule[];
  #modulesByName: Record<string, IndexedModule> = {};
  #outputToEntry = new Map<string, IndexedFile>();
  #sourceToEntry = new Map<string, IndexedFile>();
  #importToEntry = new Map<string, IndexedFile>();
  #entryPointsByModule = new Map<string, Map<string, IndexedFile>>();
  #exportAliasesByFile = new Map<string, string[]>();

  constructor(manifest: string | ManifestRoot = process.env.TRV_MANIFEST!) {
    let target: string | ManifestRoot = manifest;
    if (!target) {
      const localManifest = path.resolve(import.meta.dirname, './manifest.json');
      if (existsSync(localManifest)) {
        target = localManifest;
      } else {
        try {
          const context = getManifestContext();
          target = ManifestUtil.getManifestLocation(context, context.main.name);
        } catch {
          target = localManifest;
        }
      }
    }
    this.init(target);
  }

  get manifest(): ManifestRoot {
    return this.#manifest;
  }

  init(manifestInput: string | ManifestRoot): void {
    this.#manifest = typeof manifestInput === 'string' ? ManifestUtil.readManifestSync(manifestInput) : manifestInput;
    this.#index();
  }

  /**
   * **WARNING**: This is a destructive operation, and should only be called before loading any code
   * @private
   */
  reinitForModule(module: string): void {
    this.init(ManifestUtil.getManifestLocation(this.#manifest, module));
  }

  /**
   * **WARNING**: This is a destructive operation, and should only be called before loading any code
   * @private
   */
  reinit(): void {
    this.reinitForModule(this.manifest.main.name);
  }

  #moduleFiles(module: ManifestModule, folder: ManifestModuleFolderType, files: ManifestModuleFile[]): IndexedFile[] {
    const sourcePath = path.resolve(this.#manifest.workspace.path, module.sourceFolder);
    const outputPath = path.resolve(this.#manifest.workspace.path, module.outputFolder);
    return files.map(([file, type, role = 'std']) => {
      const isSource = type === 'ts' || type === 'js';
      const sourceFilePath = path.resolve(sourcePath, file);
      const outputFilePath = ManifestModuleUtil.resolveInPlaceOutputFile(sourcePath, outputPath, folder, file, type);
      const moduleImport = `${module.name}/${file}`;
      let id = `${module.name}:${file}`;
      if (isSource) {
        id = ManifestModuleUtil.withoutSourceExtension(id);
      }

      return { id, type, sourceFilePath, outputFilePath, import: moduleImport, role, moduleFile: file, module: module.name };
    });
  }

  /**
   * Get index of all source files
   */
  #index(): void {
    this.#outputToEntry.clear();
    this.#importToEntry.clear();
    this.#sourceToEntry.clear();
    this.#entryPointsByModule.clear();
    this.#exportAliasesByFile.clear();
    this.#arbitraryLookup = undefined;

    this.#modules = Object.values(this.#manifest.modules).map(module => {
      const sourcePath = path.resolve(this.#manifest.workspace.path, module.sourceFolder);
      const outputPath = path.resolve(this.#manifest.workspace.path, module.outputFolder);
      return {
        ...module,
        outputPath,
        sourcePath,
        children: new Set(),
        files: TypedObject.fromEntries(
          TypedObject.entries(module.files).map(([folder, files]) => [folder, this.#moduleFiles(module, folder, files ?? [])])
        )
      };
    });

    for (const module of this.#modules) {
      for (const files of Object.values(module.files ?? {})) {
        for (const entry of files) {
          this.#outputToEntry.set(entry.outputFilePath, entry);
          this.#sourceToEntry.set(entry.sourceFilePath, entry);
          this.#importToEntry.set(entry.import, entry);
          this.#importToEntry.set(ManifestModuleUtil.withoutSourceExtension(entry.import), entry);
          this.#importToEntry.set(ManifestModuleUtil.withOutputExtension(entry.import), entry);
        }
      }
    }
    for (const module of this.#modules) {
      if (!module.entryPoints) {
        continue;
      }
      const moduleEntries = new Map<string, IndexedFile>();
      for (const [subpath, target] of Object.entries(module.entryPoints)) {
        const entry = this.getFromImport(`${module.name}/${target}`);
        if (!entry) {
          continue;
        }
        const alias = subpath === '.' ? module.name : `${module.name}/${subpath.replace(/^[.]\//, '')}`;
        this.#importToEntry.set(alias, entry);
        moduleEntries.set(subpath, entry);
        this.#exportAliasesByFile.getOrInsert(entry.outputFilePath, []).push(alias);
        this.#exportAliasesByFile.getOrInsert(entry.sourceFilePath, []).push(alias);
      }
      if (moduleEntries.size > 0) {
        this.#entryPointsByModule.set(module.name, moduleEntries);
      }
    }

    this.#modulesByName = Object.fromEntries(this.#modules.map(module => [module.name, module]));

    // Store child information
    for (const module of this.#modules) {
      for (const parent of module.parents) {
        this.#modulesByName[parent]?.children.add(module.name);
      }
    }
  }

  /**
   * Get entry by file (input or output)
   */
  getEntry(file: string): IndexedFile | undefined {
    return this.#outputToEntry.get(file) ?? this.#sourceToEntry.get(file);
  }

  /**
   * Get the resolved entrypoint file for a module and optional subpath (default '.')
   */
  getEntryPoint(moduleName: string, subpath = '.'): IndexedFile | undefined {
    return this.#entryPointsByModule.get(moduleName)?.get(subpath);
  }

  /**
   * Get all resolved entrypoint files (subpath -> IndexedFile) for a module
   */
  getEntryPoints(moduleName: string): Map<string, IndexedFile> | undefined {
    return this.#entryPointsByModule.get(moduleName);
  }

  /**
   * Get export specifier aliases (e.g. '@travetto/foo', '@travetto/foo/client') pointing to a file
   */
  getExportAliases(file: string): string[] {
    return this.#exportAliasesByFile.get(file) ?? [];
  }

  /**
   * Get all workspace modules
   * @returns
   */
  getWorkspaceModules(): IndexedModule[] {
    return this.#modules.filter(module => module.workspace);
  }

  /**
   * Find files from the index
   * @param config The configuration for controlling the find process
   */
  find(config: FindConfig): IndexedFile[] {
    const searchSpace: IndexedFile[] = [];
    for (const module of this.#modules) {
      if (config.module?.(module) ?? true) {
        for (const [folder, files] of TypedObject.entries(module.files)) {
          if (config.folder?.(folder) ?? true) {
            for (const file of files) {
              if ((config.file?.(file) ?? true) && (config.sourceOnly === false || file.type === 'ts' || file.type === 'js')) {
                searchSpace.push(file);
              }
            }
          }
        }
      }
    }
    return searchSpace;
  }

  /**
   * Is module installed?
   */
  hasModule(name: string): boolean {
    return name in this.#manifest.modules;
  }

  /**
   * Get module
   */
  getModule(name: string): IndexedModule | undefined {
    return this.#modulesByName[name];
  }

  /**
   * Resolve import
   */
  resolveFileImport(name: string): string {
    return this.getFromImport(name)?.outputFilePath ?? name;
  }

  /**
   * Get indexed module from source file
   * @param source
   */
  getFromSource(source: string): IndexedFile | undefined {
    return this.#sourceToEntry.get(source);
  }

  /**
   * Get indexed module from source file
   * @param source
   */
  getFromImport(imp: string): IndexedFile | undefined {
    // Strip ext
    imp = ManifestModuleUtil.withoutSourceExtension(imp);
    return this.#importToEntry.get(imp);
  }

  /**
   * Get from import path or source file
   * @param importOrSource
   */
  getFromImportOrSource(importOrSource: string): IndexedFile | undefined {
    return this.getFromImport(importOrSource) ?? this.getFromSource(path.resolve(importOrSource));
  }

  /**
   * Get module from source file
   * @param source
   */
  getModuleFromSource(source: string): IndexedModule | undefined {
    const name = this.getFromSource(source)?.module;
    return name ? this.getModule(name) : undefined;
  }

  /**
   * Build module list from an expression list (e.g. `@travetto/web,-@travetto/log)
   */
  getModuleList(mode: 'workspace' | 'all', exprList: string = ''): Set<string> {
    const allModules = Object.keys(this.#manifest.modules);
    const active = new Set<string>(mode === 'workspace' ? this.getWorkspaceModules().map(item => item.name) : allModules);

    for (const expr of exprList.split(/,/g)) {
      const [, negative, module] = expr.trim().match(/(-|[+])?([^+\- ]{1,150})$/) ?? [];
      if (module) {
        const pattern = new RegExp(`^${module.replace(/[*]/g, '.*')}$`);
        for (const moduleName of allModules.filter(item => pattern.test(item))) {
          active[negative ? 'delete' : 'add'](moduleName);
        }
      }
    }
    return active;
  }

  /**
   * Get all modules, parents or children, (transitively) of the provided root, in a DFS fashion
   */
  getDependentModules(root: IndexedModule | string, field: 'parents' | 'children'): IndexedModule[] {
    const seen = new Set<string>();
    const out: IndexedModule[] = [];
    const toProcess = [typeof root === 'string' ? root : root.name];
    while (toProcess.length) {
      const next = toProcess.shift()!;
      if (!seen.has(next)) {
        seen.add(next);
        const module = this.getModule(next)!;
        toProcess.push(...module[field]);
        if (next !== this.#manifest.main.name) {
          // Do not include self
          out.push(module);
        }
      }
    }
    return out;
  }

  /**
   * Find the module for an arbitrary source file, if it falls under a given workspace module
   */
  findModuleForArbitraryFile(file: string): ManifestModule | undefined {
    const base = this.#manifest.workspace.path;
    const lookup = (this.#arbitraryLookup ??= ManifestUtil.lookupTrie(
      Object.values(this.#manifest.modules),
      module => module.sourceFolder.split('/'),
      sub => !existsSync(path.resolve(base, ...sub, 'package.json')) && !existsSync(path.resolve(base, ...sub, '.git'))
    ));
    return lookup(file.replace(`${base}/`, '').split('/'));
  }

  /**
   * Get manifest module by name
   */
  getManifestModule(module: string): ManifestModule {
    return this.manifest.modules[module];
  }

  /**
   * Get manifest modules
   */
  getManifestModules(): ManifestModule[] {
    return Object.values(this.manifest.modules);
  }

  /**
   * Get main module for manifest
   */
  get mainModule(): IndexedModule {
    return this.getModule(this.manifest.main.name)!;
  }

  /**
   * Get source file from import location
   * @param importFile
   */
  getSourceFile(importFile: string | [string, string]): string {
    importFile = Array.isArray(importFile) ? importFile.join('/') : importFile;
    return this.getFromImport(importFile)?.sourceFilePath ?? importFile;
  }

  /**
   * Group by lineage, data can be duplicated
   */
  groupByLineage<T extends { action: string }>(items: { item: T; module: string }[]): Map<string, T[]> {
    const itemsByModule = new Map<string, T[]>();
    for (const event of items) {
      const moduleSet = new Set(this.getDependentModules(event.module, 'parents').map(module => module.name));
      moduleSet.add(this.manifest.workspace.name);
      for (const moduleName of moduleSet) {
        itemsByModule.getOrInsert(moduleName, []).push(event.item);
      }
    }
    return itemsByModule;
  }

  /**
   * Resolve child manifest relative to current manifest, building if missing on disk
   */
  async resolveDependentManifest(moduleName: string): Promise<ManifestRoot> {
    const moduleRoot = this.getManifestModule(moduleName)!.sourceFolder;
    const moduleContext = ManifestUtil.getModuleContext(this.manifest, moduleRoot);
    const manifestLocation = ManifestUtil.getManifestLocation(moduleContext, moduleName);
    try {
      return ManifestUtil.readManifestSync(manifestLocation);
    } catch {
      return ManifestUtil.buildManifest(moduleContext);
    }
  }

  /**
   * Resolve a package command script from a manifest module or standard node_modules resolution
   */
  resolvePackageCommand(packageName: string, command?: string, ownerModule?: IndexedModule | string): string {
    const owner = typeof ownerModule === 'string' ? this.getModule(ownerModule) : ownerModule;
    const searchRoot = owner?.sourcePath ?? this.mainModule?.sourcePath ?? this.manifest.workspace.path;
    const packageDirectory = this.getModule(packageName)?.sourcePath ?? PackageUtil.resolvePackagePath(packageName, searchRoot);
    const { bin } = PackageUtil.readPackage(packageDirectory);
    const entry =
      typeof bin === 'string' ? bin : command ? bin?.[command] : (bin?.[packageName.split('/').at(-1)!] ?? Object.values(bin ?? {})[0]);
    if (!entry) {
      throw new Error(`Command "${command ?? packageName}" not found in package "${packageName}"`);
    }
    return path.resolve(packageDirectory, entry);
  }
}
