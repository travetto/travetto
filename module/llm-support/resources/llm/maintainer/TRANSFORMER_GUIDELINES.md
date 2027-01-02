# Transformer Guidelines

This document provides an overview of the `@travetto/transformer` module and the conventions for maintaining the framework's built-in compile-time AST transformers.

---

## Overview

The `@travetto/transformer` module provides compile-time AST transformation built on top of the TypeScript 7 compiler API (`typescript/ast` and `typescript/sync`). All framework transformers are built into `@travetto/transformer` under `src/builtin/` and run during compilation via `@travetto/compiler` — injecting metadata, rewriting imports, instrumenting calls, and augmenting decorator-driven class definitions.

Transformers are **not** runtime code. They execute during compilation and run in a single pass over each TypeScript source file.

---

## Architecture

### Compilation Pipeline

1. **Registration**: Each built-in transformer class in `module/transformer/src/builtin/` registers handler methods via `TransformerHandler()` in a `static {}` block and is wired into `BUILTIN_TRANSFORMERS` in `module/transformer/src/manager.ts`.
2. **Initialization**: `TransformerManager.create()` collects all built-in handlers and initializes a `VisitorFactory` with a `SimpleResolver` backed by the active TypeScript `tss.Checker` and `tss.Program`.
3. **Toolchain Exclusion**: Non-test, non-doc files belonging to `TOOLCHAIN_MODULES` (`@travetto/compiler`, `@travetto/manifest`, `@travetto/transformer`, `@travetto/watch`) bypass transformation.
4. **Execution**: For each TypeScript source file, `VisitorFactory` walks the AST. At each matching node, it:
   - Maps the node to a `TransformerType` (`class`, `method`, `static-method`, `property`, `getter`, `setter`, `call`, `import`)
   - Runs `before` phase handlers (both global and decorator-targeted)
   - Recursively visits child nodes
   - Runs `after` phase handlers (both global and decorator-targeted)
5. **Finalization & Patching**: Queued statements and synthesized imports are applied to the AST, and `AstPatcher` patches changed subtrees onto the original source text with composed source maps.

### Key Classes

| Class                | Purpose                                                             |
| -------------------- | ------------------------------------------------------------------- |
| `TransformerManager` | Registers built-in transformers and manages `VisitorFactory`        |
| `VisitorFactory`     | Combines all transformers into a single-pass AST visitor            |
| `TransformerState`   | Per-file state providing the API for AST transformations            |
| `ImportManager`      | Tracks and injects namespace imports within a source file           |
| `SimpleResolver`     | Resolves TypeScript types to the framework's `AnyType` system       |
| `AstPatcher`         | Patches transformed AST diffs onto source text and composes maps    |

### Node Types

The visitor recognizes these AST node types (the `TransformerType` union):

| Type            | TypeScript Node                     |
| --------------- | ----------------------------------- |
| `class`         | `ts.ClassDeclaration`               |
| `method`        | `ts.MethodDeclaration` (non-static) |
| `static-method` | `ts.MethodDeclaration` (static)     |
| `property`      | `ts.PropertyDeclaration`            |
| `getter`        | `ts.GetAccessorDeclaration`         |
| `setter`        | `ts.SetAccessorDeclaration`         |
| `call`          | `ts.CallExpression`                 |
| `import`        | `ts.ImportDeclaration`              |

---

## Built-In Transformers

All framework transformers live under `module/transformer/src/builtin/` and are registered in `module/transformer/src/manager.ts`:

| File                                   | Target Module       | Purpose                                                                      |
| -------------------------------------- | ------------------- | ---------------------------------------------------------------------------- |
| `src/builtin/runtime/concrete-type.ts` | `@travetto/runtime` | Rewrites `toConcrete<T>()` calls with resolved concrete type tokens          |
| `src/builtin/runtime/console-log.ts`   | `@travetto/runtime` | Rewrites `console.*` calls to framework logging with module and line numbers |
| `src/builtin/schema/schema.ts`         | `@travetto/schema`  | Processes `@Schema` classes — registers fields, accessors, types, methods    |
| `src/builtin/test/assert-import.ts`    | `@travetto/test`    | Rewrites `node:assert` imports in test files to `@travetto/test`'s wrapper   |

---

## Writing a Built-In Transformer

### Basic Structure

Every transformer is a class with:

1. A `static {}` block that calls `TransformerHandler()` to register handler methods.
2. Static handler methods that receive `TransformerState` and a `ts.Node`, and return the (possibly modified) node.

