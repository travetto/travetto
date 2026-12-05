import * as ts from 'typescript/ast';
import type * as AstFactory from 'typescript/ast/factory';
import * as tss from 'typescript/sync';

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
    if (tss.isRemoteNode(original)) {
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
    if (target && tss.isRemoteNode(target) && target.pos >= 0) {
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
   * Get `tss.Symbol` from a `tss.Type` or `tss.Symbol`
   */
  static getSymbol(type: tss.Type | tss.Symbol): tss.Symbol | undefined {
    if (type instanceof tss.Symbol) {
      return type;
    }
    return type.getAliasSymbol() ?? type.getSymbol();
  }

  /**
   * Create property access
   */
  static createAccess(
    factory: typeof AstFactory,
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
          ? factory.createElementAccessExpression(
              expr,
              undefined,
              factory.createNumericLiteral(`${value}`, ts.TokenFlags.None),
              ts.NodeFlags.None
            )
          : factory.createPropertyAccessExpression(
              expr,
              undefined,
              typeof value === 'string' ? factory.createIdentifier(value) : value,
              ts.NodeFlags.None
            ),
      factory.createPropertyAccessExpression(
        first,
        undefined,
        typeof second === 'string' ? factory.createIdentifier(second) : second,
        ts.NodeFlags.None
      )
    );
  }

  /**
   * Create a decorator with a given name, and arguments
   */
  static createDecorator(factory: typeof AstFactory, name: ts.Expression, ...contents: (ts.Expression | undefined)[]): ts.Decorator {
    return factory.createDecorator(
      factory.createCallExpression(
        name,
        undefined,
        undefined,
        contents.filter(expr => !!expr),
        ts.NodeFlags.None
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
