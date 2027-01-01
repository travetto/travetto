import fs from 'node:fs';

import * as ts from 'typescript/ast';
import * as tss from 'typescript/sync';

import { DEFAULT_OUTPUT_FOLDER, type IndexedFile, ManifestModuleUtil, PackageUtil, path } from '@travetto/manifest';

import { transformCast } from '../types/shared.ts';
import { CoreUtil } from '../util/core.ts';
import { DeclarationUtil } from '../util/declaration.ts';
import { DocUtil } from '../util/doc.ts';
import { TypeBuilder, TypeCategorize } from './builder.ts';
import { VisitCache } from './cache.ts';
import type { AnyType, DecoratorTargetMeta, ResolverContext, TransformResolver } from './types.ts';

const isFinalizeType = (key: string): key is keyof typeof TypeBuilder => key in TypeBuilder;

const UNSAFE_PROPERTIES = ['prototype', 'constructor', '__proto__'];
const BARE_PACKAGE_PATTERN = /^((?:@[^/]+\/)?[^/]+)\/(.+)$/;
const SOURCE_EXT_MAPPING: Record<string, string> = {
  '.mts': '.mts',
  '.mjs': '.mts',
  '.cts': '.cts',
  '.cjs': '.cts'
};

interface PackageInfo {
  name: string;
  root: string;
  travetto: boolean;
  outputFolder?: string;
}

/**
 * Implementation of TransformResolver
 */
export class SimpleResolver implements TransformResolver {
  #tsChecker: tss.Checker;
  #program: tss.Program;
  #decoratorCache = new Map<number, DecoratorTargetMeta>();
  #directoryCache = new Map<string, PackageInfo | null>();
  #packagesByName = new Map<string, PackageInfo>();

  constructor(tsChecker: tss.Checker, program: tss.Program) {
    this.#tsChecker = tsChecker;
    this.#program = program;
  }

  #findPackage(file: string): PackageInfo | undefined {
    const visited: string[] = [];
    let current = path.dirname(file);
    let found: PackageInfo | undefined;

    while (true) {
      if (this.#directoryCache.has(current)) {
        found = this.#directoryCache.get(current) ?? undefined;
        break;
      }
      visited.push(current);
      const packageJsonPath = path.join(current, 'package.json');
      if (fs.existsSync(packageJsonPath)) {
        try {
          const parsed = PackageUtil.readPackage(packageJsonPath);
          if (parsed.name && parsed.name !== 'untitled') {
            found = {
              name: parsed.name,
              root: current,
              travetto: !!parsed.travetto,
              outputFolder: parsed.travetto?.build?.outputFolder
            };
            this.#packagesByName.set(parsed.name, found);
            break;
          }
        } catch {}
      }
      const parent = path.dirname(current);
      if (parent === current) {
        break;
      }
      current = parent;
    }

