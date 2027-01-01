import fs from 'node:fs/promises';

import { PackageModuleVisitor } from './dependencies.ts';
import { path } from './path.ts';
import type { ManifestModuleFileType, ManifestModuleFolderType, ManifestModuleRole } from './types/common.ts';
import type { ManifestContext } from './types/context.ts';
import type { ManifestModule, ManifestModuleFile, PackageModule } from './types/manifest.ts';

type ExtensionMetadata = {
  type: 'ts' | 'js';
  ext: string;
  sourceExt: string;
  outputExt: string;
  typesExt: string;
  indexFile: string;
  isMap: boolean;
  isTypes: boolean;
};

const srcExtInfo = (type: 'ts' | 'js', flavor: '' | 'm' | 'c' = '', extension = `.${flavor}${type}`): ExtensionMetadata => ({
  type,
  ext: extension,
  sourceExt: `.${flavor}ts`,
  outputExt: `.${flavor}js`,
  typesExt: `.d.${flavor}ts`,
  indexFile: `index${extension}`,
  isMap: false,
  isTypes: false
});

const MAP_EXT = '.map';

const SOURCE_EXT_MAPPING: Record<string, ExtensionMetadata> = {
  '.js': srcExtInfo('js'),
  '.mjs': srcExtInfo('js', 'm'),
  '.cjs': srcExtInfo('js', 'c'),
  '.ts': srcExtInfo('ts'),
  '.tsx': srcExtInfo('ts', '', '.tsx'),
  '.mts': srcExtInfo('ts', 'm'),
  '.cts': srcExtInfo('ts', 'c')
};

const FULL_EXT_MAPPING: Record<string, ExtensionMetadata> = { ...SOURCE_EXT_MAPPING };
for (const info of Object.values(SOURCE_EXT_MAPPING)) {
  const typesMapExt = `${info.typesExt}${MAP_EXT}`;
  const outputMapExt = `${info.outputExt}${MAP_EXT}`;
  FULL_EXT_MAPPING[info.typesExt] ??= { ...info, ext: info.typesExt, isTypes: true };
  FULL_EXT_MAPPING[typesMapExt] ??= { ...info, ext: typesMapExt, isTypes: true, isMap: true };
  FULL_EXT_MAPPING[outputMapExt] ??= { ...info, ext: outputMapExt, isMap: true };
}

const OTHER_EXT_MAPPING: Record<string, ManifestModuleFileType> = {
  '.json': 'json',
  '.md': 'md'
};

const INDEX_FILES = new Set(Object.values(SOURCE_EXT_MAPPING).map(info => info.indexFile));

const STD_TOP_FOLDERS = new Set(['src', 'bin', 'support']);
const FULL_TOP_FOLDERS = new Set([...STD_TOP_FOLDERS, 'doc', 'test', 'resources']);
const STD_TOP_FILES = new Set([...INDEX_FILES, 'package.json']);
const FULL_TOP_FILES = new Set([...STD_TOP_FILES, 'DOC.tsx', 'README.md', 'LICENSE', 'DOC.html']);
const EXTERNAL_ROOT_TOP_FOLDERS = new Set(['bin', 'resources', 'support']);
const EXTERNAL_ROOT_TOP_FILES = new Set(['package.json']);
const EXTERNAL_ROOT_FOLDERS = new Set<ManifestModuleFolderType>(['$package', 'bin', 'resources', 'support/fixtures', 'support/resources']);

const SUPPORT_FILE_MAP: Record<string, ManifestModuleRole> = {
  compile: 'compile',
  test: 'test',
  doc: 'doc',
  pack: 'build',
  build: 'build'
};

const SUPPORT_FILE_REGEX = new RegExp(`^support[/](?<name>${Object.keys(SUPPORT_FILE_MAP).join('|')})[./]`);
const EMITTED_OUTPUT_FOLDERS = new Set<ManifestModuleFolderType>(['$index', 'src', 'bin', 'support', 'test', 'doc']);

export class ManifestModuleUtil {
  static #scanCache = new Map<string, Promise<string[]>>();
  static #describeCache = new Map<string, Promise<ManifestModule['files']>>();

