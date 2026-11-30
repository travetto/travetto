import { type IndexedFile, type ManifestIndex, ManifestModuleUtil, path } from '@travetto/manifest';

import * as ts from '../ast/index.ts';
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
  #tsChecker: ts.TypeChecker;
  #program: ts.Program;
  #manifestIndex: ManifestIndex;
  #jsDocTagCache = new Map<number, readonly ts.JSDocTagInfo[]>();
  #decoratorCache = new Map<number, DecoratorTargetMeta>();

  constructor(tsChecker: ts.TypeChecker, manifestIndex: ManifestIndex, program: ts.Program) {
    this.#tsChecker = tsChecker;
    this.#manifestIndex = manifestIndex;
    this.#program = program;
    CoreUtil.setTagLookup(symbol => this.getJsDocTags(symbol));
  }

  /**
   * Get type checker
   * @private
   */
  getChecker(): ts.TypeChecker {
    return this.#tsChecker;
  }

  /**
   * Check whether source file is a default TS library file
   */
  isDefaultLibrary(source: ts.SourceFile): boolean {
    return this.#program.isSourceFileDefaultLibrary(source);
  }

  /**
   * Snapshot-cached JSDoc tags for a symbol
   */
  getJsDocTags(symbol: ts.Symbol): readonly ts.JSDocTagInfo[] {
    return this.#jsDocTagCache.getOrInsertComputed(symbol.id, () => symbol.getJsDocTags(this.#tsChecker));
  }

  /**
   * Snapshot-cached decorator target metadata keyed by decorator symbol id
   */
  getDecoratorTarget(symbol: ts.Symbol): DecoratorTargetMeta {
    return this.#decoratorCache.getOrInsertComputed(symbol.id, () => {
      const declaration = DeclarationUtil.getOptionalPrimaryDeclarationNode(symbol);
      const source = declaration?.getSourceFile().fileName;
      const moduleImport = source ? this.getFileImportName(source, true) : undefined;
      const file = this.#manifestIndex.getFromImport(moduleImport ?? '')?.outputFile;
      return {
        file,
        module: file ? moduleImport : undefined,
        targets: DocUtil.readAugments(symbol),
        options: DocUtil.readExample(symbol)
      };
    });
  }

  /**
   * Resolve an import for a file
   */
  getFileImport(file: string): IndexedFile | undefined {
    let sourceFile = path.toPosix(file);

    const type = ManifestModuleUtil.getFileType(file);

    if (type !== 'js' && type !== 'ts') {
      sourceFile = `${sourceFile}${ManifestModuleUtil.SOURCE_DEF_EXT}`;
    }

    const sourceType = ManifestModuleUtil.getFileType(sourceFile);

    return (
      this.#manifestIndex.getEntry(sourceType === 'ts' || sourceType === 'js' ? sourceFile : undefined!) ??
      this.#manifestIndex.getFromImport(ManifestModuleUtil.withoutSourceExtension(sourceFile).replace(/^.*node_modules\//, ''))
    );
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
  getTypeImportName(type: ts.Type, removeExt?: boolean): string | undefined {
    const ogSource = DeclarationUtil.getOptionalPrimaryDeclarationNode(type)?.getSourceFile()?.fileName;
    return ogSource ? this.getFileImportName(ogSource, removeExt) : undefined;
  }

  /**
   * Is the file/import known to the index, helpful for determine ownership
   */
  isKnownFile(fileOrImport: string): boolean {
    return this.#manifestIndex.getFromSource(fileOrImport) !== undefined || this.#manifestIndex.getFromImport(fileOrImport) !== undefined;
  }

  /**
   * Get type from element (always unwrapping to original RemoteNode for TS 7.1 Checker)
   * @param value
   */
  getType(value: ts.Type | ts.Node): ts.Type {
    if ('kind' in value) {
      const original = ts.getOriginalNode(value);
      return ts.isRemoteNode(original) ? this.#tsChecker.getTypeAtLocation(original) : this.#tsChecker.getAnyType();
    }
    return value;
  }

  /**
   * Fetch all type arguments for a give type
   */
  getAllTypeArguments(ref: ts.Type): [templateName: string, type: ts.Type][] {
    if (!ref.isTypeReference()) {
      return [];
    }
    const types = this.#tsChecker.getTypeArguments(ref);
    let names: string[] | undefined;
    const first = ref.getSymbol()?.declarations[0]?.resolve();
    if (first && (ts.isClassLike(first) || ts.isInterfaceDeclaration(first) || ts.isTypeAliasDeclaration(first))) {
      names = first.typeParameters?.map(tp => tp.name.text) ?? [];
    }
    return transformCast(types.map((type, i) => [names?.[i] ?? '$', type]));
  }

  /**
   * Resolve the return type for a method
   */
  getReturnType(node: ts.MethodDeclaration): ts.Type {
    const type = this.getType(node);
    const [sig] = type.getCallSignatures();
    return sig ? this.#tsChecker.getReturnTypeOfSignature(sig) : this.#tsChecker.getAnyType();
  }

  /**
   * Get type as a string representation
   */
  getTypeAsString(type: ts.Type): string | undefined {
    return this.#tsChecker.typeToString(this.#tsChecker.getApparentType(type)) || undefined;
  }

  /**
   * Get list of properties
   */
  getPropertiesOfType(type: ts.Type): readonly ts.Symbol[] {
    return this.#tsChecker.getPropertiesOfType(type).filter(property => !UNSAFE_PROPERTIES.includes(property.name));
  }

  /**
   * Resolve an `AnyType` from a `ts.Type` or a `ts.Node`
   */
  resolveType(node: ts.Type | ts.Node | ts.TypeReference, importName: string): AnyType {
    const visited = new VisitCache();
    const resolve = (resType: ts.Type, context?: Omit<ResolverContext, 'node' | 'importName'>): AnyType => {
      const { depth = 0 } = context ?? {};

      if (depth > 20) {
        // Max depth is 20
        throw new Error(`Object structure too nested: ${'kind' in node ? CoreUtil.getNodeText(node) : ''}`);
      }

      const { category, type } = TypeCategorize(this, resType, { importName });
      const typeArguments: readonly ts.Type[] = resType.isTypeReference() ? this.#tsChecker.getTypeArguments(resType) : [];

      let result = TypeBuilder[category].build(this, type, { ...context, node: node && 'kind' in node ? node : undefined, importName });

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
