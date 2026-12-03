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