  /**
   * Look up TypeScript-aware extension metadata (including .d.[mc]?ts and .map variants)
   */
  static getExtensionMetadata(file: string): ExtensionMetadata | undefined {
    const isMap = file.endsWith(MAP_EXT);
    const target = isMap ? file.slice(0, -MAP_EXT.length) : file;
    const extension = path.extname(target);
    const info = SOURCE_EXT_MAPPING[extension];
    if (!info) {
      return undefined;
    }
    const baseExt = target.endsWith(info.typesExt) ? info.typesExt : extension;
    return FULL_EXT_MAPPING[isMap ? `${baseExt}${MAP_EXT}` : baseExt];
  }

  /**
   * Determine if a file path is a declaration file (.d.ts, .d.mts, .d.cts)
   */
  static isTypingsFile(file: string): boolean {
    const metadata = this.getExtensionMetadata(file);
    return !!metadata?.isTypes && !metadata.isMap;
  }

  /**
   * Resolve output file path for a module entry in in-place dist/ layout
   */
  static resolveInPlaceOutputFile(
    sourcePath: string,
    outputPath: string,
    folder: ManifestModuleFolderType,
    moduleFile: string,
    fileType: ManifestModuleFileType
  ): string {
    const isSource = fileType === 'ts' || fileType === 'js';
    const isEmitted = isSource || fileType === 'typings';
    const outputRelative = isSource ? this.withExtension(moduleFile, 'output') : moduleFile;
    if (EMITTED_OUTPUT_FOLDERS.has(folder) && (folder === 'bin' ? fileType === 'ts' : isEmitted)) {
      return path.resolve(outputPath, outputRelative);
    }
    return path.resolve(sourcePath, moduleFile);
  }

  /**
   * Clear scan cache
   */
  static clearScanCache(): void {
    this.#scanCache.clear();
    this.#describeCache.clear();
  }

  static async #scanFolder(ctx: ManifestContext, folder: string, topFolders: Set<string>, topFiles: Set<string>): Promise<string[]> {
    if (!(await fs.stat(folder, { throwIfNoEntry: false }))) {
      return [];
    }

    const out: string[] = [];

    const exclude = new Set([path.resolve(ctx.workspace.path, ctx.build.toolFolder)]);

    const stack: [string, number][] = [[folder, 0]];
    while (stack.length) {
      const popped = stack.pop();
      if (!popped) {
        continue;
      }

      const [top, depth] = popped;

      // Don't navigate into sub-folders with package.json's
      if (top !== folder && (await fs.stat(`${top}/package.json`, { throwIfNoEntry: false }))) {
        continue;
      } else if (exclude.has(top)) {
        continue;
      }

      for (const sub of await fs.readdir(top)) {
        if (sub.startsWith('.') || sub === 'node_modules') {
          continue;
        }
        const fullPath = `${top}/${sub}`;
        const stat = await fs.stat(fullPath, { throwIfNoEntry: false });
        if (!stat) {
          continue;
        }
        if (stat.isFile()) {
          if (depth > 0 || topFiles.has(sub)) {
            out.push(fullPath.replace(`${folder}/`, ''));
          }
        } else {
          if (depth > 0 || topFolders.has(sub)) {
            stack.push([fullPath, depth + 1]);
          }
        }
      }
    }

