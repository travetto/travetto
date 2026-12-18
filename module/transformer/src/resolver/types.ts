import type * as ts from 'typescript/ast';
import type * as tss from 'typescript/sync';

import type { IndexedFile } from '@travetto/manifest';

import type { TemplateLiteral } from '../types/shared.ts';

type TemplateArgument = [templateName: string, type: tss.Type];

export type DecoratorTargetMeta = {
  file?: string;
  module?: string;
  targets?: string[];
  options?: string[];
};

/**
 * Base type for a simplistic type structure
 */
export interface Type<K extends string> {
  /**
   * Unique key
   */
  key: K;
  /**
   * Name of type, if nominal, otherwise we will generate a unique identifier
   */
  name?: string;
  /**
   * JS Doc comment
   */
  description?: string;
  /**
   * JS Doc examples
   */
  examples?: string[];
  /**
   * Can be undefined
   */
  undefinable?: boolean;
  /**
   * Can be null
   */
  nullable?: boolean;
  /**
   * Original type
   */
  original?: tss.Type;
  /**
   * Template name if this type is derived from a template
   */
  templateTypeName?: string;
}

/**
 * A type that is not defined in the scope of the given file, but is importable from the project
 */
export interface ManagedType extends Type<'managed'> {
  /**
   *  Location the type came from, for class references
   */
  importName: string;
  /**
   * Type arguments
   */
  typeArguments?: AnyType[];
  /**
   * Type Info
   */
  tsTypeArguments?: TemplateArgument[];
  /**
   * Inner return property
   */
  innerTypeProperty?: string;
}

/**
 * A type that is defined structurally (like an interface)
 */
export interface ShapeType extends Type<'shape'> {
  /**
   *  Location the type came from, for class references
   */
  importName: string;
  /**
   * Does not include methods, used for shapes not concrete types
   */
  fieldTypes: Record<string, AnyType>;
  /**
   * Type Info
   */
  tsFieldTypes?: Record<string, { type: tss.Type; optional: boolean }>;
  /**
   * Type arguments
   */
  typeArguments?: AnyType[];
  /**
   * Type Arguments
   */
  tsTypeArguments?: TemplateArgument[];
  /**
   * Can we template this type
   */
  canTemplate?: boolean;
  /**
   * Extends from another type, used for shapes that are concrete types, but we want to preserve the shape information as well
   */
  extendsFrom?: ManagedType;
}

/**
 * A type that is mapped
 */
export interface MappedType extends Type<'mapped'> {
  /**
   *  Location the type came from, for class references
   */
  importName: string;
  /**
   * Mapped class name
   */
  mappedClassName: string;
  /**
   * The type of mapping operation
   */
  operation: 'Omit' | 'Pick' | 'Partial' | 'Required';
  /**
   * The fields being provided for the mapping
   */
  fields: string[];
}

/**
 * A literal type, with an optional real value
 */
export interface LiteralType extends Type<'literal'> {
  /**
   * Pointer to real type (String/Date/Number) if applicable
   */
  ctor: Function | undefined;
  /**
   * Applicable real value
   */
  value?: boolean | string | number | RegExp | Date;
  /**
   * Type arguments
   */
  typeArguments?: AnyType[];
  /**
   * Type Info
   */
  tsTypeArguments?: TemplateArgument[];
}

/**
 * A literal template type
 */
export interface TemplateType extends Type<'template'> {
  /**
   * Pointer to real type (String)
   */
  ctor: Function;
  /**
   * Type arguments
   */
  template?: TemplateLiteral;
}

/**
 * Union type
 */
export interface CompositionType extends Type<'composition'> {
  /**
   * A common type if derivable, e.g. 'a'|'b' will have a common type of string
   */
  commonType?: AnyType;
  /**
   * All the types represented in the union
   */
  subTypes: AnyType[];
  /**
   * Type Info
   */
  tsSubTypes?: tss.Type[];
  /**
   * Operation to perform
   */
  operation?: 'and' | 'or';
}

/**
 * Tuple type
 */
export interface TupleType extends Type<'tuple'> {
  /**
   * All the types represented in the tuple
   */
  subTypes: AnyType[];
  /**
   * Type Info
   */
  tsSubTypes?: tss.Type[];
}

/**
 * Pointer to a higher place in the tree
 */
export interface PointerType extends Type<'pointer'> {
  /**
   * Actual type to point to
   */
  target: Exclude<AnyType, PointerType>;
}

/**
 * Foreign type, outside of framework
 */
export interface ForeignType extends Type<'foreign'> {
  /**
   * Identifier for type
   */
  name: string;
  /**
   * Primary source file
   */
  source: string;
  /**
   * Unique class identifier
   */
  classId: string;
}

/**
 * Unknown type, should default to object
 */
export interface UnknownType extends Type<'unknown'> {}

export type AnyType =
  | TupleType
  | ShapeType
  | CompositionType
  | LiteralType
  | MappedType
  | ManagedType
  | PointerType
  | UnknownType
  | ForeignType
  | TemplateType;

/**
 * Simple interface for checked methods
 */
export interface TransformResolver {
  getChecker(): tss.Checker;
  isDefaultLibrary(source: ts.SourceFile): boolean;
  isKnownFile(file: string): boolean;
  getFileImport(file: string): IndexedFile | undefined;
  getFileImportName(file: string, removeExt?: boolean): string;
  getTypeImportName(type: tss.Type, removeExt?: boolean): string | undefined;
  getAllTypeArguments(type: tss.Type): TemplateArgument[];
  getPropertiesOfType(type: tss.Type): readonly tss.Symbol[];
  getTypeAsString(type: tss.Type): string | undefined;
  getType(node: ts.Node | tss.Type): tss.Type;
  getDecoratorTarget(symbol: tss.Symbol): DecoratorTargetMeta;
}

export type ResolverContext = {
  alias?: tss.Symbol;
  node?: ts.Node;
  importName: string;
  depth?: number;
  templateTypeName?: string;
  extendsFrom?: ManagedType;
  optional?: boolean;
};

export type BuildContext = ResolverContext & {
  resolver: TransformResolver;
  checker: tss.Checker;
  type: tss.Type;
};