```typescript
import type * as ts from 'typescript/ast';

import { TransformerHandler } from '../../register.ts';
import type { TransformerState } from '../../state.ts';

export class MyTransformer {
  static {
    // Register handlers: (class, method, phase, nodeType, targets?)
    TransformerHandler(this, this.handleClass, 'before', 'class');
    TransformerHandler(this, this.handleMethod, 'after', 'method');
  }

  static handleClass(state: TransformerState, node: ts.ClassDeclaration): ts.ClassDeclaration {
    // Transform the class node
    return node;
  }

  static handleMethod(state: TransformerState, node: ts.MethodDeclaration): ts.MethodDeclaration {
    // Transform the method node
    return node;
  }
}
```

### TransformerHandler Registration

```typescript
TransformerHandler(cls, fn, phase, type, target?)
```

| Parameter | Type                  | Description                                          |
| --------- | --------------------- | ---------------------------------------------------- |
| `cls`     | class                 | The transformer class (always `this` in `static {}`) |
| `fn`      | `Function`            | The static handler method to invoke                  |
| `phase`   | `'before' \| 'after'` | Whether to run before or after child visit           |
| `type`    | `TransformerType`     | Which AST node type triggers this handler            |
| `target`  | `string[]` (optional) | Decorator names to target (see Targeting below)      |

### Phases: Before vs After

- **`before`**: Handler runs before the node's children are visited. Use this to collect information on descent, set per-scope state flags, or modify the node before children are processed.
- **`after`**: Handler runs after the node's children have been visited. Use this to finalize accumulated information, emit aggregate metadata, or clean up per-scope state.

### Targeting: Global vs Decorator-Targeted

- **Global handlers** (no `target` parameter) run on **every** node of the specified type (registered under `__all__` internally), such as `ConsoleLogTransformer` (`call`) and `AssertImportTransformer` (`import`).
- **Decorator-targeted handlers** (with `target` parameter) only run on nodes decorated with decorators whose JSDoc `@augments` tag matches `${module}:${target}`. For example, `TransformerHandler(this, this.startSchema, 'before', 'class', ['Schema'])` matches `@augments \`@travetto/schema:Schema\``.

### The `@augments` and `@example` Conventions

Decorators declare transformer targets via `@augments` and optional compile-time flags via `@example`:

```typescript
/**
 * Register a class as a Schema
 *
 * @augments `@travetto/schema:Schema`
 * @example opt-in
 * @example method:validate
 */
export function Schema(config?) { ... }
```

Options declared via `@example` are available on `DecoratorMeta.options`.

---

## TransformerState API

### Properties

| Property  | Type                                      | Description                                               |
| --------- | ----------------------------------------- | --------------------------------------------------------- |
| `source`  | `ts.SourceFile`                           | The current source file being transformed                 |
| `factory` | `typeof import('typescript/ast/factory')` | TypeScript's node factory for creating AST nodes          |
| `entry`   | `IndexedFile`                             | Manifest-style entry (`module`, `moduleFile`, `import`, `role`, etc.) |
| `file`    | `string`                                  | POSIX-normalized file path                                |
| `added`   | `Map<number, ts.Statement[]>`             | Statements queued for insertion                           |

### Core Methods

| Method                                          | Description                                                                                       |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `fromLiteral(value)`                            | Convert a JS literal (string, number, bigint, boolean, object, array, RegExp, null, undefined) to a `ts.Node` |
| `extendObjectLiteral(source, ...rest)`          | Merge object literals together                                                                    |
| `createAccess(first, second, ...items)`         | Create property/element access chains                                                             |
| `createIdentifier(name)`                        | Create a `ts.Identifier` from a string or node                                                    |
| `createDecorator(location, name, ...args)`      | Create a decorator expression and import the decorator                                            |
| `importFile(path, name?)`                       | Import a file and get its `Import` reference (with `.identifier`)                                 |
| `getOrImport(type)`                             | Get an identifier or namespace access for a resolved type, importing if needed                    |
| `importDecorator(location, name)`               | Import a decorator function                                                                       |
| `getModuleIdentifier()`                         | Get/emit the `Δm_1` tuple identifier `[module, moduleFile]` for metadata                          |
| `resolveType(node)`                             | Resolve a `ts.Node` or `tss.Type` to an `AnyType`                                                 |
| `resolveReturnType(node)`                       | Resolve the return type of a method declaration                                                   |
| `typeToIdentifier(node)`                        | Convert a literal or managed type to its identifier/access expression                             |
| `getConcreteType(node, fallback?)`              | Resolve the concrete runtime type expression for a type node                                      |
| `getForeignTarget(typeOrClassId)`               | Emit a `foreignType(...)` call expression for an external/bare `@concrete` type                   |
| `getApparentTypeOfField(value, field)`          | Resolve the apparent type of a field on a `tss.Type`                                              |
| `addStatements(statements, before?)`            | Queue top-level statements for insertion before a node/index or at file end                       |
| `finalize(source)`                              | Finalize synthesized imports and return the modified source file                                  |
| `getDecoratorList(node)`                        | Get all `DecoratorMeta` for a node                                                                |
| `findDecorator(scope, node, name, module?)`     | Find a decorator on a node by target scope, name, and optional module path                        |
| `getDecoratorMeta(decorator)`                   | Read full metadata from a decorator (identifier, file, module, targets, options)                  |
| `getText(node)`                                 | Read source or synthetic text for a node within the current file                                  |
| `getRange(node)` / `getLine(node)`              | Get 1-based `[start, end]` range or start line number for a node                                  |
| `buildClassId(text)`                            | Build a class identifier string `${module}:${moduleFile}#${text}`                                 |
| `generateUniqueIdentifier(node, type, suffix?)` | Generate a deterministic unique identifier for synthetic schema/mapped classes                    |
| `registerIdentifier(id)`                        | Register a synthetic identifier, returning `[identifier, alreadyExists]`                          |
| `readDocTag(target, name)`                      | Read JSDoc tags from nodes, types, symbols, or resolved `AnyType`s                                |

