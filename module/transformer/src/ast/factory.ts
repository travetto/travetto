import {
  type ArrayLiteralExpression,
  type AsteriskToken,
  type BigIntLiteral,
  type BindingName,
  type Block,
  type CallExpression,
  type ClassDeclaration,
  type ClassElement,
  type ClassStaticBlockDeclaration,
  type ConstructorDeclaration,
  type DotDotDotToken,
  type ElementAccessExpression,
  type ExclamationToken,
  type Expression,
  type FunctionBody,
  type FunctionDeclaration,
  type GetAccessorDeclaration,
  type HeritageClause,
  type Identifier,
  type KeywordExpression,
  type MemberName,
  type ModifierLike,
  NodeFlags,
  type NumericLiteral,
  type ObjectLiteralElementLike,
  type ObjectLiteralExpression,
  type ParameterDeclaration,
  type PrefixUnaryExpression,
  type PropertyAccessExpression,
  type PropertyAssignment,
  type PropertyDeclaration,
  type PropertyName,
  type QuestionDotToken,
  type QuestionToken,
  type RegularExpressionLiteral,
  type SetAccessorDeclaration,
  type SourceFile,
  type Statement,
  type StringLiteral,
  SyntaxKind,
  TokenFlags,
  type TypeNode,
  type TypeParameterDeclaration,
  type VariableDeclaration,
  type VariableDeclarationList
} from 'typescript/ast';
import * as factory from 'typescript/ast/factory';

const VALID_IDENTIFIER_PATTERN = /^[A-Za-z_$][\w$]*$/;

const toPropertyName = (name: string | PropertyName): PropertyName =>
  typeof name !== 'string'
    ? name
    : VALID_IDENTIFIER_PATTERN.test(name)
      ? factory.createIdentifier(name)
      : factory.createStringLiteral(name, TokenFlags.None);

const toMemberName = (name: string | MemberName): MemberName => (typeof name === 'string' ? factory.createIdentifier(name) : name);

const toIdentifier = (name: string | Identifier): Identifier => (typeof name === 'string' ? factory.createIdentifier(name) : name);

