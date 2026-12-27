import path from 'node:path';

import * as ts from 'typescript/ast';
import * as tss from 'typescript/sync';

import { type IndexedFile, type ManifestIndex, ManifestModuleUtil, toPosix } from '@travetto/manifest';

import { transformCast } from '../types/shared.ts';
import { CoreUtil } from '../util/core.ts';
import { DeclarationUtil } from '../util/declaration.ts';
import { DocUtil } from '../util/doc.ts';
import { TypeBuilder, TypeCategorize } from './builder.ts';
import { VisitCache } from './cache.ts';
import type { AnyType, DecoratorTargetMeta, ResolverContext, TransformResolver } from './types.ts';

const isFinalizeType = (key: string): key is keyof typeof TypeBuilder => key in TypeBuilder;

const UNSAFE_PROPERTIES = ['prototype', 'constructor', '__proto__'];

/**
 * Implementation of TransformResolver
 */
export class SimpleResolver implements TransformResolver {
  #tsChecker: tss.Checker;
  #program: tss.Program;
  #manifestIndex: ManifestIndex;
  #decoratorCache = new Map<number, DecoratorTargetMeta>();

  constructor(tsChecker: tss.Checker, manifestIndex: ManifestIndex, program: tss.Program) {
    this.#tsChecker = tsChecker;
    this.#manifestIndex = manifestIndex;
    this.#program = program;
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
      const file = this.#manifestIndex.getFromImport(moduleImport ?? '')?.outputFilePath;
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
    let sourceFile = path.normalize(file);
    const posixSourceFile = toPosix(sourceFile);
    const isTypings = ManifestModuleUtil.isTypingsFile(posixSourceFile);

    if (isTypings) {
      if (/\/@types\//.test(posixSourceFile) || /\/typescript\/lib\//.test(posixSourceFile)) {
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
    const posixBase = toPosix(base);
    const fast = this.#manifestIndex.getEntry(sourceFile) ?? this.#manifestIndex.getFromImport(posixBase.replace(/^.*node_modules\//, ''));
    if (fast) {
      return fast;
    }

    for (const moduleName of this.#manifestIndex.getModuleList('all')) {
      const module = this.#manifestIndex.getModule(moduleName);
      if (!module) {
        continue;
      }
      for (const prefix of [
        `${module.outputPath}${path.sep}`,
        `${module.sourcePath}${path.sep}dist${path.sep}`,
        `${module.sourcePath}${path.sep}`
      ]) {
        if (base.startsWith(prefix)) {
          const hit = this.#manifestIndex.getFromImport(`${module.name}/${toPosix(base.slice(prefix.length))}`);
          if (hit) {
            return hit;
          }
        }
      }
    }

    if (posixBase.includes('node_modules/')) {
      const afterNodeModules = posixBase.split('node_modules/').at(-1)!;
      const normalized = afterNodeModules.replace(/^((?:@[^/]+\/)?[^/]+)\/dist\//, '$1/');
      return this.#manifestIndex.getFromImport(normalized);
    }

    return undefined;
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
    return (
      this.#manifestIndex.getFromSource(fileOrImport) !== undefined ||
      this.#manifestIndex.getFromImport(fileOrImport) !== undefined ||
      this.getFileImport(fileOrImport) !== undefined
    );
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
      console.error(`Unable to resolve type in ${importName}`, error.stack);
      return { key: 'literal', ctor: Object, name: 'object' };
    }
  }
}
