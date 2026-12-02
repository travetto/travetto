import { type ManifestIndex, path } from '@travetto/manifest';

import * as ts from './ast/index.ts';
import { ImportManager } from './importer.ts';
import type { SimpleResolver } from './resolver/service.ts';
import type { AnyType, ForeignType, ManagedType, MappedType } from './resolver/types.ts';
import type { Import } from './types/shared.ts';
import { type DecoratorMeta, ModuleNameSymbol, type State, type Transformer } from './types/visitor.ts';
import { CoreUtil } from './util/core.ts';
import { DeclarationUtil } from './util/declaration.ts';
import { DecoratorUtil } from './util/decorator.ts';
import { DocUtil } from './util/doc.ts';
import { LiteralUtil } from './util/literal.ts';
import { SystemUtil } from './util/system.ts';

function isNode(value: unknown): value is ts.Node {
  return !!value && typeof value === 'object' && 'kind' in value;
}

function hasIdentifierName(node: ts.Node): node is ts.Node & { name: ts.Identifier } {
  return 'name' in node && isNode(node.name) && ts.isIdentifier(node.name);
}

function canRedeclare(node: ts.Node): node is ts.Declaration & { name: ts.Identifier } {
  return (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node)) && !!node.name;
}

const FOREIGN_TYPE_REGISTRY_FILE = '@travetto/runtime/src/function';

type DocTagTarget = ts.Node | ts.Type | ts.Symbol | AnyType;

/**
 * Transformer runtime state
 */
export class TransformerState implements State {
  #resolver: SimpleResolver;
  #imports: ImportManager;
  #moduleIdentifier?: ts.Identifier;
  #syntheticIdentifiers = new Map<string, ts.Identifier>();
  #decorators = new Map<string, ts.PropertyAccessExpression>();
  #decoratorListCache = new WeakMap<ts.Node, DecoratorMeta[]>();

  added = new Map<number, ts.Statement[]>();
  importName: string;
  file: string;
  source: ts.SourceFile;
  factory: ts.NodeFactory;

  constructor(source: ts.SourceFile, factory: ts.NodeFactory, resolver: SimpleResolver) {
    this.#resolver = resolver;
    this.#imports = new ImportManager(source, factory, this.#resolver);
    this.file = path.toPosix(source.fileName);
    this.importName = this.#resolver.getFileImportName(this.file);
    this.source = source;
    this.factory = factory;
  }

  /**
   * Rewrite module specifier normalizing output
   */
  normalizeModuleSpecifier<T extends ts.Expression | undefined>(spec: T): T {
    return this.#imports.normalizeModuleSpecifier(spec);
  }

  /**
   * Get or import the node or external type
   */
  getOrImport(type: ManagedType | MappedType): ts.Identifier | ts.PropertyAccessExpression {
    return this.#imports.getOrImport(this.factory, type);
  }

  /**
   * Import a given file
   */
  importFile(file: string, name?: string): Import {
    return this.#imports.importFile(file, name);
  }

  /**
   * Resolve an `AnyType` from a `ts.Type` or `ts.Node`
   */
  resolveType(node: ts.Type | ts.Node): AnyType {
    const resolved = this.#resolver.resolveType(node, this.importName);
    this.#imports.importFromResolved(resolved);
    return resolved;
  }

  /**
   * Resolve external type
   */
  resolveManagedType(node: ts.Node): ManagedType {
    const resolved = this.resolveType(node);
    if (resolved.key !== 'managed') {
      const file = node.getSourceFile().fileName;
      const source = this.#resolver.getFileImportName(file);
      throw new Error(`Unable to import non-external type: ${this.getText(node)} ${resolved.key}: ${source}`);
    }
    return resolved;
  }

  /**
   * Convert a type to it's identifier, will return undefined if none match
   */
  typeToIdentifier(node: ts.Type | AnyType): ts.Identifier | ts.PropertyAccessExpression | undefined {
    const type = 'flags' in node ? this.resolveType(node) : node;
    switch (type.key) {
      case 'literal':
        return this.factory.createIdentifier(type.ctor!.name);
      case 'managed':
        return this.getOrImport(type);
      case 'shape':
        return;
    }
  }

