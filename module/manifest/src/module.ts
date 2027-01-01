import fs from 'node:fs/promises';

import { PackageModuleVisitor } from './dependencies.ts';
import { path } from './path.ts';
import type { ManifestModuleFileType, ManifestModuleFolderType, ManifestModuleRole } from './types/common.ts';
import type { ManifestContext } from './types/context.ts';
import type { ManifestModule, ManifestModuleFile, PackageModule } from './types/manifest.ts';

type ExtensionMetadata = { type: 'ts' | 'js'; srcExt: string; outExt: string; typesExt: string; indexFile: string };

const srcExtInfo = (type: 'ts' | 'js', flavor: '' | 'm' | 'c' = '', extension = `.${flavor}${type}`): ExtensionMetadata => ({
  type,
  srcExt: `.${flavor}ts`,
  outExt: `.${flavor}js`,
  typesExt: `.d.${flavor}ts`,
  indexFile: `index${extension}`
});

const SOURCE_EXT_MAPPING: Record<string, ExtensionMetadata> = {
  '.js': srcExtInfo('js'),
  '.mjs': srcExtInfo('js', 'm'),
  '.cjs': srcExtInfo('js', 'c'),
  '.ts': srcExtInfo('ts'),
  '.tsx': srcExtInfo('ts', '', '.tsx'),
  '.mts': srcExtInfo('ts', 'm'),
  '.cts': srcExtInfo('ts', 'c')
};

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

export class ManifestModuleUtil {
  static SOURCE_DEF_EXT = '.ts';
  static MAP_EXT = '.map';

  static SOURCE_EXT_REGEX = /[.][cm]?[tj]sx?$/;
  static OUTPUT_EXT_REGEX = /[.][cm]?js$/;
  static TYPINGS_EXT_REGEX = /[.]d[.][cm]?ts$/;
  static TYPINGS_WITH_MAP_EXT_REGEX = /[.]d[.][cm]?ts([.]map)?$/;

  static EMITTED_OUTPUT_FOLDERS = new Set<ManifestModuleFolderType>(['$index', 'src', 'bin', 'support', 'test', 'doc']);

  static #scanCache = new Map<string, Promise<string[]>>();
  static #describeCache = new Map<string, Promise<ManifestModule['files']>>();

  /**
   * Determine if a file path is a declaration file (.d.ts, .d.mts, .d.cts)
   */
  static isTypingsFile(file: string): boolean {
    return this.TYPINGS_EXT_REGEX.test(file);
  }

  /**
   * Determine if a file path is a declaration file or map (.d.ts, .d.ts.map, etc.)
   */
  static isTypingsWithMapFile(file: string): boolean {
    return this.TYPINGS_WITH_MAP_EXT_REGEX.test(file);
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
    const outputRelative = isSource ? this.withOutputExtension(moduleFile) : moduleFile;
    if (this.EMITTED_OUTPUT_FOLDERS.has(folder) && (folder === 'bin' ? fileType === 'ts' : isEmitted)) {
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

  /**
   * Replace a source file's extension with a given value
   */
  static #pathToExtension(sourceFile: string, ext: string): string {
    return sourceFile.replace(ManifestModuleUtil.SOURCE_EXT_REGEX, ext);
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
    } else if (this.isTypingsFile(moduleFile)) {
      return 'typings';
    } else {
      const extension = path.extname(moduleFile);
      return SOURCE_EXT_MAPPING[extension]?.type ?? OTHER_EXT_MAPPING[extension] ?? 'unknown';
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
   * Get folder key
   */
  static getFolderKey(moduleFile: string): ManifestModuleFolderType {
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
          throw new Error(`Unknown folder: ${key}`);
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
        file => !file.endsWith(this.MAP_EXT) && !this.isTypingsWithMapFile(file)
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
   * Look up source extension metadata or throw for unsupported extensions
   */
  static getExtensionMetadata(file: string): ExtensionMetadata {
    const extension = path.extname(file);
    const info = SOURCE_EXT_MAPPING[extension];
    if (!info) {
      throw new Error(`Unsupported source file extension "${extension}" for "${file}"`);
    }
    return info;
  }

  /**
   * Get the source file name for a given input
   */
  static withSourceExtension(file: string): string {
    const base = this.isTypingsFile(file) ? this.withoutOutputExtension(file) : this.withoutSourceExtension(file);
    return `${base}${this.getExtensionMetadata(file).srcExt}`;
  }

  /**
   * Get the declaration file name for a given input
   */
  static withTypesExtension(file: string): string {
    if (this.isTypingsFile(file)) {
      return file;
    }
    return `${this.withoutOutputExtension(file)}${this.getExtensionMetadata(file).typesExt}`;
  }

  /**
   * Get the source map file name for a given input
   */
  static withMapExtension(file: string): string {
    return `${file}${this.MAP_EXT}`;
  }

  /**
   * Resolve an emitted file path (js, d.ts, or source map) relative to its primary output file
   */
  static resolveEmittedFilePath(outputFile: string, emittedPath: string): string {
    const mapSuffix = emittedPath.endsWith(this.MAP_EXT) ? this.MAP_EXT : '';
    const base = this.isTypingsWithMapFile(emittedPath) ? this.withTypesExtension(outputFile) : outputFile;
    return `${base}${mapSuffix}`;
  }

  /**
   * Get the output file name for a given input
   */
  static withOutputExtension(sourceFile: string): string {
    if (this.isTypingsFile(sourceFile)) {
      return sourceFile;
    }
    return this.#pathToExtension(sourceFile, this.getExtensionMetadata(sourceFile).outExt);
  }

  /**
   * Get the file without an extension
   */
  static withoutSourceExtension(sourceFile: string): string {
    if (this.isTypingsFile(sourceFile)) {
      return sourceFile;
    }
    return this.#pathToExtension(sourceFile, '');
  }

  /**
   * Get the output file without an extension
   */
  static withoutOutputExtension(outputFile: string): string {
    if (this.isTypingsFile(outputFile)) {
      return outputFile.replace(this.TYPINGS_EXT_REGEX, '');
    }
    return outputFile.replace(this.OUTPUT_EXT_REGEX, '');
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
