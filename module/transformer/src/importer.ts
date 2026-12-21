import * as ts from 'typescript/ast';
import * as factory from 'typescript/ast/factory';
import * as tss from 'typescript/sync';

import { type IndexedFile, ManifestModuleUtil, PackageUtil, path } from '@travetto/manifest';

import type { AnyType, ManagedType, MappedType, TransformResolver } from './resolver/types.ts';
import type { Import } from './types/shared.ts';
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
  #sourceEntry: IndexedFile | undefined;
  #resolver: TransformResolver;

  source: ts.SourceFile;

  constructor(source: ts.SourceFile, resolver: TransformResolver) {
    this.#imports = ImportUtil.collectImports(source);
    this.#resolver = resolver;
    this.#sourceEntry = this.#resolver.getFileImport(source.fileName);
    this.#importName = this.#sourceEntry?.import ?? this.#resolver.getFileImportName(source.fileName);
    this.source = source;
  }

  #isValueSymbol(symbol: tss.Symbol | undefined): boolean {
    if (!symbol) {
      return true;
    }
    const checker = this.#resolver.getChecker();
    const resolved = symbol.flags & tss.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    if (checker.isUnknownSymbol(resolved)) {
      return true;
    }
    return (resolved.flags & tss.SymbolFlags.Value) !== 0;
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
      const specifierText = specifier.text.replace(/['"]/g, '');

      let normalizedText: string | undefined;
      if (specifierText.startsWith('.') && this.#sourceEntry) {
        const resolvedSource = path.resolve(path.dirname(this.#sourceEntry.sourceFile), specifierText);
        const targetEntry = this.#resolver.getFileImport(resolvedSource);
        if (
          targetEntry &&
          ManifestModuleUtil.withoutSourceExtension(targetEntry.sourceFile) === ManifestModuleUtil.withoutSourceExtension(resolvedSource)
        ) {
          const relative = path.toPosix(path.relative(path.dirname(this.#sourceEntry.outputFile), targetEntry.outputFile));
          normalizedText = relative.startsWith('.') ? relative : `./${relative}`;
        }
      }

      if (!normalizedText) {
        const type = ManifestModuleUtil.getFileType(specifierText);
        normalizedText =
          type === 'js' || type === 'ts'
            ? ManifestModuleUtil.withOutputExtension(specifierText)
            : `${specifierText}${ManifestModuleUtil.OUTPUT_EXT}`;
      }

      if (normalizedText === specifier.text) {
        return specifier;
      }
      return LiteralUtil.fromLiteral(factory, normalizedText) as unknown as T;
    }
    return specifier;
  }

  /**
   * Produces a unique identifier for a given file
   */
  getIdentifier(file: string, name?: string): ts.Identifier {
    return this.#identifiers.getOrInsertComputed(file, () => {
      if (name) {
        return factory.createIdentifier(name);
      } else {
        const key = path.basename(file, path.extname(file)).replace(/\W+/g, '_');
        const suffix = (this.#idx[key] = (this.#idx[key] ?? -1) + 1);
        return factory.createIdentifier(`Δ${key}${suffix ? suffix : ''}`);
      }
    });
  }

  /**
   * Import a file if needed, and record it's identifier
   */
  importFile(file: string, name?: string): Import {
    const targetEntry = this.#resolver.getFileImport(file);

    if (targetEntry && this.#sourceEntry && targetEntry.module === this.#sourceEntry.module) {
      const relative = path.toPosix(path.relative(path.dirname(this.#sourceEntry.outputFile), targetEntry.outputFile));
      file = relative.startsWith('.') ? relative : `./${relative}`;
    } else {
      file = targetEntry?.import ?? this.#resolver.getFileImportName(file);

      if (file.endsWith(ManifestModuleUtil.SOURCE_DEF_EXT) && !file.endsWith(ManifestModuleUtil.TYPINGS_EXT)) {
        file = ManifestModuleUtil.withOutputExtension(file);
      }

      // Allow for node classes to be imported directly
      if (/@types\/node\//.test(file)) {
        file = PackageUtil.resolveImport(file.split('@types/node/')[1].replace(D_OR_D_TS_EXT_REGEX, ''));
      }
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
        const importStmt = factory.createImportDeclaration(
          undefined,
          factory.createImportClause(undefined, undefined, factory.createNamespaceImport(identifier)),
          factory.createStringLiteral(resolved, ts.TokenFlags.None)
        );
        return importStmt;
      });

      return factory.updateSourceFile(
        file,
        [
          ...importStmts,
          ...file.statements.filter((node: ts.Statement & { remove?: boolean }) => !node.remove) // Exclude culled imports
        ],
        file.endOfFileToken
      );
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

  #isFilterableModule(specifier: ts.Expression | undefined): boolean {
    return !specifier || !ts.isStringLiteral(specifier) || this.#isKnownImport(specifier);
  }

  #getFilterableSpecifiers(statement: ts.Statement): readonly (ts.ImportSpecifier | ts.ExportSpecifier)[] | undefined {
    if (ts.isImportDeclaration(statement)) {
      const bindings =
        statement.importClause?.phaseModifier !== ts.SyntaxKind.TypeKeyword ? statement.importClause?.namedBindings : undefined;
      return bindings && ts.isNamedImports(bindings) && this.#isFilterableModule(statement.moduleSpecifier) ? bindings.elements : undefined;
    }
    if (ts.isExportDeclaration(statement)) {
      const clause = !statement.isTypeOnly ? statement.exportClause : undefined;
      return clause && ts.isNamedExports(clause) && this.#isFilterableModule(statement.moduleSpecifier) ? clause.elements : undefined;
    }
  }

  #filterSpecifiers<T extends ts.ImportSpecifier | ts.ExportSpecifier>(
    elements: readonly T[],
    symbolMap: Map<ts.Node, tss.Symbol | undefined>
  ): T[] {
    return elements.filter(
      element => !element.isTypeOnly && (!symbolMap.has(element.name) || this.#isValueSymbol(symbolMap.get(element.name)))
    );
  }

  #collectSpecifierSymbols(statements: readonly ts.Statement[]): Map<ts.Node, tss.Symbol | undefined> {
    const nodes: ts.Node[] = [];
    const queryNodes: ts.Node[] = [];

    for (const statement of statements) {
      for (const element of this.#getFilterableSpecifiers(statement) ?? []) {
        if (!element.isTypeOnly) {
          const original = ts.getOriginalNode(element.name);
          if (tss.isRemoteNode(original)) {
            nodes.push(element.name);
            queryNodes.push(original);
          }
        }
      }
    }

    const result = new Map<ts.Node, tss.Symbol | undefined>();
    if (queryNodes.length) {
      const symbols = this.#resolver.getChecker().getSymbolAtLocation(queryNodes);
      for (let index = 0; index < nodes.length; index += 1) {
        result.set(nodes[index], symbols[index]);
      }
    }
    return result;
  }

  #filterImports(statement: ts.ImportDeclaration, symbolMap: Map<ts.Node, tss.Symbol | undefined>): ts.ImportDeclaration | undefined {
    let clause = statement.importClause;
    if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings) && this.#isFilterableModule(statement.moduleSpecifier)) {
      const elements = clause.namedBindings.elements;
      const filtered = this.#filterSpecifiers(elements, symbolMap);
      if (filtered.length === 0 && !clause.name) {
        return undefined;
      }
      if (filtered.length !== elements.length) {
        clause = factory.updateImportClause(clause, clause.name, filtered.length ? factory.createNamedImports(filtered) : undefined);
      }
    }

    const moduleSpecifier = this.normalizeModuleSpecifier(statement.moduleSpecifier);
    if (clause === statement.importClause && moduleSpecifier === statement.moduleSpecifier) {
      return statement;
    }

    return factory.updateImportDeclaration(statement, statement.modifiers, clause, moduleSpecifier, statement.attributes);
  }

  #filterExports(statement: ts.ExportDeclaration, symbolMap: Map<ts.Node, tss.Symbol | undefined>): ts.ExportDeclaration | undefined {
    let clause = statement.exportClause;
    if (clause && ts.isNamedExports(clause) && this.#isFilterableModule(statement.moduleSpecifier)) {
      const elements = clause.elements;
      const filtered = this.#filterSpecifiers(elements, symbolMap);
      if (filtered.length === 0) {
        return undefined;
      }
      if (filtered.length !== elements.length) {
        clause = factory.createNamedExports(filtered);
      }
    }

    const moduleSpecifier = this.normalizeModuleSpecifier(statement.moduleSpecifier);
    if (clause === statement.exportClause && moduleSpecifier === statement.moduleSpecifier) {
      return statement;
    }

    return factory.updateExportDeclaration(statement, statement.modifiers, clause, moduleSpecifier, statement.attributes);
  }

  finalizeImportExportExtension(source: ts.SourceFile): ts.SourceFile {
    const symbolMap = this.#collectSpecifierSymbols(source.statements);
    const toAdd: ts.Statement[] = [];
    let changed = false;

    for (const statement of source.statements) {
      if (ts.isExportDeclaration(statement)) {
        if (!statement.isTypeOnly) {
          const updated = this.#filterExports(statement, symbolMap);
          if (updated) {
            if (updated !== statement) {
              changed = true;
            }
            toAdd.push(updated);
          } else {
            changed = true;
          }
        } else {
          changed = true;
        }
      } else if (ts.isImportDeclaration(statement)) {
        if (statement.importClause?.phaseModifier !== ts.SyntaxKind.TypeKeyword) {
          const updated = this.#filterImports(statement, symbolMap);
          if (updated) {
            if (updated !== statement) {
              changed = true;
            }
            toAdd.push(updated);
          } else {
            changed = true;
          }
        } else {
          changed = true;
        }
      } else {
        toAdd.push(statement);
      }
    }
    return changed ? factory.updateSourceFile(source, toAdd, source.endOfFileToken) : source;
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
  getOrImport(type: ManagedType | MappedType): ts.Identifier | ts.PropertyAccessExpression {
    const targetName = type.key === 'managed' ? type.name! : type.mappedClassName!;
    // In same file already
    if (type.importName === this.#importName) {
      return factory.createIdentifier(targetName);
    } else {
      const { identifier } = this.#imports.get(type.importName) ?? this.importFile(type.importName);
      return factory.createPropertyAccessExpression(identifier, undefined, factory.createIdentifier(targetName), ts.NodeFlags.None);
    }
  }
}
