import * as ts from 'typescript/ast';
import * as tss from 'typescript/sync';

import { ManifestModuleUtil, path } from '@travetto/manifest';

import { type TemplateLiteralPart, transformCast } from '../types/shared.ts';
import { CoreUtil } from '../util/core.ts';
import { DeclarationUtil } from '../util/declaration.ts';
import { DocUtil } from '../util/doc.ts';
import { LiteralUtil } from '../util/literal.ts';
import { CoerceUtil } from './coerce.ts';
import type { AnyType, BuildContext, CompositionType, ManagedType, MappedType, ShapeType, TemplateType, Type } from './types.ts';

const MAPPED_TYPE_SET = new Set(['Omit', 'Pick', 'Required', 'Partial']);
const allowsVirtualTemplate = ({ checker, type }: Pick<BuildContext, 'checker' | 'type'>): boolean =>
  DocUtil.readDocTagType(type, 'virtual', checker)?.[0]?.trim() === 'true';
const isMappedType = (type: string | undefined): type is MappedType['operation'] => MAPPED_TYPE_SET.has(type!);
const getMappedFields = (type: tss.Type): string[] | undefined => {
  if (type.isStringLiteralType()) {
    return [type.value];
  } else if (type.isUnionType()) {
    const subTypes = type.getTypes();
    if (subTypes.every(subType => subType.isStringLiteralType())) {
      return subTypes.map(subType => subType.value);
    }
  }
};

const hasComplexSubType = (type: tss.UnionOrIntersectionType): boolean => {
  const types = type.getTypes();
  if (types.filter(x => (x.flags & (tss.TypeFlags.Undefined | tss.TypeFlags.Null)) === 0).length === 1) {
    return false;
  }

  for (const sub of types) {
    if (
      sub.isClassOrInterface() ||
      ((sub.isUnionType() || sub.isIntersectionType()) && hasComplexSubType(sub)) ||
      sub.flags & tss.TypeFlags.Object ||
      sub.flags & tss.TypeFlags.NonPrimitive
    ) {
      return true;
    }
  }
  return false;
};

/**
 * List of global types that can be parameterized
 */
const GLOBAL_COMPLEX: Record<string, Function> = {
  Array,
  Promise,
  Set,
  Map,
  ReadonlyArray: Array,
  Iterator: function Iterator() {},
  Iterable: function Iterable() {},
  IterableIterator: function IterableIterator() {},
  AsyncIterator: function AsyncIterator() {},
  PropertyDescriptor: Object,
  TypedPropertyDescriptor: Object
};

/**
 * List of global types that are simple
 */
const UNDEFINED_GLOBAL: Record<string, number> = { undefined: 1, void: 1, null: 1 };
const SIMPLE_NAMES: Record<string, string> = { String: 'string', Number: 'number', Boolean: 'boolean', Object: 'object' };
const GLOBAL_SIMPLE: Record<string, Function> = {
  RegExp,
  Date,
  Number,
  Boolean,
  String,
  Function,
  Object,
  Error,
  BigInt,
  ArrayBuffer,
  SharedArrayBuffer,
  Uint8Array,
  Uint16Array,
  Uint32Array,
  Int8Array,
  Int16Array,
  Int32Array,
  Uint8ClampedArray,
  BigInt64Array,
  BigUint64Array,
  Float16Array,
  Float32Array,
  Float64Array,
  PromiseConstructor: Promise.constructor
};

type Category = Exclude<AnyType['key'], 'pointer'> | 'concrete';

/**
 * Type categorizer, input for builder
 */
