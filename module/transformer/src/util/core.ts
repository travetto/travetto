import * as ts from '../ast/index.ts';

const syntheticTextMap = new WeakMap<ts.Node, string>();

/**
 * Core utilities util
 */
export class CoreUtil {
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
    if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) {
      return node.text;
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
   * Get code range of node
   */
  static getRangeOf<T extends ts.Node>(source: ts.SourceFile, value: T | undefined): [start: number, end: number] | undefined {
    const target = value ? ts.getOriginalNode(value) : undefined;
    if (target && ts.isRemoteNode(target) && target.pos >= 0) {
      const start = source.getLineAndCharacterOfPosition(target.getStart(source));
      const end = source.getLineAndCharacterOfPosition(target.getEnd());
      return [start.line + 1, end.line + 1];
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