    for (const directory of visited) {
      this.#directoryCache.set(directory, found ?? null);
    }
    return found;
  }

  #createEntry(
    packageName: string,
    relative: string,
    fallbackPath: string,
    pkg?: PackageInfo,
    sourceExtension = ManifestModuleUtil.SOURCE_DEF_EXT
  ): IndexedFile {
    const outputFolder = pkg?.outputFolder ?? DEFAULT_OUTPUT_FOLDER;
    const normalized = relative.startsWith(`${outputFolder}/`) ? relative.slice(outputFolder.length + 1) : relative;
    const sourceRelative = `${ManifestModuleUtil.withoutSourceExtension(normalized)}${sourceExtension}`;
    const sourceImport = `${packageName}/${sourceRelative}`;
    return {
      id: `${packageName}:${sourceRelative}`,
      module: packageName,
      import: sourceImport,
      moduleFile: sourceRelative,
      sourceFilePath: pkg ? path.resolve(pkg.root, sourceRelative) : fallbackPath,
      outputFilePath: pkg ? path.resolve(pkg.root, outputFolder, ManifestModuleUtil.withOutputExtension(sourceRelative)) : fallbackPath,
      role: ManifestModuleUtil.getFileRole(sourceRelative) ?? 'std',
      type: ManifestModuleUtil.getFileType(sourceRelative)
    };
  }

  /**
   * Get type checker
   * @private
   */
  getChecker(): tss.Checker {
    return this.#tsChecker;
  }

  /**
   * Check whether source file is a default TS library file
   */
  isDefaultLibrary(source: ts.SourceFile): boolean {
    return this.#program.isSourceFileDefaultLibrary(source);
  }

  /**
   * Snapshot-cached decorator target metadata keyed by decorator symbol id
   */
  getDecoratorTarget(symbol: tss.Symbol): DecoratorTargetMeta {
    return this.#decoratorCache.getOrInsertComputed(symbol.id, () => {
      const declaration = DeclarationUtil.getOptionalPrimaryDeclarationNode(symbol);
      const source = declaration?.getSourceFile().fileName;
      const moduleImport = source ? this.getFileImportName(source, true) : undefined;
      const file = source ? (this.getFileImport(source)?.outputFilePath ?? source) : undefined;
      return {
        file,
        module: file ? moduleImport : undefined,
        targets: DocUtil.readDocTagType(symbol, 'augments', this.#tsChecker).map(DocUtil.extractQuoted),
        options: DocUtil.readDocTagType(symbol, 'example', this.#tsChecker).map(DocUtil.extractQuoted)
      };
    });
  }

  /**
   * Resolve an import for a file
   */
  getFileImport(file: string): IndexedFile | undefined {
    if (file.startsWith('node:')) {
      return undefined;
    }
    let sourceFile = path.toPosix(file);
    const sourceExtension = SOURCE_EXT_MAPPING[path.extname(sourceFile)] ?? ManifestModuleUtil.SOURCE_DEF_EXT;
    const isTypings = ManifestModuleUtil.isTypingsFile(sourceFile);

    if (isTypings) {
      if (/\/@types\//.test(sourceFile) || /\/typescript\/lib\//.test(sourceFile)) {
        return undefined;
      }
      sourceFile = ManifestModuleUtil.withoutOutputExtension(sourceFile);
    } else {
      const type = ManifestModuleUtil.getFileType(file);
      if (type !== 'js' && type !== 'ts') {
        sourceFile = `${sourceFile}${ManifestModuleUtil.SOURCE_DEF_EXT}`;
      }
    }

    const base = isTypings ? sourceFile : ManifestModuleUtil.withoutSourceExtension(sourceFile);

    if (base.includes('node_modules/')) {
      const packagePath = base.split('node_modules/').at(-1)!;
      const match = BARE_PACKAGE_PATTERN.exec(packagePath);
      if (!match) {
        return undefined;
      }
      const pkg = this.#findPackage(sourceFile) ?? this.#packagesByName.get(match[1]);
      return pkg?.travetto ? this.#createEntry(match[1], match[2], sourceFile, pkg, sourceExtension) : undefined;
    }

    if (path.isAbsolute(sourceFile)) {
      const pkg = this.#findPackage(sourceFile);
      return pkg ? this.#createEntry(pkg.name, path.relative(pkg.root, base), sourceFile, pkg, sourceExtension) : undefined;
    }

    const match = BARE_PACKAGE_PATTERN.exec(base);
    return match ? this.#createEntry(match[1], match[2], sourceFile, this.#packagesByName.get(match[1]), sourceExtension) : undefined;
  }

  /**
   * Resolve an import name (e.g. @module/path/file) for a file
   */
  getFileImportName(file: string, removeExt?: boolean): string {
    const imp = this.getFileImport(file)?.import ?? file;
    return removeExt ? ManifestModuleUtil.withoutSourceExtension(imp) : imp;
  }

  /**
   * Resolve an import name (e.g. @module/path/file) for a type
   */
  getTypeImportName(type: tss.Type, removeExt?: boolean): string | undefined {
    const ogSource = DeclarationUtil.getOptionalPrimaryDeclarationNode(type)?.getSourceFile()?.fileName;
    return ogSource ? this.getFileImportName(ogSource, removeExt) : undefined;
  }

  /**
   * Is the file/import known to the index, helpful for determine ownership
   */
  isKnownFile(fileOrImport: string): boolean {
    return this.getFileImport(fileOrImport) !== undefined;
  }

  /**
   * Get type from element (always unwrapping to original RemoteNode for TS 7.1 Checker)
   * @param value
   */
  getType(value: tss.Type | ts.Node): tss.Type {
    if ('kind' in value) {
      const original = ts.getOriginalNode(value);
      return tss.isRemoteNode(original) ? this.#tsChecker.getTypeAtLocation(original) : this.#tsChecker.getAnyType();
    }
    return value;
  }

  /**
   * Fetch all type arguments for a give type
   */
  getAllTypeArguments(ref: tss.Type): [templateName: string, type: tss.Type][] {
    if (!ref.isTypeReference()) {
      return [];
    }
    const types = this.#tsChecker.getTypeArguments(ref);
    let names: string[] | undefined;
    const first = ref.getSymbol()?.declarations[0]?.resolve();
    if (first && (ts.isClassLikeDeclaration(first) || ts.isInterfaceDeclaration(first) || ts.isTypeAliasDeclaration(first))) {
      names = first.typeParameters?.map(tp => tp.name.text) ?? [];
    }
    return transformCast(types.map((type, i) => [names?.[i] ?? '$', type]));
  }

  /**
   * Resolve the return type for a method
   */
  getReturnType(node: ts.MethodDeclaration): tss.Type {
    const type = this.getType(node);
    const [sig] = type.getCallSignatures();
    return sig ? this.#tsChecker.getReturnTypeOfSignature(sig) : this.#tsChecker.getAnyType();
  }

  /**
   * Get type as a string representation
   */
  getTypeAsString(type: tss.Type): string | undefined {
    return this.#tsChecker.typeToString(this.#tsChecker.getApparentType(type)) || undefined;
  }

  /**
   * Get list of properties
   */
  getPropertiesOfType(type: tss.Type): readonly tss.Symbol[] {
    return this.#tsChecker.getPropertiesOfType(type).filter(property => !UNSAFE_PROPERTIES.includes(property.name));
  }

  /**
   * Resolve an `AnyType` from a `tss.Type` or a `ts.Node`
   */
  resolveType(node: tss.Type | ts.Node | tss.TypeReference, importName: string): AnyType {
    const visited = new VisitCache();
    const resolve = (resType: tss.Type, context?: Omit<ResolverContext, 'node' | 'importName'>): AnyType => {
      const { depth = 0 } = context ?? {};

      if (depth > 20) {
        // Max depth is 20
        throw new Error(`Object structure too nested: ${'kind' in node ? CoreUtil.getNodeText(node) : ''}`);
      }

      const { category, type } = TypeCategorize({ resolver: this, checker: this.#tsChecker, type: resType });
      const typeArguments: readonly tss.Type[] = resType.isTypeReference() ? this.#tsChecker.getTypeArguments(resType) : [];

      let result = TypeBuilder[category].build({
        ...context,
        resolver: this,
        checker: this.#tsChecker,
        type,
        node: node && 'kind' in node ? node : undefined,
        importName
      });

      // Convert via cache if needed
      result = visited.getOrSet(type, result);

      // Recurse
      if (result) {
        result.original = resType;
        result.templateTypeName = context?.templateTypeName;

        try {
          result.description = DocUtil.describeDocs(type).description;
        } catch {}

        const aliasSymbol = type.getAliasSymbol();

        if ('tsTypeArguments' in result) {
          const tsTypeArguments = result.tsTypeArguments!;
          if (typeArguments.length && typeArguments.length === tsTypeArguments.length) {
            result.typeArguments = typeArguments.map((item, i) =>
              resolve(item, { alias: aliasSymbol, templateTypeName: tsTypeArguments[i][0], depth: depth + 1 })
            );
          } else {
            result.typeArguments = tsTypeArguments.map(item =>
              resolve(item[1], { alias: aliasSymbol, templateTypeName: item[0], depth: depth + 1 })
            );
          }
          delete result.tsTypeArguments;
        }
        if ('tsFieldTypes' in result) {
          const fields: Record<string, AnyType> = {};
          for (const [name, fieldInfo] of Object.entries(result.tsFieldTypes ?? {})) {
            fields[name] = resolve(fieldInfo.type, { depth: depth + 1, optional: fieldInfo.optional });
          }
          result.fieldTypes = fields;
          delete result.tsFieldTypes;
        }
        if ('tsSubTypes' in result) {
          result.subTypes = result.tsSubTypes!.map(item => resolve(item, { alias: aliasSymbol, depth: depth + 1 }));
          delete result.tsSubTypes;
        }
        if (isFinalizeType(result.key)) {
          result = TypeBuilder[result.key].finalize?.(transformCast(result)) ?? result;
        }
      }

      return result ?? { key: 'literal', ctor: Object, name: 'object' };
    };

    try {
      return resolve(this.getType(node));
    } catch (error) {
      if (!(error instanceof Error)) {
        throw error;
      }
      console.error!(`Unable to resolve type in ${importName}`, error.stack);
      return { key: 'literal', ctor: Object, name: 'object' };
    }
  }
}
