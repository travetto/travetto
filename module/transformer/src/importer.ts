import { ManifestModuleUtil, PackageUtil, path } from '@travetto/manifest';

import * as ts from './ast/index.ts';
import type { AnyType, ManagedType, MappedType, TransformResolver } from './resolver/types.ts';
import type { Import } from './types/shared.ts';
import { CoreUtil } from './util/core.ts';
import { ImportUtil } from './util/import.ts';
import { LiteralUtil } from './util/literal.ts';

const D_OR_D_TS_EXT_REGEX = /[.]d([.]ts)?$/;

/**
 * Manages imports within a ts.SourceFile
 */
export class ImportManager {
  #newImports = new Map<string, Import>();
  #imports: Map<string, Import>;
  #idx: Record<string, number> = {};
  #identifiers = new Map<string, ts.Identifier>();
  #importName: string;
  #resolver: TransformResolver;

  source: ts.SourceFile;
  factory: ts.NodeFactory;

  constructor(source: ts.SourceFile, factory: ts.NodeFactory, resolver: TransformResolver) {
    this.#imports = ImportUtil.collectImports(source);
    this.#resolver = resolver;
    this.#importName = this.#resolver.getFileImportName(source.fileName);
    this.source = source;
    this.factory = factory;
  }

  #isValueSymbol(symbol: ts.Symbol | undefined): boolean {
    if (!symbol) {
      return true;
    }
    const checker = this.#resolver.getChecker();
    const resolved = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    if (checker.isUnknownSymbol(resolved)) {
      return true;
    }
    return (resolved.flags & ts.SymbolFlags.Value) !== 0;
  }

  /**
   * Is a known import an untyped file access
   * @param fileOrImport
   */
  #isKnownImport(fileOrImport: ts.Expression | string | undefined): boolean {
    if (fileOrImport && typeof fileOrImport !== 'string') {
      if (ts.isStringLiteral(fileOrImport)) {
        fileOrImport = fileOrImport.text.replace(/['"]/g, '');
      } else {
        return false;
      }
    }

    return fileOrImport ? fileOrImport.startsWith('.') || this.#resolver.isKnownFile(fileOrImport) : false;
  }

  /**
   * Normalize module specifier
   */
  normalizeModuleSpecifier<T extends ts.Expression | undefined>(specifier: T): T {
    if (specifier && ts.isStringLiteral(specifier) && this.#isKnownImport(specifier.text)) {
      const specText = specifier.text.replace(/['"]/g, '');

      const type = ManifestModuleUtil.getFileType(specText);
      if (type === 'js' || type === 'ts') {
        return LiteralUtil.fromLiteral(this.factory, ManifestModuleUtil.withOutputExtension(specText)) as unknown as T;
      } else {
        return LiteralUtil.fromLiteral(this.factory, `${specText}${ManifestModuleUtil.OUTPUT_EXT}`) as unknown as T;
      }
    }
    return specifier;
  }

  /**
   * Produces a unique identifier for a given file
   */
  getIdentifier(file: string, name?: string): ts.Identifier {
    return this.#identifiers.getOrInsertComputed(file, () => {
      if (name) {
        return this.factory.createIdentifier(name);
      } else {
        const key = path.basename(file, path.extname(file)).replace(/\W+/g, '_');
        const suffix = (this.#idx[key] = (this.#idx[key] ?? -1) + 1);
        return this.factory.createIdentifier(`Δ${key}${suffix ? suffix : ''}`);
      }
    });
  }

  /**
   * Import a file if needed, and record it's identifier
   */
  importFile(file: string, name?: string): Import {
    file = this.#resolver.getFileImportName(file);

    if (file.endsWith(ManifestModuleUtil.SOURCE_DEF_EXT) && !file.endsWith(ManifestModuleUtil.TYPINGS_EXT)) {
      file = ManifestModuleUtil.withOutputExtension(file);
    }

    // Allow for node classes to be imported directly
    if (/@types\/node\//.test(file)) {
      file = PackageUtil.resolveImport(file.split('@types/node/')[1].replace(D_OR_D_TS_EXT_REGEX, ''));
    }

    if (!D_OR_D_TS_EXT_REGEX.test(file) && !this.#newImports.has(file)) {
      const identifier = this.getIdentifier(file, name);
      const uniqueName = identifier.text;

      if (this.#imports.has(uniqueName)) {
        // Already imported, be cool
        return this.#imports.get(uniqueName)!;
      }

      const newImport = { path: file, identifier };
      this.#imports.set(uniqueName, newImport);
      this.#newImports.set(file, newImport);
    }
    return this.#newImports.get(file)!;
  }

  /**
   * Import given an external type
   */
  importFromResolved(...types: AnyType[]): void {
    for (const type of types) {
      if (type.key === 'managed' && type.importName && type.importName !== this.#importName) {
        this.importFile(type.importName);
      }
      switch (type.key) {
        case 'managed':
        case 'literal':
          this.importFromResolved(...(type.typeArguments || []));
          break;
        case 'composition':
        case 'tuple':
          this.importFromResolved(...(type.subTypes || []));
          break;
        case 'shape':
          this.importFromResolved(...Object.values(type.fieldTypes));
          break;
      }
    }
  }

  /**
   * Add imports to a source file
   */
  finalizeNewImports(file: ts.SourceFile): ts.SourceFile | undefined {
    if (!this.#newImports.size) {
      return;
    }

    try {
      const importStmts = [...this.#newImports.values()].map(({ path: resolved, identifier }) => {
        const importStmt = this.factory.createImportDeclaration(
          undefined,
          this.factory.createImportClause(undefined, undefined, this.factory.createNamespaceImport(identifier)),
          this.factory.createStringLiteral(resolved)
        );
        return importStmt;
      });

      return CoreUtil.updateSource(this.factory, file, [
        ...importStmts,
        ...file.statements.filter((node: ts.Statement & { remove?: boolean }) => !node.remove) // Exclude culled imports
      ]);
    } catch (error) {
      // Missing import
      if (!(error instanceof Error)) {
        throw error;
      }
      const out = new Error(`${error.message} in ${file.fileName.replace(process.cwd(), '.')}`);
      out.stack = error.stack;
      throw out;
    }
  }

  #collectSpecifierSymbols(statements: readonly ts.Statement[]): Map<ts.Node, ts.Symbol | undefined> {
    const queryNodes: ts.Node[] = [];
    const nodeMap = new Map<ts.Node, ts.Node>();

    const track = (node: ts.Node): void => {
      const original = ts.getOriginalNode(node);
      if (ts.isRemoteNode(original)) {
        queryNodes.push(original);
        nodeMap.set(node, original);
      }
    };

    for (const statement of statements) {
      if (ts.isImportDeclaration(statement) && statement.importClause?.phaseModifier !== ts.SyntaxKind.TypeKeyword) {
        const clause = statement.importClause;
        if (
          clause?.namedBindings &&
          ts.isNamedImports(clause.namedBindings) &&
          (!statement.moduleSpecifier || !ts.isStringLiteral(statement.moduleSpecifier) || this.#isKnownImport(statement.moduleSpecifier))
        ) {
          for (const element of clause.namedBindings.elements) {
            if (!element.isTypeOnly) {
              track(element.name);
            }
          }
        }
      } else if (ts.isExportDeclaration(statement) && !statement.isTypeOnly) {
        if (
          statement.exportClause &&
          ts.isNamedExports(statement.exportClause) &&
          (!statement.moduleSpecifier || !ts.isStringLiteral(statement.moduleSpecifier) || this.#isKnownImport(statement.moduleSpecifier))
        ) {
          for (const element of statement.exportClause.elements) {
            if (!element.isTypeOnly) {
              track(element.name);
            }
          }
        }
      }
    }

    const result = new Map<ts.Node, ts.Symbol | undefined>();
    if (queryNodes.length) {
      const symbols = this.#resolver.getChecker().getSymbolAtLocation(queryNodes);
      const originalToSymbol = new Map<ts.Node, ts.Symbol | undefined>();
      for (let i = 0; i < queryNodes.length; i += 1) {
        originalToSymbol.set(queryNodes[i], symbols[i]);
      }
      for (const [node, original] of nodeMap.entries()) {
        result.set(node, originalToSymbol.get(original));
      }
    }
    return result;
  }

  #filterImports(statement: ts.ImportDeclaration, symbolMap: Map<ts.Node, ts.Symbol | undefined>): ts.ImportDeclaration | undefined {
    const clause = statement.importClause;
    if (!clause) {
      return this.factory.updateImportDeclaration(
        statement,
        statement.modifiers,
        undefined,
        this.normalizeModuleSpecifier(statement.moduleSpecifier),
        statement.attributes
      );
    }

    let nextClause = clause;
    if (
      clause.namedBindings &&
      ts.isNamedImports(clause.namedBindings) &&
      (!statement.moduleSpecifier || !ts.isStringLiteral(statement.moduleSpecifier) || this.#isKnownImport(statement.moduleSpecifier))
    ) {
      const bindings = clause.namedBindings;
      const newBindings: ts.ImportSpecifier[] = [];
      for (const element of bindings.elements) {
        if (!element.isTypeOnly && (!symbolMap.has(element.name) || this.#isValueSymbol(symbolMap.get(element.name)))) {
          newBindings.push(element);
        }
      }
      if (newBindings.length === 0 && !clause.name) {
        return undefined;
      }
      if (newBindings.length !== bindings.elements.length) {
        nextClause = this.factory.updateImportClause(
          clause,
          clause.name,
          newBindings.length ? this.factory.createNamedImports(newBindings) : undefined
        );
      }
    }

    return this.factory.updateImportDeclaration(
      statement,
      statement.modifiers,
      nextClause,
      this.normalizeModuleSpecifier(statement.moduleSpecifier),
      statement.attributes
    );
  }

  #filterExports(statement: ts.ExportDeclaration, symbolMap: Map<ts.Node, ts.Symbol | undefined>): ts.ExportDeclaration | undefined {
    let nextClause = statement.exportClause;
    if (
      statement.exportClause &&
      ts.isNamedExports(statement.exportClause) &&
      (!statement.moduleSpecifier || !ts.isStringLiteral(statement.moduleSpecifier) || this.#isKnownImport(statement.moduleSpecifier))
    ) {
      const bindings = statement.exportClause;
      const newBindings: ts.ExportSpecifier[] = [];
      for (const element of bindings.elements) {
        if (!element.isTypeOnly && (!symbolMap.has(element.name) || this.#isValueSymbol(symbolMap.get(element.name)))) {
          newBindings.push(element);
        }
      }
      if (newBindings.length === 0) {
        return undefined;
      }
      if (newBindings.length !== bindings.elements.length) {
        nextClause = this.factory.createNamedExports(newBindings);
      }
    }

    return this.factory.updateExportDeclaration(
      statement,
      statement.modifiers,
      nextClause,
      this.normalizeModuleSpecifier(statement.moduleSpecifier),
      statement.attributes
    );
  }

  finalizeImportExportExtension(source: ts.SourceFile): ts.SourceFile {
    const symbolMap = this.#collectSpecifierSymbols(source.statements);
    const toAdd: ts.Statement[] = [];

    for (const statement of source.statements) {
      if (ts.isExportDeclaration(statement)) {
        if (!statement.isTypeOnly) {
          const updated = this.#filterExports(statement, symbolMap);
          if (updated) {
            toAdd.push(updated);
          }
        }
      } else if (ts.isImportDeclaration(statement)) {
        if (statement.importClause?.phaseModifier !== ts.SyntaxKind.TypeKeyword) {
          const updated = this.#filterImports(statement, symbolMap);
          if (updated) {
            toAdd.push(updated);
          }
        }
      } else {
        toAdd.push(statement);
      }
    }
    return CoreUtil.updateSource(this.factory, source, toAdd);
  }

  /**
   * Reset the imports into the source file
   */
  finalize(source: ts.SourceFile): ts.SourceFile {
    let node = this.finalizeNewImports(source) ?? source;
    node = this.finalizeImportExportExtension(node) ?? node;
    return node;
  }

  /**
   * Get the identifier and import if needed
   */
  getOrImport(factory: ts.NodeFactory, type: ManagedType | MappedType): ts.Identifier | ts.PropertyAccessExpression {
    const targetName = type.key === 'managed' ? type.name! : type.mappedClassName!;
    // In same file already
    if (type.importName === this.#importName) {
      return factory.createIdentifier(targetName);
    } else {
      const { identifier } = this.#imports.get(type.importName) ?? this.importFile(type.importName);
      return factory.createPropertyAccessExpression(identifier, targetName);
    }
  }
}