---

## Type System (`AnyType`)

`SimpleResolver` converts TypeScript types into a framework-specific `AnyType` union:

| Key           | Type              | Description                                                                     |
| ------------- | ----------------- | ------------------------------------------------------------------------------- |
| `managed`     | `ManagedType`     | A class/type importable from the project (has `importName`)                     |
| `shape`       | `ShapeType`       | A structurally-defined type (interface with `fieldTypes`)                       |
| `literal`     | `LiteralType`     | A literal/primitive/builtin type with a constructor reference (`String`, `Array`, etc.) |
| `template`    | `TemplateType`    | A template literal type                                                         |
| `composition` | `CompositionType` | A union or intersection type (has `subTypes`)                                   |
| `tuple`       | `TupleType`       | A tuple type (has `subTypes`)                                                   |
| `mapped`      | `MappedType`      | A mapped type (`Omit`, `Pick`, `Partial`, `Required`)                           |
| `pointer`     | `PointerType`     | A recursive reference (prevents infinite loops)                                 |
| `foreign`     | `ForeignType`     | A type outside the framework's management or bare `@concrete` declaration       |
| `unknown`     | `UnknownType`     | An `unknown`, `any`, or `never` type                                            |

Each variant can carry `name`, `description`, `examples`, `undefinable`, `nullable`, `original`, and `templateTypeName`.

---

## Internal Utility Classes

Shared helpers live under `module/transformer/src/util/`:

| Utility           | Key Methods                                                                                                    |
| ----------------- | -------------------------------------------------------------------------------------------------------------- |
| `CoreUtil`        | `setSyntheticText`, `getNodeText`, `hasOriginal`, `createAccess`, `createDecorator`, `isAbstract`, `getRangeOf` |
| `DeclarationUtil` | `isPublic`, `isStatic`, `isOptionalDeclaration`, `isClassType`, `getDeclarations`, `getAccessorPair`, `ensureConstructor` |
| `DecoratorUtil`   | `getDecoratorIdentifier`, `spliceDecorators`, `getArguments`                                                   |
| `DocUtil`         | `describeDocs`, `readDocTag`, `readDocTagType`, `hasDocTag`, `hasDocTagType`, `extractQuoted`, `getDocComment` |
| `LiteralUtil`     | `fromLiteral`, `extendObjectLiteral`, `isLiteralType`, `templateLiteralToRegex`                                |

---

## Important Constraints

1. **Bypassing console transformation**: To call raw `console` instead of the framework-wrapped logger, use a non-null assertion after the method name (e.g. `console.log!(...)`).
2. **Return the node**: Handler methods must return a node (the original or modified). Returning `undefined` keeps the original node.
3. **Single pass & idempotency**: All transformers run in a single AST walk and must be code-evident and idempotent regardless of whether a module is compiled standalone or inside a monorepo.
4. **TypeScript 7 imports**: Use `import type * as ts from 'typescript/ast'` when only AST types are needed, `import * as ts from 'typescript/ast'` for runtime guards/enums, and `import * as tss from 'typescript/sync'` for checker/remote-node APIs (such as `tss.isRemoteNode`).
5. **Synthetic nodes**: Use `state.addStatements()` for synthesized top-level classes/statements and `CoreUtil.setSyntheticText()` when synthetic text is needed.