    return out;
  }

  /**
   * Simple file scanning
   */
  static scanFolder(ctx: ManifestContext, folder: string, full = false): Promise<string[]> {
    return this.#scanCache.getOrInsertComputed(`${folder}|${full}`, () =>
      this.#scanFolder(ctx, folder, full ? FULL_TOP_FOLDERS : STD_TOP_FOLDERS, full ? FULL_TOP_FILES : STD_TOP_FILES)
    );
  }

  /**
   * Get file type for a file name
   */
  static getFileType(moduleFile: string): ManifestModuleFileType {
    if (moduleFile.endsWith('package.json')) {
      return 'package-json';
    } else if (
      moduleFile.startsWith('support/fixtures/') ||
      moduleFile.startsWith('test/fixtures/') ||
      moduleFile.startsWith('support/resources/')
    ) {
      return 'fixture';
    } else {
      const metadata = this.getExtensionMetadata(moduleFile);
      if (metadata) {
        return metadata.isMap ? 'unknown' : metadata.isTypes ? 'typings' : metadata.type;
      }
      return OTHER_EXT_MAPPING[path.extname(moduleFile)] ?? 'unknown';
    }
  }

  /**
   * Get file type for a file name
   */
  static getFileRole(moduleFile: string): ManifestModuleRole | undefined {
    const matched = SUPPORT_FILE_MAP[moduleFile.match(SUPPORT_FILE_REGEX)?.groups?.name ?? ''];
    if (matched) {
      return matched;
    } else if (moduleFile.startsWith('test/')) {
      return 'test';
    } else if (moduleFile.startsWith('doc/') || /^DOC[.]tsx?$/.test(moduleFile)) {
      return 'doc';
    } else {
      return;
    }
  }

  /**
   * Get folder key if the file belongs to a recognized Travetto module folder
   */
  static getFolderKeyOptional(moduleFile: string): ManifestModuleFolderType | undefined {
    const folderLocation = moduleFile.indexOf('/');
    if (folderLocation > 0) {
      if (moduleFile.startsWith('test/fixtures/')) {
        return 'test/fixtures';
      } else if (moduleFile.startsWith('support/fixtures/')) {
        return 'support/fixtures';
      } else if (moduleFile.startsWith('support/resources/')) {
        return 'support/resources';
      }
      const key = moduleFile.substring(0, folderLocation);
      switch (key) {
        case 'src':
        case 'bin':
        case 'test':
        case 'doc':
        case 'resources':
        case 'support':
          return key;
        default:
          return undefined;
      }
    } else if (/^DOC[.]tsx?$/.test(moduleFile)) {
      return 'doc';
    } else if (INDEX_FILES.has(moduleFile)) {
      return '$index';
    } else if (moduleFile === 'package.json') {
      return '$package';
    } else {
      return '$root';
    }
  }

  /**
   * Get folder key
   */
  static getFolderKey(moduleFile: string): ManifestModuleFolderType {
    const key = this.getFolderKeyOptional(moduleFile);
    if (!key) {
      throw new Error(`Unknown folder: ${moduleFile.substring(0, moduleFile.indexOf('/'))}`);
    }
    return key;
  }

  /**
   * Convert file (by ext) to a known file type and optional role
   */
  static transformFile(moduleFile: string): ManifestModuleFile {
    const fileType = this.getFileType(moduleFile);
    const role = this.getFileRole(moduleFile);
    return role ? [moduleFile, fileType, role] : [moduleFile, fileType];
  }

  static async #scanExternalModule(ctx: ManifestContext, module: PackageModule, sourcePath: string): Promise<string[]> {
    const outputPath = path.resolve(ctx.workspace.path, module.outputFolder);
    const hasOutput = !!(await fs.stat(outputPath, { throwIfNoEntry: false }))?.isDirectory();
    if (hasOutput) {
      const outputFiles = (await this.#scanFolder(ctx, outputPath, STD_TOP_FOLDERS, INDEX_FILES)).filter(
        file => !file.endsWith(MAP_EXT) && !this.isTypingsFile(file)
      );
      const outputFileSet = new Set(outputFiles);
      const rootFiles = (await this.#scanFolder(ctx, sourcePath, EXTERNAL_ROOT_TOP_FOLDERS, EXTERNAL_ROOT_TOP_FILES)).filter(file =>
        EXTERNAL_ROOT_FOLDERS.has(this.getFolderKey(file))
      );
      return [...outputFiles, ...rootFiles.filter(file => !outputFileSet.has(file))];
    }

    const scanned = await this.scanFolder(ctx, sourcePath, !!module.main);
    if (module.state.travetto && scanned.some(file => this.getFileType(file) === 'ts')) {
      const outputFolder = path.relative(sourcePath, outputPath) || module.outputFolder;
      throw new Error(
        `External Travetto package "${module.name}@${module.version}" (${module.sourceFolder}) ships raw TypeScript source without a precompiled "${outputFolder}/" directory. Build and publish precompiled outputs (${outputFolder}/) or upgrade to a compatible package version.`
      );
    }
    return scanned;
  }

  static async #describeModuleFiles(ctx: ManifestContext, module: PackageModule, sourcePath: string): Promise<ManifestModule['files']> {
    const files: ManifestModule['files'] = {};
    const scanned = module.workspace
      ? await this.scanFolder(ctx, sourcePath, !!module.main)
      : await this.#scanExternalModule(ctx, module, sourcePath);

    for (const moduleFile of scanned) {
      const key = this.getFolderKey(moduleFile);
      (files[key] ??= []).push(this.transformFile(moduleFile));
    }
    return files;
  }

  /**
   * Visit a module and describe files, and metadata
   */
  static async describeModule(ctx: ManifestContext, module: PackageModule): Promise<ManifestModule> {
    const { state, ...rest } = module;
    const sourcePath = path.resolve(ctx.workspace.path, rest.sourceFolder);
    const cachedFiles = await this.#describeCache.getOrInsertComputed(`${sourcePath}|${!!rest.main}|${!!rest.workspace}`, () =>
      this.#describeModuleFiles(ctx, module, sourcePath)
    );
    const files: ManifestModule['files'] = Object.fromEntries(
      Object.entries(cachedFiles).map(([key, list]) => [key, list ? [...list] : []])
    );

    return {
      ...rest,
      roles: [...state.roleSet].toSorted(),
      parents: [...state.parentSet].toSorted(),
      files
    };
  }

  /**
   * Produce all modules for a given manifest folder, adding in some given modules when developing framework
   */
  static async produceModules(ctx: ManifestContext): Promise<Record<string, ManifestModule>> {
    const pkgs = await PackageModuleVisitor.visit(ctx);
    const modules = await Promise.all([...pkgs].map(module => this.describeModule(ctx, module)));
    return Object.fromEntries(modules.map(module => [module.name, module]));
  }

  /**
   * Rewrite a source, output, declaration, or source map file path to the requested extension type
   */
  static withExtension(file: string, type: 'source' | 'output' | 'types' | 'outputMap' | 'typesMap' | 'none'): string {
    const metadata = this.getExtensionMetadata(file);
    const isTypings = !!metadata?.isTypes && !metadata.isMap;
    if (isTypings && (type === 'output' || type === 'types')) {
      return file;
    }
    if (type === 'none') {
      return metadata && !isTypings && !metadata.isMap ? file.slice(0, -metadata.ext.length) : file;
    }
    if (!metadata) {
      throw new Error(`Unsupported source file extension "${path.extname(file)}" for "${file}"`);
    }
    const base = file.slice(0, -metadata.ext.length);
    switch (type) {
      case 'source':
      case 'output':
      case 'types':
        return `${base}${metadata[`${type}Ext`]}`;
      case 'outputMap':
        return `${base}${metadata.outputExt}${MAP_EXT}`;
      case 'typesMap':
        return `${base}${metadata.typesExt}${MAP_EXT}`;
    }
  }

  /**
   * Resolve an emitted file path (js, d.ts, or source map) relative to its primary output file
   */
  static resolveEmittedFilePath(outputFile: string, emittedPath: string): string {
    const metadata = this.getExtensionMetadata(emittedPath);
    if (metadata?.isTypes) {
      return this.withExtension(outputFile, metadata.isMap ? 'typesMap' : 'types');
    }
    return metadata?.isMap ? this.withExtension(outputFile, 'outputMap') : outputFile;
  }

  /**
   * Get the output file without an extension
   */
  static withoutOutputExtension(outputFile: string): string {
    const metadata = this.getExtensionMetadata(outputFile);
    if (metadata && !metadata.isMap && (metadata.isTypes || metadata.type === 'js')) {
      return outputFile.slice(0, -metadata.ext.length);
    }
    return outputFile;
  }

  /**
   * Determine if this type is considered source code
   */
  static isSourceType(type: ManifestModuleFileType | string): boolean {
    if (type.includes('.')) {
      type = this.getFileType(type);
    }
    return type === 'ts' || type === 'package-json' || type === 'js' || type === 'typings';
  }

  /**
   * Determine if a relative module file resides in a valid Travetto module folder or root file
   */
  static isValidModuleFile(moduleFile: string, full = false): boolean {
    const [top, ...rest] = moduleFile.split('/');
    return rest.length > 0 ? (full ? FULL_TOP_FOLDERS : STD_TOP_FOLDERS).has(top) : (full ? FULL_TOP_FILES : STD_TOP_FILES).has(top);
  }
}
