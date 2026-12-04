import * as ts from 'typescript/ast';
import type * as AstFactory from 'typescript/ast/factory';
import * as tss from 'typescript/sync';

import { CoreUtil } from './core.ts';

const isNamed = (value: ts.Declaration): value is ts.Declaration & { name: ts.Node } => 'name' in value && !!value.name;

/**
 * Declaration utils
 */
export class DeclarationUtil {
  /**
   * Searches upward from the node until it finds the variable declaration list,
   * and then checks the toString for `const `
   */
  static isConstantDeclaration(node: ts.Node): boolean {
    let current: ts.Node | undefined = ts.getOriginalNode(node);
    while (current && !ts.isVariableDeclarationList(current)) {
      current = current.parent;
    }
    return !!current && !!(current.flags & ts.NodeFlags.Const);
  }

  /**
   * See if a declaration is public
   */
  static isPublic(node: ts.Declaration): boolean {
    return (
      !(ts.getCombinedModifierFlags(node) & ts.ModifierFlags.NonPublicAccessibilityModifier) &&
      (!isNamed(node) || !ts.isPrivateIdentifier(node.name))
    );
  }

  /**
   * Check if a property/parameter declaration is marked optional (`?`)
   */
  static isOptionalDeclaration(node: ts.PropertyDeclaration | ts.PropertySignatureDeclaration | ts.ParameterDeclaration): boolean {
    return ts.isParameterDeclaration(node) ? !!node.questionToken : node.postfixToken?.kind === ts.SyntaxKind.QuestionToken;
  }

  /**
   * Check if a TS 7.1 Type represents a class
   */
  static isClassType(type: tss.Type): boolean {
    return type.isObjectType() && !!(type.objectFlags & tss.ObjectFlags.Class);
  }

  /**
   * Find declaration for a type, symbol or a declaration
   */
  static getDeclarations(type: tss.Type | tss.Symbol | ts.Declaration[]): ts.Declaration[] {
    if (Array.isArray(type)) {
      return type.filter(declaration => !!declaration);
    }
    const symbol = CoreUtil.getSymbol(type);
    if (!symbol) {
      return [];
    }
    return symbol.declarations.map(handle => handle.resolve()).filter((declaration): declaration is ts.Declaration => !!declaration);
  }

  /**
   * Find primary declaration out of a list of declarations
   */
  static getPrimaryDeclarationNode(node: tss.Type | tss.Symbol): ts.Declaration {
    const declarations = this.getDeclarations(node);
    if (!declarations.length) {
      throw new Error('No declarations found for type');
    }
    return declarations[0];
  }

  /**
   * Find primary declaration out of a list of declarations
   */
  static getOptionalPrimaryDeclarationNode(node: tss.Type | tss.Symbol): ts.Declaration | undefined {
    return this.getDeclarations(node)[0];
  }

  /**
   * Resolve the `tss.ObjectFlags`
   */
  static getObjectFlags(type: tss.Type): tss.ObjectFlags {
    return type.isObjectType() ? type.objectFlags : tss.ObjectFlags.None;
  }

  /**
   * Get accessor pair based off of passing in one in
   *
   * @param node
   * @returns
   */
  static getAccessorPair(node: ts.GetAccessorDeclaration | ts.SetAccessorDeclaration): {
    getter?: ts.GetAccessorDeclaration;
    setter?: ts.SetAccessorDeclaration;
  } {
    const pair = {
      getter: ts.isGetAccessorDeclaration(node) ? node : undefined,
      setter: ts.isSetAccessorDeclaration(node) ? node : undefined
    };
    const original = ts.getOriginalNode(node);
    const parent = original.parent ?? node.parent;
    if (parent && ts.isClassDeclaration(parent)) {
      const targetName = CoreUtil.getNodeText(node.name);
      if (targetName) {
        for (const member of parent.members) {
          if (
            (ts.isGetAccessorDeclaration(member) || ts.isSetAccessorDeclaration(member)) &&
            CoreUtil.getNodeText(member.name) === targetName
          ) {
            if (ts.isGetAccessorDeclaration(member)) {
              pair.getter = member;
            } else {
              pair.setter = member;
            }
            if (pair.getter && pair.setter) {
              return pair;
            }
          }
        }
      }
    }
    return pair;
  }

  static isStatic(node: ts.Declaration): boolean {
    return !!(ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Static);
  }

  /**
   * Ensures a constructor exists in the class declaration, synthesizing one if necessary
   */
  static ensureConstructor(factory: typeof AstFactory, node: ts.ClassDeclaration): ts.ClassDeclaration {
    const hasCons = node.members.some(member => ts.isConstructorDeclaration(member));
    if (hasCons) {
      return node;
    }

    const hasParent = node.heritageClauses?.some(clause => clause.token === ts.SyntaxKind.ExtendsKeyword);
    const newConsStatements: ts.Statement[] = [];
    let parameters: ts.ParameterDeclaration[] = [];
    if (hasParent) {
      parameters = [
        factory.createParameterDeclaration(
          undefined,
          factory.createToken(ts.SyntaxKind.DotDotDotToken),
          factory.createIdentifier('args'),
          undefined,
          factory.createArrayTypeNode(factory.createKeywordTypeNode(ts.SyntaxKind.AnyKeyword)),
          undefined
        )
      ];
      newConsStatements.push(
        factory.createExpressionStatement(
          factory.createCallExpression(
            factory.createKeywordExpression(ts.SyntaxKind.SuperKeyword),
            undefined,
            undefined,
            [factory.createSpreadElement(factory.createIdentifier('args'))],
            ts.NodeFlags.None
          )
        )
      );
    }
    const newCons = factory.createConstructorDeclaration(
      undefined,
      undefined,
      parameters,
      undefined,
      factory.createBlock(newConsStatements, true)
    );
    return factory.updateClassDeclaration(node, node.modifiers, node.name, node.typeParameters, node.heritageClauses, [
      ...node.members,
      newCons
    ]);
  }

  /**
   * Calculates the insertion index for constructor statements (after super call, if exists)
   */
  static getConstructorInsertIndex(node: ts.ConstructorDeclaration): number {
    if (node.body) {
      const first = node.body.statements[0];
      if (
        first &&
        ts.isExpressionStatement(first) &&
        ts.isCallExpression(first.expression) &&
        first.expression.expression.kind === ts.SyntaxKind.SuperKeyword
      ) {
        return 1;
      }
    }
    return 0;
  }
}
