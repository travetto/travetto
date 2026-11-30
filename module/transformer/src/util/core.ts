import * as ts from '../ast/index.ts';

type TagLookup = (symbol: ts.Symbol) => readonly ts.JSDocTagInfo[];

const syntheticTextMap = new WeakMap<ts.Node, string>();

/**
 * Core utilities util
 */
export class CoreUtil {
  static #tagLookup?: TagLookup;

  /**
   * Register the active snapshot's cached JSDoc tag lookup
   */
  static setTagLookup(lookup?: TagLookup): void {
    this.#tagLookup = lookup;
  }
  /**
   * Store synthetic source text for generated AST nodes (replaces monkey-patching `.getText`)
   */
  static setSyntheticText<T extends ts.Node>(node: T, text: string): T {
    syntheticTextMap.set(node, text);
    return node;
  }

  /**
   * Read source text for either synthetic or remote AST nodes
   */
  static getNodeText(node: ts.Node, sourceFile?: ts.SourceFile): string {
    const synthetic = syntheticTextMap.get(node);
    if (synthetic !== undefined) {
      return synthetic;
    }
    const original = ts.getOriginalNode(node);
    const syntheticOriginal = syntheticTextMap.get(original);
    if (syntheticOriginal !== undefined) {
      return syntheticOriginal;
    }
    if (ts.isRemoteNode(original)) {
      return original.getText(sourceFile);
    }
    return '';
  }

  /**
   * See if inbound node has an original property
   */
  static hasOriginal(value: ts.Node): boolean {
    return ts.getOriginalNode(value) !== value;
  }

  /**
   * See if type has target
   */
  static hasTarget(value: ts.Type): boolean {
    return value.isTypeReference();
  }

  /**
   * Get code range of node
   */
  static getRangeOf<T extends ts.Node>(source: ts.SourceFile, value: T | undefined): [start: number, end: number] | undefined {
    const target = value ? ts.getOriginalNode(value) : undefined;
    if (target && ts.isRemoteNode(target) && target.pos >= 0) {
      const start = ts.getLineAndCharacterOfPosition(source, target.getStart(source));
      const end = ts.getLineAndCharacterOfPosition(source, target.getEnd());
      return [start.line + 1, end.line + 1];
    }
  }

  /**
   * Find the primary argument of a call expression, or decorator.
   */
  static findArgument<T extends ts.Expression = ts.Expression>(
    node: ts.CallExpression | undefined,
    pred: (expr: ts.Expression) => expr is T
  ): T | undefined {
    if (node?.arguments?.length) {
      return node.arguments.find(pred);
    }
  }

  /**
   * Find the first argument of a call expression, or decorator.
   */
  static firstArgument(node: ts.CallExpression | undefined): ts.Expression | undefined {
    if (node?.arguments?.length) {
      return node.arguments[0];
    }
  }

  /**
   * Create a static field for a class
   */
  static createStaticField(factory: ts.NodeFactory, name: string, value: ts.Expression): ts.PropertyDeclaration {
    return factory.createPropertyDeclaration([factory.createToken(ts.SyntaxKind.StaticKeyword)], name, undefined, undefined, value);
  }

  /**
   * Get `ts.Symbol` from a `ts.Type` or `ts.Symbol`
   */
  static getSymbol(type: ts.Type | ts.Symbol): ts.Symbol | undefined {
    if ('escapedName' in type) {
      return type;
    }
    return type.getAliasSymbol() ?? type.getSymbol();
  }

  /**
   * Read JSDoc tag infos for a type or symbol via the active snapshot lookup
   */
  static getSymbolTags(type: ts.Type | ts.Symbol): readonly ts.JSDocTagInfo[] {
    const symbol = this.getSymbol(type);
    return symbol ? (this.#tagLookup?.(symbol) ?? []) : [];
  }

  /**
   * Updates source
   * @param source
   * @param statements
   */
  static updateSource(
    factory: ts.NodeFactory,
    source: ts.SourceFile,
    statements: ts.NodeArray<ts.Statement> | ts.Statement[]
  ): ts.SourceFile {
    return factory.updateSourceFile(source, statements);
  }

  /**
   * Create property access
   */
  static createAccess(
    factory: ts.NodeFactory,
    first: string | ts.Expression,
    second: string | ts.Identifier,
    ...items: (string | number | ts.Identifier)[]
  ): ts.Expression {
    if (typeof first === 'string') {
      first = factory.createIdentifier(first);
    }
    return items.reduce<ts.Expression>(
      (expr, value) =>
        typeof value === 'number'
          ? factory.createElementAccessExpression(expr, value)
          : factory.createPropertyAccessExpression(expr, value),
      factory.createPropertyAccessExpression(first, second)
    );
  }

  /**
   * Create a decorator with a given name, and arguments
   */
  static createDecorator(factory: ts.NodeFactory, name: ts.Expression, ...contents: (ts.Expression | undefined)[]): ts.Decorator {
    return factory.createDecorator(
      factory.createCallExpression(
        name,
        undefined,
        contents.filter(expr => !!expr)
      )
    );
  }

  /**
   * Is declaration abstract?
   */
  static isAbstract(node: ts.Declaration): boolean {
    return !!(ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Abstract);
  }
}