export function TypeCategorize({ resolver, checker, type }: Pick<BuildContext, 'resolver' | 'checker' | 'type'>): {
  category: Category;
  type: tss.Type;
} {
  const flags = type.flags;
  const objectFlags = DeclarationUtil.getObjectFlags(type);

  if (flags & tss.TypeFlags.TemplateLiteral) {
    return { category: 'template', type };
  } else if (
    flags &
    (tss.TypeFlags.BigIntLike |
      tss.TypeFlags.BooleanLike |
      tss.TypeFlags.NumberLike |
      tss.TypeFlags.StringLike |
      tss.TypeFlags.Null |
      tss.TypeFlags.Undefined |
      tss.TypeFlags.Void)
  ) {
    return { category: 'literal', type };
  } else if (DocUtil.hasDocTagType(type, 'concrete', checker)) {
    return { category: 'concrete', type };
  } else if (flags & (tss.TypeFlags.Any | tss.TypeFlags.Unknown | tss.TypeFlags.Never)) {
    // Any or unknown
    return { category: 'unknown', type };
  } else if (objectFlags & tss.ObjectFlags.Reference && !CoreUtil.getSymbol(type)) {
    // Tuple type?
    return { category: 'tuple', type };
  } else if (type.isUnionType() || type.isIntersectionType()) {
    if (type.isIntersectionType()) {
      const primitive = type
        .getTypes()
        .find(
          subType =>
            (subType.flags & (tss.TypeFlags.BigIntLike | tss.TypeFlags.BooleanLike | tss.TypeFlags.NumberLike | tss.TypeFlags.StringLike)) >
            0
        );
      if (primitive) {
        return { category: 'literal', type: primitive };
      }
    }
    if (hasComplexSubType(type)) {
      return { category: 'shape', type };
    }
    return { category: 'composition', type };
  } else if (objectFlags & tss.ObjectFlags.Anonymous) {
    try {
      const source = DeclarationUtil.getPrimaryDeclarationNode(type).getSourceFile();
      const sourceFile = source.fileName;
      if (sourceFile && ManifestModuleUtil.TYPINGS_EXT_REGEX.test(sourceFile) && !resolver.isKnownFile(sourceFile)) {
        return { category: 'foreign', type };
      }
    } catch {}

    const text = resolver.getTypeAsString(type);
    const symbolFlags = CoreUtil.getSymbol(type)?.flags ?? 0;
    if (symbolFlags & (tss.SymbolFlags.TypeAlias | tss.SymbolFlags.ExportValue) && text?.startsWith('typeof')) {
      return { category: 'managed', type };
    }
    return { category: 'shape', type };
  } else if (objectFlags & (tss.ObjectFlags.Reference | tss.ObjectFlags.Class | tss.ObjectFlags.Interface)) {
    let resolvedType = type;
    if (resolvedType.isTypeReference()) {
      resolvedType = resolvedType.getTarget();
      // If resolved target has a concrete type
      if (DocUtil.hasDocTagType(resolvedType, 'concrete', checker)) {
        return { category: 'concrete', type: resolvedType };
      }
    }

    const source = DeclarationUtil.getPrimaryDeclarationNode(resolvedType).getSourceFile();
    const sourceFile = source.fileName;
    if (resolver.isDefaultLibrary(source)) {
      return { category: 'literal', type };
    } else if (sourceFile && ManifestModuleUtil.TYPINGS_EXT_REGEX.test(sourceFile) && !resolver.isKnownFile(sourceFile)) {
      return { category: 'foreign', type: resolvedType };
    } else if (!DeclarationUtil.isClassType(resolvedType)) {
      // Not a real type
      return { category: 'shape', type: resolvedType };
    } else {
      return { category: 'managed', type: resolvedType };
    }
  } else if (objectFlags & tss.ObjectFlags.Tuple) {
    return { category: 'tuple', type };
  } else if (type.isLiteralType()) {
    return { category: 'shape', type };
  } else if (objectFlags & tss.ObjectFlags.Mapped) {
    // Mapped types
    if (type.getProperties().some(property => property.declarations.length > 0 || !!property.valueDeclaration)) {
      return { category: 'mapped', type };
    }
  }
  return { category: 'literal', type };
}

/**
 * Type builder
 */
