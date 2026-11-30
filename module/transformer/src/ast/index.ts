import { type CanHaveDecorators, type Decorator, type Node, type SourceFile, type TypeNode, getJSDocTags } from 'typescript/ast';
import { canHaveDecorators, isDecorator, isJSDocReturnTag, isJSDocTypeExpression } from 'typescript/ast/is';

export { type AstFactory, createAstFactory, type AstFactory as NodeFactory } from './factory.ts';
export * from 'typescript/ast';
export {
  isClassLikeDeclaration as isClassLike,
  isGetAccessorDeclaration as isGetAccessor,
  isParameterDeclaration as isParameter,
  isPropertySignatureDeclaration as isPropertySignature,
  isSetAccessorDeclaration as isSetAccessor
} from 'typescript/ast/is';
export type { PropertySignatureDeclaration as PropertySignature } from 'typescript/ast';
export { visitEachChild, type Visitor } from 'typescript/ast/visitor';
export {
  API,
  type Checker,
  type Checker as TypeChecker,
  type Diagnostic,
  DiagnosticCategory,
  flattenDiagnosticMessage,
  isRemoteNode,
  type JSDocTagInfo,
  type LiteralType,
  ModuleKind,
  ModuleResolutionKind,
  ObjectFlags,
  type Program,
  type Project,
  type RawCompilerOptions,
  type Snapshot,
  type Symbol,
  SymbolFlags,
  type SyntheticProjectId,
  type Type,
  TypeFlags,
  type TypeReference,
  type UnionOrIntersectionType
} from 'typescript/sync';

/**
 * Retrieve decorators attached to a node (excluding non-decorator modifiers)
 */
export function getDecorators(node: Node): readonly Decorator[] | undefined {
  if (!canHaveDecorators(node)) {
    return undefined;
  }
  const decorators = (node as CanHaveDecorators).modifiers?.filter(isDecorator);
  return decorators?.length ? decorators : undefined;
}

/**
 * Retrieve the JSDoc `@returns` / `@return` type node if present
 */
export function getJSDocReturnType(node: Node): TypeNode | undefined {
  const tag = getJSDocTags(node).find(isJSDocReturnTag);
  if (!tag?.typeExpression) {
    return undefined;
  }
  return isJSDocTypeExpression(tag.typeExpression) ? tag.typeExpression.type : tag.typeExpression;
}

/**
 * Resolve line and character position from a SourceFile offset
 */
export function getLineAndCharacterOfPosition(sourceFile: SourceFile, position: number): { line: number; character: number } {
  return sourceFile.getLineAndCharacterOfPosition(position);
}
