import { isBuiltin } from 'node:module';

import * as ts from 'typescript/ast';
import * as factory from 'typescript/ast/factory';

import { type IndexedFile, ManifestExtensionUtil, ManifestModuleUtil, PackageUtil, path } from '@travetto/manifest';

import type { AnyType, ManagedType, MappedType, TransformResolver } from './resolver/types.ts';
import type { Import } from './types/shared.ts';
import { ImportUtil } from './util/import.ts';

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
      const relative = path.relative(
        path.dirname(this.#sourceEntry.moduleFile),
        ManifestExtensionUtil.withExtension(targetEntry.moduleFile, 'output')
      );
      file = relative.startsWith('.') ? relative : `./${relative}`;
    } else {
      file = targetEntry?.import ?? this.#resolver.getFileImportName(file);

      if (ManifestModuleUtil.getFileType(file) === 'ts') {
        file = ManifestExtensionUtil.withExtension(file, 'output');
      }

      // Allow for node classes to be imported directly
      if (/@types\/node\//.test(file)) {
        const metadata = ManifestExtensionUtil.getExtensionMetadata(file);
        const builtinPath = file.split('@types/node/')[1];
        const builtinName = metadata?.isTypes ? builtinPath.slice(0, -metadata.ext.length) : builtinPath;
        file = isBuiltin(builtinName)
          ? builtinName.startsWith('node:')
            ? builtinName
            : `node:${builtinName}`
          : PackageUtil.resolveImport(builtinName);
      }
    }

    if (!ManifestExtensionUtil.isTypingsFile(file) && !this.#newImports.has(file)) {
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

      return factory.updateSourceFile(file, [...importStmts, ...file.statements], file.endOfFileToken);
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

  /**
   * Reset the imports into the source file
   */
  finalize(source: ts.SourceFile): ts.SourceFile {
    return this.finalizeNewImports(source) ?? source;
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