/**
 * Create an ergonomic AST node factory delegating pass-throughs to `typescript/ast/factory`
 */
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function createAstFactory() {
  let uniqueCounter = 0;

  return {
    ...factory,
    createUniqueName(prefix: string): Identifier {
      uniqueCounter += 1;
      return factory.createIdentifier(`${prefix}_${uniqueCounter}`);
    },
    createStringLiteral(text: string, tokenFlags = TokenFlags.None): StringLiteral {
      return factory.createStringLiteral(text, tokenFlags);
    },
    createNumericLiteral(value: string | number, tokenFlags = TokenFlags.None): NumericLiteral {
      return factory.createNumericLiteral(`${value}`, tokenFlags);
    },
    createBigIntLiteral(value: string | bigint, tokenFlags = TokenFlags.None): BigIntLiteral {
      const text = `${value}`;
      return factory.createBigIntLiteral(text.endsWith('n') ? text : `${text}n`, tokenFlags);
    },
    createRegularExpressionLiteral(text: string, tokenFlags = TokenFlags.None): RegularExpressionLiteral {
      return factory.createRegularExpressionLiteral(text, tokenFlags);
    },
    createTrue(): KeywordExpression<SyntaxKind.TrueKeyword> {
      return factory.createKeywordExpression(SyntaxKind.TrueKeyword);
    },
    createFalse(): KeywordExpression<SyntaxKind.FalseKeyword> {
      return factory.createKeywordExpression(SyntaxKind.FalseKeyword);
    },
    createNull(): KeywordExpression<SyntaxKind.NullKeyword> {
      return factory.createKeywordExpression(SyntaxKind.NullKeyword);
    },
    createThis(): KeywordExpression<SyntaxKind.ThisKeyword> {
      return factory.createKeywordExpression(SyntaxKind.ThisKeyword);
    },
    createSuper(): KeywordExpression<SyntaxKind.SuperKeyword> {
      return factory.createKeywordExpression(SyntaxKind.SuperKeyword);
    },
    createPrefixMinus(operand: Expression): PrefixUnaryExpression {
      return factory.createPrefixUnaryExpression(SyntaxKind.MinusToken, operand);
    },
    createCallExpression(
      expression: Expression,
      typeArguments?: readonly TypeNode[],
      argumentsList: readonly Expression[] = [],
      questionDotToken?: QuestionDotToken,
      flags = NodeFlags.None
    ): CallExpression {
      return factory.createCallExpression(expression, questionDotToken, typeArguments, argumentsList, flags);
    },
    updateCallExpression(
      node: CallExpression,
      expression: Expression,
      typeArguments?: readonly TypeNode[],
      argumentsList: readonly Expression[] = []
    ): CallExpression {
      return factory.updateCallExpression(node, expression, node.questionDotToken, typeArguments, argumentsList);
    },
    createPropertyAccessExpression(
      expression: Expression,
      name: string | MemberName,
      questionDotToken?: QuestionDotToken,
      flags = NodeFlags.None
    ): PropertyAccessExpression {
      return factory.createPropertyAccessExpression(expression, questionDotToken, toMemberName(name), flags);
    },
    createElementAccessExpression(
      expression: Expression,
      index: number | Expression,
      questionDotToken?: QuestionDotToken,
      flags = NodeFlags.None
    ): ElementAccessExpression {
      const argumentExpression = typeof index === 'number' ? factory.createNumericLiteral(`${index}`, TokenFlags.None) : index;
      return factory.createElementAccessExpression(expression, questionDotToken, argumentExpression, flags);
    },
    createArrayLiteralExpression(elements: readonly Expression[] = [], multiLine?: boolean): ArrayLiteralExpression {
      return factory.createArrayLiteralExpression(elements, multiLine);
    },
    createObjectLiteralExpression(properties: readonly ObjectLiteralElementLike[] = [], multiLine?: boolean): ObjectLiteralExpression {
      return factory.createObjectLiteralExpression(properties, multiLine);
    },
    createPropertyAssignment(name: string | PropertyName, initializer: Expression): PropertyAssignment {
      return factory.createPropertyAssignment(undefined, toPropertyName(name), undefined, undefined, initializer);
    },
    createBlock(statements: readonly Statement[] = [], multiLine?: boolean): Block {
      return factory.createBlock(statements, multiLine);
    },
    createVariableDeclaration(
      name: string | BindingName,
      exclamationToken?: ExclamationToken,
      type?: TypeNode,
      initializer?: Expression
    ): VariableDeclaration {
      return factory.createVariableDeclaration(
        typeof name === 'string' ? factory.createIdentifier(name) : name,
        exclamationToken,
        type,
        initializer
      );
    },
    createVariableDeclarationList(declarations: readonly VariableDeclaration[], flags = NodeFlags.None): VariableDeclarationList {
      return factory.createVariableDeclarationList(declarations, flags);
    },
    createParameterDeclaration(
      modifiers: readonly ModifierLike[] | undefined,
      dotDotDotToken: DotDotDotToken | undefined,
      name: string | BindingName,
      questionToken?: QuestionToken,
      type?: TypeNode,
      initializer?: Expression
    ): ParameterDeclaration {
      const resolvedName = typeof name === 'string' ? factory.createIdentifier(name) : name;
      return factory.createParameterDeclaration(modifiers, dotDotDotToken, resolvedName, questionToken, type, initializer);
    },
    createPropertyDeclaration(
      modifiers: readonly ModifierLike[] | undefined,
      name: string | PropertyName,
      postfixToken?: QuestionToken | ExclamationToken,
      type?: TypeNode,
      initializer?: Expression
    ): PropertyDeclaration {
      return factory.createPropertyDeclaration(modifiers, toPropertyName(name), postfixToken, type, initializer);
    },
    updatePropertyDeclaration(
      node: PropertyDeclaration,
      modifiers: readonly ModifierLike[] | undefined,
      name: string | PropertyName,
      postfixToken?: QuestionToken | ExclamationToken,
      type?: TypeNode,
      initializer?: Expression
    ): PropertyDeclaration {
      return factory.updatePropertyDeclaration(node, modifiers, toPropertyName(name), postfixToken, type, initializer);
    },
    createFunctionDeclaration(
      modifiers: readonly ModifierLike[] | undefined,
      asteriskToken: AsteriskToken | undefined,
      name: string | Identifier | undefined,
      typeParameters: readonly TypeParameterDeclaration[] | undefined,
      parameters: readonly ParameterDeclaration[],
      type?: TypeNode,
      body?: FunctionBody
    ): FunctionDeclaration {
      const resolvedName = name !== undefined ? toIdentifier(name) : undefined;
      return factory.createFunctionDeclaration(modifiers, asteriskToken, resolvedName, typeParameters, parameters, type, body);
    },
    updateMethodDeclaration(
      node: ReturnType<typeof factory.updateMethodDeclaration>,
      modifiers: readonly ModifierLike[] | undefined,
      asteriskToken: AsteriskToken | undefined,
      name: string | PropertyName,
      postfixToken: QuestionToken | ExclamationToken | undefined,
      typeParameters: readonly TypeParameterDeclaration[] | undefined,
      parameters: readonly ParameterDeclaration[],
      type?: TypeNode,
      body?: FunctionBody
    ): ReturnType<typeof factory.updateMethodDeclaration> {
      return factory.updateMethodDeclaration(
        node,
        modifiers,
        asteriskToken,
        toPropertyName(name),
        postfixToken,
        typeParameters,
        parameters,
        type,
        body
      );
    },
    createConstructorDeclaration(
      modifiers: readonly ModifierLike[] | undefined,
      parameters: readonly ParameterDeclaration[],
      body?: FunctionBody,
      typeParameters?: readonly TypeParameterDeclaration[],
      type?: TypeNode
    ): ConstructorDeclaration {
      return factory.createConstructorDeclaration(modifiers, typeParameters, parameters, type, body);
    },
    updateConstructorDeclaration(
      node: ConstructorDeclaration,
      modifiers: readonly ModifierLike[] | undefined,
      parameters: readonly ParameterDeclaration[],
      body?: FunctionBody
    ): ConstructorDeclaration {
      return factory.updateConstructorDeclaration(node, modifiers, node.typeParameters, parameters, node.type, body);
    },
    updateGetAccessorDeclaration(
      node: GetAccessorDeclaration,
      modifiers: readonly ModifierLike[] | undefined,
      name: PropertyName,
      parameters: readonly ParameterDeclaration[],
      type?: TypeNode,
      body?: FunctionBody
    ): GetAccessorDeclaration {
      return factory.updateGetAccessorDeclaration(node, modifiers, name, node.typeParameters, parameters, type, body);
    },
    updateSetAccessorDeclaration(
      node: SetAccessorDeclaration,
      modifiers: readonly ModifierLike[] | undefined,
      name: PropertyName,
      parameters: readonly ParameterDeclaration[],
      body?: FunctionBody
    ): SetAccessorDeclaration {
      return factory.updateSetAccessorDeclaration(node, modifiers, name, node.typeParameters, parameters, node.type, body);
    },
    createClassStaticBlockDeclaration(body: Block, modifiers?: readonly ModifierLike[]): ClassStaticBlockDeclaration {
      return factory.createClassStaticBlockDeclaration(modifiers, body);
    },
    createClassDeclaration(
      modifiers: readonly ModifierLike[] | undefined,
      name: string | Identifier | undefined,
      typeParameters: readonly TypeParameterDeclaration[] | undefined,
      heritageClauses: readonly HeritageClause[] | undefined,
      members: readonly ClassElement[]
    ): ClassDeclaration {
      const resolvedName = name !== undefined ? toIdentifier(name) : undefined;
      return factory.createClassDeclaration(modifiers, resolvedName, typeParameters, heritageClauses, members);
    },
    updateClassDeclaration(
      node: ClassDeclaration,
      modifiers: readonly ModifierLike[] | undefined,
      name: string | Identifier | undefined,
      typeParameters: readonly TypeParameterDeclaration[] | undefined,
      heritageClauses: readonly HeritageClause[] | undefined,
      members: readonly ClassElement[]
    ): ClassDeclaration {
      const resolvedName = name !== undefined ? toIdentifier(name) : undefined;
      return factory.updateClassDeclaration(node, modifiers, resolvedName, typeParameters, heritageClauses, members);
    },
    updateSourceFile(node: SourceFile, statements: readonly Statement[]): SourceFile {
      return factory.updateSourceFile(node, statements, node.endOfFileToken);
    }
  };
}

export type AstFactory = ReturnType<typeof createAstFactory>;