  /**
   * Resolve the return type
   */
  resolveReturnType(node: ts.MethodDeclaration): AnyType {
    const original = ts.getOriginalNode(node);
    const typeNode = ts.isRemoteNode(original) ? ts.getJSDocReturnType(original) : undefined;
    if (typeNode) {
      const resolved = this.#resolver.getChecker().getTypeFromTypeNode(typeNode);
      return this.resolveType(resolved);
    } else {
      return this.resolveType(this.#resolver.getReturnType(node));
    }
  }

  /**
   * Read all JSDoc tags
   */
  readDocTag(target: DocTagTarget | (DocTagTarget | undefined)[], name: string): string[] {
    const checker = this.#resolver.getChecker();
    const targets = Array.isArray(target) ? target : [target];
    const tags = new Set<string>();
    for (const item of targets) {
      if (!item) {
        continue;
      }
      let found: string[] = [];
      if ('kind' in item) {
        found = DocUtil.readDocTag(item, name);
      } else if ('key' in item) {
        found = item.original ? DocUtil.readDocTag(item.original, name, checker) : [];
      } else {
        found = DocUtil.readDocTag(item, name, checker);
      }
      for (const value of found) {
        tags.add(value);
      }
    }
    return [...tags];
  }

  /**
   * Read all JSDoc tags as a list, with split support
   */
  readDocTagList(target: DocTagTarget | (DocTagTarget | undefined)[], name: string): string[] {
    return this.readDocTag(target, name)
      .flatMap(tag => tag.split(/\s*,\s*/g))
      .map(tag => tag.replace(/`/g, ''))
      .filter(tag => !!tag);
  }

  /**
   * Import a decorator, generally to handle erasure
   */
  importDecorator(location: string, name: string): ts.PropertyAccessExpression {
    return this.#decorators.getOrInsertComputed(`${location}:${name}`, () => {
      const ref = this.#imports.importFile(location);
      const identifier = this.factory.createIdentifier(name);
      return this.factory.createPropertyAccessExpression(ref.identifier, identifier);
    });
  }

  /**
   * Create a decorator to add functionality to a declaration
   */
  createDecorator(location: string, name: string, ...contents: (ts.Expression | undefined)[]): ts.Decorator {
    return CoreUtil.createDecorator(this.factory, this.importDecorator(location, name), ...contents);
  }

  /**
   * Read a decorator's metadata
   */
  getDecoratorMeta(decorator: ts.Decorator): DecoratorMeta | undefined {
    const identifier = DecoratorUtil.getDecoratorIdentifier(decorator);
    const type = this.#resolver.getType(identifier);
    const symbol = CoreUtil.getSymbol(type);
    const targetMeta = symbol ? this.#resolver.getDecoratorTarget(symbol) : {};
    const name = identifier ? identifier.text : undefined;

    if (identifier && name) {
      return {
        decorator,
        identifier,
        file: targetMeta.file,
        module: targetMeta.module,
        targets: targetMeta.targets,
        name,
        options: targetMeta.options
      };
    }
  }

  /**
   * Get list of all #decorators for a node
   */
  getDecoratorList(node: ts.Node): DecoratorMeta[] {
    return this.#decoratorListCache.getOrInsertComputed(node, () =>
      (ts.getDecorators(node) ?? []).map(decorator => this.getDecoratorMeta(decorator)).filter(metadata => !!metadata)
    );
  }

  /**
   * Get all declarations for a node
   */
  getDeclarations(node: ts.Node): ts.Declaration[] {
    return DeclarationUtil.getDeclarations(this.#resolver.getType(node));
  }

  /**
   * Register statement for inclusion in final output
   * @param added
   * @param before
   */
  addStatements(added: ts.Statement[], before?: ts.Node | number): void {
    const statements = this.source.statements.slice(0);
    let idx = statements.length + 1000;

    if (before && typeof before !== 'number') {
      let node = ts.getOriginalNode(before);
      while (node && node.parent && !ts.isSourceFile(node.parent) && node !== node.parent) {
        node = node.parent;
      }
      if (!ts.isStatement(node)) {
        throw new Error('Unable to find statement at top level');
      }
      if (node && node.parent && ts.isSourceFile(node.parent) && statements.indexOf(node) >= 0) {
        idx = statements.indexOf(node) - 1;
      }
    } else if (before !== undefined) {
      idx = before;
    }
    this.added.getOrInsert(idx, []).push(...added);
  }

  /**
   * Finalize the source file for emission
   */
  finalize(source: ts.SourceFile): ts.SourceFile {
    return this.#imports.finalize(source);
  }

  /**
   * From literal
   */
  fromLiteral<T extends ts.Expression>(value: T): T;
  fromLiteral(value: undefined): ts.Identifier;
  fromLiteral(value: null): ts.NullLiteral;
  fromLiteral(value: object): ts.ObjectLiteralExpression;
  fromLiteral(value: unknown[]): ts.ArrayLiteralExpression;
  fromLiteral(value: string | boolean | number): ts.LiteralExpression;
  fromLiteral(value: unknown): ts.Node {
    return LiteralUtil.fromLiteral(this.factory, value!);
  }

  /**
   * Extend
   */
  extendObjectLiteral(source: object | ts.Expression, ...rest: (object | ts.Expression)[]): ts.ObjectLiteralExpression {
    return LiteralUtil.extendObjectLiteral(this.factory, source, ...rest);
  }

  /**
   * Create property access
   */
  createAccess(
    first: string | ts.Expression,
    second: string | ts.Identifier,
    ...items: (string | number | ts.Identifier)[]
  ): ts.Expression {
    return CoreUtil.createAccess(this.factory, first, second, ...items);
  }

  /**
   * Create a static field for a class
   */
  createStaticField(name: string, value: ts.Expression): ts.PropertyDeclaration {
    return CoreUtil.createStaticField(this.factory, name, value);
  }

  /**
   * Read source text for a node within this source file
   */
  getText(node: ts.Node): string {
    return CoreUtil.getNodeText(node, this.source);
  }

  /**
   * Get 1-based line range for a node within this source file
   */
  getRange(node: ts.Node | undefined): [start: number, end: number] | undefined {
    return CoreUtil.getRangeOf(this.source, node);
  }

  /**
   * Get 1-based start line number for a node within this source file
   */
  getLine(node: ts.Node): number {
    return this.getRange(node)?.[0] ?? 0;
  }

  /**
   * Create identifier from node or text
   * @param name
   */
  createIdentifier(name: string | ts.Node): ts.Identifier {
    return this.factory.createIdentifier(typeof name === 'string' ? name : this.getText(name));
  }

  /**
   * Gets the module identifier target
   */
  getModuleIdentifierTarget(): [string | undefined, string] {
    const entry = this.#resolver.getFileImport(this.source.fileName);
    return [entry?.module, entry?.relativeFile ?? ''];
  }

  /**
   * Build a class identifier string
   */
  buildClassId(text: string): string {
    const [module, source] = this.getModuleIdentifierTarget();
    return `${module}:${source}#${text}`;
  }

  /**
   * Get filename identifier, regardless of module system
   */
  getModuleIdentifier(): ts.Expression {
    if (this.#moduleIdentifier === undefined) {
      this.#moduleIdentifier = this.factory.createUniqueName('Δm');
      const declaration = this.factory.createVariableDeclaration(
        this.#moduleIdentifier,
        undefined,
        undefined,
        this.fromLiteral(this.getModuleIdentifierTarget())
      );
      this.addStatements(
        [this.factory.createVariableStatement([], this.factory.createVariableDeclarationList([declaration], ts.NodeFlags.Const))],
        -1
      );
    }
    return this.#moduleIdentifier;
  }

  /**
   * Find decorator, relative to registered key
   * @param state
   * @param node
   * @param name
   * @param module
   */
  findDecorator(input: string | Transformer, node: ts.Node, name: string, module?: string): ts.Decorator | undefined {
    module = module?.replace(/[.]ts$/, ''); // Replace extension if exists
    const targetScope = typeof input === 'string' ? input : input[ModuleNameSymbol]!;
    const target = `${targetScope}:${name}`;
    const list = this.getDecoratorList(node);
    return list.find(item => item.targets?.includes(target) && (!module || (item.name === name && item.module === module)))?.decorator;
  }

  /**
   * Generate unique identifier for node
   * @param node
   * @param type
   */
  generateUniqueIdentifier(node: ts.Node, type: AnyType, suffix?: string): string {
    let unique: string[] = [];
    let name = type.name && !type.name.startsWith('_') ? type.name : '';
    if (!name && hasIdentifierName(node)) {
      name = node.name.text;
    }
    name ||= 'Shape';

    try {
      // Tie to source location if possible
      const tgt = DeclarationUtil.getPrimaryDeclarationNode(type.original!);
      const targetSource = tgt.getSourceFile();
      const fileName = targetSource.fileName;

      if (fileName === this.source.fileName) {
        // if in same file suffix with location
        let child: ts.Node = tgt;
        while (child && !ts.isSourceFile(child)) {
          if (canRedeclare(child) || ts.isMethodDeclaration(child) || ts.isParameter(child)) {
            unique.push(CoreUtil.getNodeText(child.name, targetSource));
          }
          child = child.parent;
        }

        if (!unique.length) {
          unique.push(targetSource.getLineAndCharacterOfPosition(tgt.getStart(targetSource)).line.toString());
        }
      } else {
        // Otherwise treat it as external and add nothing to it
      }
    } catch {
      unique = [type.name ?? 'unknown']; // Type is only unique piece
    }

    if (unique.length) {
      // Make unique to file
      unique.unshift(this.#resolver.getFileImportName(this.source.fileName));
      return `${name}__${SystemUtil.naiveHashString(unique.join(':'), 12)}${suffix || ''}`;
    } else {
      return name;
    }
  }

  /**
   * Register synthetic identifier
   */
  registerIdentifier(id: string): [identifier: ts.Identifier, exists: boolean] {
    let exists = true;
    const resolved = this.#syntheticIdentifiers.getOrInsertComputed(id, () => {
      exists = false;
      return this.factory.createIdentifier(id);
    });
    return [resolved, exists];
  }

  /**
   * Find a method declaration, by name
   * @param cls
   * @param method
   */
  findMethodByName(cls: ts.ClassLikeDeclaration | ts.Type, method: string): ts.MethodDeclaration | undefined {
    if ('kind' in cls) {
      return cls.members.find(
        (value): value is ts.MethodDeclaration => ts.isMethodDeclaration(value) && ts.isIdentifier(value.name) && value.name.text === method
      );
    } else {
      const properties = this.#resolver.getPropertiesOfType(cls);
      for (const property of properties) {
        const declaration = property.declarations[0]?.resolve();
        if (declaration && property.name === method && ts.isMethodDeclaration(declaration)) {
          return declaration;
        }
      }
    }
  }

  /**
   * Get import name for a given file
   * @param file
   */
  getFileImportName(file: string): string {
    return this.#resolver.getFileImportName(file);
  }

  /**
   * Produce a foreign target type
   */
  getForeignTarget(typeOrClassId: ForeignType | string): ts.Expression {
    const file = this.importFile(FOREIGN_TYPE_REGISTRY_FILE);
    return this.factory.createCallExpression(
      this.createAccess(file.identifier, this.factory.createIdentifier('foreignType')),
      [],
      [this.fromLiteral(typeof typeOrClassId === 'string' ? typeOrClassId : typeOrClassId.classId)]
    );
  }

  /**
   * Return a concrete type the given type of a node
   */
  getConcreteType(node: ts.Node, fallback?: ts.Expression): ts.Expression {
    const type = this.resolveType(node);
    try {
      if (type.key === 'managed') {
        return this.getOrImport(type);
      } else if (type.key === 'foreign') {
        return this.getForeignTarget(type);
      } else {
        const targetId = this.buildClassId(this.getText(node));
        if (this.#resolver.isKnownFile(node.getSourceFile().fileName)) {
          return this.getForeignTarget(targetId);
        } else {
          throw new Error(`Unable to import non - external type: ${this.getText(node)} ${type.key}: ${targetId} `);
        }
      }
    } catch (err) {
      if (fallback) {
        return fallback;
      } else {
        throw err;
      }
    }
  }

  /**
   * Get apparent type of requested field
   */
  getApparentTypeOfField(value: ts.Type, field: string): AnyType | undefined {
    const checker = this.#resolver.getChecker();
    const property = checker
      .getApparentType(value)
      .getApparentProperties()
      .find(item => item.name === field);
    return property ? this.resolveType(checker.getTypeOfSymbol(property)) : undefined;
  }
}