export const TypeBuilder: {
  [K in Category]: {
    build(context: BuildContext): AnyType | undefined;
    finalize?(type: Type<K>): AnyType;
  };
} = {
  unknown: {
    build: ({ optional }) => {
      const nullable = !!optional;
      return { key: 'unknown', nullable, undefinable: nullable };
    }
  },
  tuple: {
    build: ({ resolver, type }) => ({ key: 'tuple', tsSubTypes: resolver.getAllTypeArguments(type).map(([, item]) => item), subTypes: [] })
  },
  template: {
    build: ({ type }) => {
      // If we are have a template literal type, we need to make our own type node
      if (type.isTemplateLiteralType()) {
        const values: TemplateLiteralPart[] = [];
        const texts = type.texts;
        const types = type.getTypes();
        if (texts?.length && types?.length) {
          for (let i = 0; i < texts.length; i += 1) {
            if (texts[i] && texts[i] !== 'undefined') {
              values.push(texts[i]);
            }
            const subType = types[i];
            if (subType?.isIntrinsicType()) {
              switch (subType.intrinsicName) {
                case 'number':
                  values.push(Number);
                  break;
                case 'string':
                  values.push(String);
                  break;
                case 'boolean':
                  values.push(Boolean);
                  break;
                case 'undefined':
                  values.push('');
                  break;
              }
            }
          }
          if (values.length > 0) {
            return { key: 'template', template: { operation: 'and', values }, ctor: String };
          }
        }
      }
      return { key: 'literal', ctor: Object };
    }
  },
  literal: {
    build: ({ resolver, type }) => {
      // Handle void/undefined
      const name = (resolver.getTypeAsString(type) ?? '').split('<')[0]; // Ensure we strip off any type arguments for lookup
      const complexName = CoreUtil.getSymbol(type)?.name ?? '';

      if (name in UNDEFINED_GLOBAL) {
        return { key: 'literal', ctor: undefined, name };
      } else if (name in GLOBAL_SIMPLE) {
        const cons = GLOBAL_SIMPLE[name];
        const literal = LiteralUtil.isLiteralType(type) ? CoerceUtil.coerce(type.value, transformCast(cons), false) : undefined;

        return {
          key: 'literal',
          ctor: cons,
          name: SIMPLE_NAMES[cons.name] ?? cons.name,
          value: literal
        };
      } else if (complexName in GLOBAL_COMPLEX) {
        const cons = GLOBAL_COMPLEX[complexName];
        return {
          key: 'literal',
          name: cons.name,
          ctor: cons,
          tsTypeArguments: resolver.getAllTypeArguments(type)
        };
      } else {
        return {
          key: 'literal',
          name: 'Object',
          ctor: Object
        };
      }
    }
  },
  foreign: {
    build: ({ type }) => {
      const name = CoreUtil.getSymbol(type)?.name ?? 'Object';
      const source = DeclarationUtil.getPrimaryDeclarationNode(type).getSourceFile();
      return { key: 'foreign', name, source: source.fileName, classId: `${source.fileName.split('node_modules/').at(-1)!}+${name}` };
    }
  },
  managed: {
    build: context => {
      const { resolver, checker, type } = context;
      const name = CoreUtil.getSymbol(type)?.name;
      const importName = resolver.getTypeImportName(type)!;
      const tsTypeArguments = resolver.getAllTypeArguments(type);
      const docs = DocUtil.readDocTagType(type, 'see', checker);
      const innerTypeProperty = docs.find(doc => doc.includes('#target'))?.split(' ')?.[0];

      const managedType: ManagedType = { key: 'managed', name, importName, tsTypeArguments, innerTypeProperty };

      // Detect managed, but shapeable
      if (tsTypeArguments.length > 0) {
        const constructSignatures = type.getConstructSignatures();
        const hasEmptyConstructor =
          constructSignatures.some(signature => signature.getParameters().length === 0) || constructSignatures.length === 0; // If no constructor, we can assume it's shapeable
        const hasMethods = type.getProperties().some(property => property.flags & tss.SymbolFlags.Method);
        if (hasEmptyConstructor && !hasMethods && allowsVirtualTemplate(context)) {
          return TypeBuilder.shape.build({
            ...context,
            extendsFrom: managedType,
            alias: type.getAliasSymbol()
          });
        }
      }

      return managedType;
    }
  },
  composition: {
    build: ({ type }) => {
      if (!type.isUnionType() && !type.isIntersectionType()) {
        return { key: 'unknown' };
      }
      let undefinable = false;
      let nullable = false;
      const remainder = type.getTypes().filter(subType => {
        const isUndefined = (subType.flags & tss.TypeFlags.Undefined) > 0;
        const isNull = (subType.flags & tss.TypeFlags.Null) > 0;
        undefinable ||= isUndefined;
        nullable ||= isNull;
        return !(isUndefined || isNull);
      });
      if (type.isUnionType() && remainder.length === 2 && remainder.every(subType => (subType.flags & tss.TypeFlags.BooleanLiteral) > 0)) {
        return { key: 'literal', ctor: Boolean, name: 'boolean', undefinable, nullable };
      }
      const name = CoreUtil.getSymbol(type)?.name;
      return {
        key: 'composition',
        name,
        undefinable,
        nullable,
        tsSubTypes: remainder,
        subTypes: [],
        operation: type.isUnionType() ? 'or' : 'and'
      };
    },
    finalize: (type: CompositionType) => {
      const { undefinable, nullable, subTypes } = type;

      if (subTypes.length === 0) {
        // We have an unknown type?
        return { key: 'unknown', nullable, undefinable };
      }

      const [first] = subTypes;

      if (first.key === 'template') {
        return {
          key: 'template',
          ctor: String,
          nullable: type.nullable,
          undefinable: type.undefinable,
          template: { operation: 'or', values: subTypes.map(subType => transformCast<TemplateType>(subType).template!) }
        };
      } else if (subTypes.length === 1) {
        return { undefinable, nullable, ...first };
      } else if (first.key === 'literal' && subTypes.every(item => item.name === first.name)) {
        // We have a common
        type.commonType = first;
      } else if (type.operation === 'and' && first.key === 'shape' && subTypes.every(item => item.key === 'shape')) {
        // All shapes
        return {
          importName: first.importName,
          name: first.name,
          key: 'shape',
          fieldTypes: subTypes.reduce((map, subType) => Object.assign(map, { ...subType.fieldTypes }), {})
        };
      }
      return type;
    }
  },
  mapped: {
    build: context => {
      const { resolver, type } = context;
      let mainType: tss.Type | undefined;
      let fields: string[] | undefined;
      let operation: string | undefined;
      let name: string | undefined;

      const declarations = DeclarationUtil.getDeclarations(type).filter(declaration => ts.isTypeAliasDeclaration(declaration));
      const ref = declarations[0]?.type;
      const aliasTypeArguments = type.getAliasTypeArguments();
      const aliasSymbol = type.getAliasSymbol();

      if (ref && ts.isTypeReferenceNode(ref) && ref.typeArguments && ref.typeArguments.length > 0) {
        const [first, second] = ref.typeArguments;
        mainType = resolver.getType(first);
        operation = ref.typeName.getText();
        name = resolver.getTypeAsString(type)!;
        fields = !second ? [] : getMappedFields(resolver.getType(second));
      } else if (aliasTypeArguments.length > 0 && aliasSymbol) {
        mainType = aliasTypeArguments[0];
        operation = aliasSymbol.name;
        fields = aliasTypeArguments.length > 1 ? getMappedFields(aliasTypeArguments[1]) : [];
        name = `${resolver.getTypeAsString(mainType)!}_${operation}_${fields?.join('_')}`;
      }

      if (!isMappedType(operation) || fields === undefined || !mainType || !DeclarationUtil.isClassType(mainType)) {
        return TypeBuilder.shape.build(context);
      }

      const importName = resolver.getTypeImportName(mainType) ?? '<unknown>';
      const mappedClassName = resolver.getTypeAsString(mainType)!;

      return { key: 'mapped', name, original: mainType, operation, importName, mappedClassName, fields };
    }
  },
  shape: {
    build: context => {
      const { resolver, type, alias, extendsFrom } = context;
      const importName = resolver.getTypeImportName(type) ?? '<unknown>';
      const properties = resolver.getPropertiesOfType(type);
      if (properties.length === 0) {
        return { key: 'literal', name: 'Object', ctor: Object, importName };
      }

      const tsTypeArguments = resolver.getAllTypeArguments(type);
      const name = CoreUtil.getSymbol(alias ?? type)?.name;
      const tsFieldTypes: Record<string, { type: tss.Type; optional: boolean }> = {};

      for (const member of properties) {
        const declaration = DeclarationUtil.getPrimaryDeclarationNode(member);
        if (DeclarationUtil.isPublic(declaration)) {
          // IF public
          const memberType = resolver.getType(declaration);
          if (
            !member.name.includes('@') && // if not a symbol
            !memberType.getCallSignatures().length // if not a function
          ) {
            const optional =
              (ts.isPropertySignatureDeclaration(declaration) || ts.isPropertyDeclaration(declaration)) &&
              DeclarationUtil.isOptionalDeclaration(declaration);
            tsFieldTypes[member.name] = { type: memberType, optional };
          }
        }
      }
      return {
        key: 'shape',
        name,
        importName,
        tsFieldTypes,
        tsTypeArguments,
        fieldTypes: {},
        extendsFrom,
        canTemplate: allowsVirtualTemplate(context)
      };
    },
    finalize: (type: ShapeType) => {
      if ((type.typeArguments?.length ?? 0) > 0 && type.canTemplate !== false) {
        let suffix = '';
        const typeTemplateMap = Object.fromEntries(type.typeArguments!.map(node => [node.templateTypeName, node]));

        for (const field of Object.values(type.fieldTypes)) {
          if (field.key === 'literal' || field.key === 'shape' || field.key === 'managed') {
            if (field.typeArguments?.every(item => item.templateTypeName && item.templateTypeName in typeTemplateMap)) {
              field.typeArguments = field.typeArguments.map(item => typeTemplateMap[item.templateTypeName!]);
              suffix = `${suffix}${field.name}${field.typeArguments.map(arg => arg.name).join('$')}`;
            }
          }
        }
        if (suffix) {
          type.name = `${type.name}$${suffix}`;
        }
      }
      return type;
    }
  },
  concrete: {
    build: ({ resolver, checker, type }) => {
      if (!DocUtil.hasDocTagType(type, 'concrete', checker)) {
        return;
      }

      const [tag] = DocUtil.readDocTagType(type, 'concrete', checker);
      let [importName, name] = tag?.split('#') ?? [];
      let rawSourceFile = '';

      // Resolving relative to source file
      if (!importName || importName.startsWith('.')) {
        rawSourceFile =
          DeclarationUtil.getDeclarations(type)
            ?.find(declaration => ts.getAllJSDocTags(declaration, (node): node is ts.JSDocTag => node.tagName.text === 'concrete').length)
            ?.getSourceFile().fileName ?? '';

        if (!importName || importName === '.') {
          importName = resolver.getFileImportName(rawSourceFile);
        } else {
          const base = path.dirname(rawSourceFile);
          importName = resolver.getFileImportName(path.resolve(base, importName));
        }
      }

      // Resolve bare @concrete declarations as foreign singleton tokens instead of generating $Concrete exports
      if (!name) {
        const [primaryDeclaration] = DeclarationUtil.getDeclarations(type).filter(
          declaration => ts.isInterfaceDeclaration(declaration) || ts.isTypeAliasDeclaration(declaration)
        );
        const typeName = primaryDeclaration.name.text;
        return {
          key: 'foreign',
          name: typeName,
          source: rawSourceFile,
          classId: `${importName}#${typeName}`
        };
      }

      return { key: 'managed', name, importName };
    }
  }
};
