import { path } from './path.ts';
import type { ManifestModuleFileType } from './types/common.ts';

export type ExtensionFlavor = 'commonjs' | 'module' | 'default';

export type ExtensionMetadata = {
  type: 'ts' | 'js';
  flavor: ExtensionFlavor;
  ext: string;
  sourceExt: string;
  outputExt: string;
  typesExt: string;
  indexFile: string;
  isMap: boolean;
  isTypes: boolean;
};

const FLAVOR_MAPPING: Record<'' | 'm' | 'c', ExtensionFlavor> = {
  '': 'default',
  m: 'module',
  c: 'commonjs'
};

const srcExtInfo = (type: 'ts' | 'js', prefix: '' | 'm' | 'c' = '', extension = `.${prefix}${type}`): ExtensionMetadata => ({
  type,
  flavor: FLAVOR_MAPPING[prefix],
  ext: extension,
  sourceExt: `.${prefix}ts`,
  outputExt: `.${prefix}js`,
  typesExt: `.d.${prefix}ts`,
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

export class ManifestExtensionUtil {
  static readonly MAP_EXT = MAP_EXT;
  static readonly INDEX_FILES = INDEX_FILES;
  static readonly SOURCE_EXT_MAPPING: Readonly<Record<string, ExtensionMetadata>> = SOURCE_EXT_MAPPING;
  static readonly OTHER_EXT_MAPPING = OTHER_EXT_MAPPING;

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
}
