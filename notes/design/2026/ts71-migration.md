# TypeScript 7.1 Compiler Integration & Transformer Migration Architecture

> **Status: Completed (`typescript@7.1.1-rc`)** — Native Go checking/declarations decoupled from client-side AST transformation and surgical AST-patched JS emit with composed exact `.js.map` source maps.
>
> Upstream tracking issue for native custom transformer support: [`microsoft/TypeScript#64861`](https://github.com/microsoft/TypeScript/issues/64861) (*No replacement for `ts.transform` / `TransformationContext` / custom transformers in `program.emit`*).

---

## 1. Executive Summary & Architectural Shift

TypeScript 7.0 replaced the monolithic JS compiler with the native Go binary (`tsgo`), removing in-process `ts.createProgram()` and `program.emit(..., customTransformers)`. **TypeScript 7.1** restores a modular programmatic API over a persistent Go IPC server — **without** `customTransformers` on emit, **but with** client-side AST traversal/synthesis (`typescript/ast/*`), server-side AST printing (`api.printer`), single-file transpilation (`api.transpileModule`), and incremental `Snapshot` updates.

| Capability | TS 6.x (`typescript`) | TS 7.1 (`typescript/*`) | Travetto Implementation |
|---|---|---|---|
| **Program / Checker / Diagnostics** | In-process `ts.createProgram` + `CompilerHost` | `API` + `Snapshot` + `Program` + `Project.checker` (`typescript/sync`) | [`CompilerProgram`](file:///Users/arcsine/Code/travetto/module/compiler/src/program.ts) manages `API`, `Snapshot`, and `fileNotifications` without `CompilerHost` |
| **AST, Factory & Sync APIs** | Direct `import ts from 'typescript'` | `typescript/ast`, `/ast/factory`, `/ast/visitor`, `typescript/sync` | Direct `import * as ts from 'typescript/ast'`, `import * as tss from 'typescript/sync'`, and native `typescript/ast/factory` on `TransformerState.factory` |
| **Custom Transformers on `emit()`** | `program.emit(..., customTransformers)` | Removed on `emit()`, `getDeclarationEmit()`, `getJavaScriptEmit()`, and `transpileModule()` | Decoupled `.d.ts` + diagnostics (native Go on original `Program`) from transformed `.js` emit |
| **AST Printing & Source Maps** | `program.emit()` | `api.printer.printNode` / `printFile` + `api.transpileModule` | [`AstPatcher`](file:///Users/arcsine/Code/travetto/module/compiler/src/patcher.ts) splices modified subtrees via `magic-string` and composes source maps with `@jridgewell/trace-mapping` + `@jridgewell/gen-mapping` |
| **Compiler Options** | `experimentalDecorators`, `importHelpers`, `noEmitHelpers`, `jsx: react-jsx`, `allowImportingTsExtensions`, `erasableSyntaxOnly`, `sourceMap`, `declaration`, `declarationMap` | All supported in `RawCompilerOptions` | Configured via `api.parseConfigFile()` in `CompilerProgram` |

### Why `.d.ts` Emit Stays 100% Native Go

In `@travetto/transformer`, Travetto only registers `before` AST transformers and **never** uses `afterDeclarations`. Because `before` transformers only affect JS output, `program.getDeclarationEmit([sourcePath])` on the unmodified TS 7.1 `Program` emits `.d.ts` and `.d.ts.map` directly at native Go speed.

### Pipeline Comparison

```mermaid
flowchart LR
    subgraph TS6["Before: TypeScript 6.x (In-Process)"]
        S6[".ts Source"] --> P6["ts.Program + CompilerHost"]
        P6 --> D6["Diagnostics"]
        P6 --> E6["program.emit(before: VisitorFactory)"]
        E6 --> JS6[".js + .js.map"]
        E6 --> DTS6[".d.ts + .d.ts.map"]
    end

    subgraph TS71["Shipped: TypeScript 7.1 (Go IPC + Client AST)"]
        S7[".ts Source"] --> SN["CompilerProgram: API + Snapshot (typescript/sync)"]
        SN --> B1["api.batch(): Diagnostics + getDeclarationEmit"]
        B1 --> D7["Diagnostics"]
        B1 --> DTS7[".d.ts + .d.ts.map (Native Go)"]
        SN --> AST["RemoteSourceFile + Project.checker"]
        AST --> VF["VisitorFactory (typescript/ast/visitor)"]
        VF --> TAST["Transformed AST"]
        TAST -->|"Unchanged"| NJ["program.getJavaScriptEmit()"]
        TAST -->|"Modified"| EM["AstPatcher + transpileModule + composed .js.map"]
        NJ --> JS7[".js + .js.map"]
        EM --> JS7
    end
```

---

## 2. Architectural Decisions

1. **Direct `typescript/ast`, `typescript/sync` (`tss`), and Native `typescript/ast/factory`:**
   TS 7.1's root `'typescript'` export only exposes `{ version }`; actual APIs live under `'typescript/ast'`, `'typescript/ast/factory'`, `'typescript/ast/visitor'`, and `'typescript/sync'`. Rather than maintaining a custom compatibility facade or factory wrapper, `@travetto/transformer`, `@travetto/compiler`, and all `support/transformer*` files import `* as ts from 'typescript/ast'` directly and `* as tss from 'typescript/sync'` (using `tss` so `tss.Symbol` and `tss.Type` never collide with built-in JS `Symbol` or local `Type` interfaces), while [`TransformerState`](file:///Users/arcsine/Code/travetto/module/transformer/src/state.ts) exposes `typescript/ast/factory` directly on `state.factory`.
2. **Exact `.js.map` Source Maps via `AstPatcher`:**
   Because `api.transpileModule(printedTs)` on a full `api.printer.printFile(...)` output produces source maps pointing at synthetic lines, [`AstPatcher`](file:///Users/arcsine/Code/travetto/module/compiler/src/patcher.ts) walks original vs. transformed ASTs, slices unchanged `RemoteNode` subtrees verbatim with `magic-string`, batch-prints only added/rewritten subtrees via `api.printer.printNode.gen(...)` (falling back to `printFile` when needed), transpiles via `api.transpileModule(code, { compilerOptions, fileName })`, and composes the final source map (`original.ts → patched.ts → output.js`) using `@jridgewell/trace-mapping` and `@jridgewell/gen-mapping`, normalized with [`CompilerUtil.formatSourceMap`](file:///Users/arcsine/Code/travetto/module/compiler/src/util.ts#L167-L184).
3. **`typescript/sync` + Targeted `api.batch()`:**
   Keeps `VisitorFactory`, `TransformerState`, `SimpleResolver`, `ImportManager`, and all `TransformerHandler` callbacks synchronous while using `api.batch(...)` with `.gen()` for per-file emit/diagnostics and subtree printing, plus plural `checker.getSymbolAtLocation(queryNodes)` in `ImportManager`.
4. **Modularized `@travetto/compiler` Internals & Clean Shutdown:**
   Compiler lifecycle, emit/diagnostics, and AST patching were split out of `CompilerState` into [`CompilerProgram`](file:///Users/arcsine/Code/travetto/module/compiler/src/program.ts), [`CompilerEmitUtil`](file:///Users/arcsine/Code/travetto/module/compiler/src/emit.ts), and [`AstPatcher`](file:///Users/arcsine/Code/travetto/module/compiler/src/patcher.ts). [`CompilerServer`](file:///Users/arcsine/Code/travetto/module/compiler/src/server/server.ts) cleanly tears down HTTP/SSE sockets on close without stripping Node's internal `listening` bookkeeping, and [`Compiler`](file:///Users/arcsine/Code/travetto/module/compiler/src/compiler.ts) calls `state.dispose()` on shutdown so no orphaned `tsgo` processes remain.

---

## 3. TypeScript 7.1 API & Breaking Changes Reference

### 3.1 `Program`, `Checker`, `Type`, `Symbol`, `Signature`

| TS 6.x Pattern | TS 7.1 Shipped Pattern | Notes / Pitfall |
|---|---|---|
| `program.getTypeChecker()` | `program.getProject().checker` | Removed from `Program` |
| `type.getFlags()` | `type.flags` | Readonly property |
| `ts.getObjectFlags(type)` | `type.isObjectType() ? type.objectFlags : tss.ObjectFlags.None` | Wrapped in `DeclarationUtil.getObjectFlags` |
| `type.symbol` | `type.getSymbol()` | `.symbol` is an internal reference, not `Symbol` |
| `'escapedName' in type` (`CoreUtil.getSymbol`) | `type instanceof tss.Symbol` | **Critical (`7.1.1-rc`):** `TypeObject` also exposes `escapedName` in `7.1.1-rc`; `tss.Symbol` is a runtime class on `typescript/sync` |
| `type.aliasSymbol` / `aliasTypeArguments` | `type.getAliasSymbol()` / `type.getAliasTypeArguments()` | Methods on `Type` |
| `type.target` | `type.isTypeReference() ? type.getTarget() : undefined` | Guarded by `isTypeReference()` |
| `type.types` | `type.getTypes()` | Method on `UnionOrIntersectionType` / `TemplateLiteralType` |
| `type.isUnion()` / `isIntersection()` / `isLiteral()` / `isStringLiteral()` | `isUnionType()` / `isIntersectionType()` / `isLiteralType()` / `isStringLiteralType()` | Renamed predicates |
| `type.isClass()` | `type.isObjectType() && !!(type.objectFlags & tss.ObjectFlags.Class)` | `isClass()` removed; wrapped in `DeclarationUtil.isClassType` |
| `resType.resolvedTypeArguments` | `resType.isTypeReference() ? checker.getTypeArguments(resType) : []` | Resolved through `Checker` |
| `Object.defineProperty(memberType, UNDEFINED, ...)` | Pass `{ optional }` in `ResolverContext` / `tsFieldTypes` | **Critical:** TS 7.1 `TypeObject`s are shared singletons; never mutate them |
| `symbol.getName()` / `symbol.getFlags()` | `symbol.name` / `symbol.flags` | Readonly properties |
| `symbol.declarations` / `valueDeclaration` | `symbol.declarations.map(h => h.resolve()).filter(...)` | `NodeHandle<Declaration>` requires `.resolve()` |
| `symbol.getJsDocTags()` | `symbol.getJsDocTags(checker)` | Requires `checker`; `tag.text` is `string \| undefined` |
| `signature.parameters` | `signature.getParameters()` | Method on `Signature` |
| `sourceFile.includes('typescript/lib')` | `program.isSourceFileDefaultLibrary(source)` | **Critical:** TS 7.1 ships libs in platform packages (e.g. `@typescript/typescript-darwin-arm64/lib/lib.*.d.ts`), so `includes('typescript/lib')` returns `false`; dead string fallback removed from `builder.ts` |
| `BooleanLiteral` had no `.value` | `BooleanLiteral.value` is `false` / `true` | `boolean \| undefined` / `boolean \| null` expands to `[false, true]` after filtering nullish members; `TypeBuilder.composition.build` collapses 2-element `BooleanLiteral` unions directly to `{ key: 'literal', ctor: Boolean, name: 'boolean', undefinable, nullable }` |

### 3.2 AST Nodes, Guards, and Utilities

| TS 6.x Pattern | TS 7.1 Shipped Pattern | Notes / Pitfall |
|---|---|---|
| `identifier.escapedText` | `identifier.text` | `escapedText` removed on `Identifier` |
| `node.questionToken` on `PropertyDeclaration` / `MethodDeclaration` / `PropertySignature` | `DeclarationUtil.isOptionalDeclaration(node)` (`postfixToken?.kind === SyntaxKind.QuestionToken` for properties/signatures, `questionToken` for parameters) | Prevents `prop!: T` (`ExclamationToken`) from registering as optional |
| `node.original` | `ts.getOriginalNode(node)` | Always unwrap before passing to `Checker`, `getJSDocTags`, or `getStart` / `getEnd` |
| `ts.getDecorators(node)` | `ts.canHaveDecorators(node) ? node.modifiers?.filter(ts.isDecorator) : []` | Inline in `TransformerState.getDecoratorList`; `node.getModifiers()` excludes decorators while `node.modifiers` contains both |
| `ts.getJSDocReturnType(node)` | `ts.getJSDocTags(node).find(ts.isJSDocReturnTag)` | Inline in `TransformerState.resolveReturnType` (unwrapping `JSDocTypeExpression`) |
| `ts.getLineAndCharacterOfPosition(sf, pos)` | `sourceFile.getLineAndCharacterOfPosition(pos)` or `state.getLine(node)` / `state.getRange(node)` | Direct `SourceFile` method |
| `DeclarationUtil.isConstantDeclaration` | Walk `parent` to `VariableDeclarationList` and check `!!(current.flags & ts.NodeFlags.Const)` | No text scanning |
| `DeclarationUtil.isStatic` | `!!(ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Static)` | Matches `CoreUtil.isAbstract` |
| `JSDoc.comment` as `string` | `typeof node.comment === 'string' ? node.comment : ts.getTextOfJSDocComment(node.comment)` with `text \|\| def` | `text \|\| def` ensures tag-only JSDoc comments don't emit `description: ""` |
| `node.getSourceFile()` truthiness on synthetic node | `tss.isRemoteNode(ts.getOriginalNode(node))` | Synthetic `NodeObject.getSourceFile()` never returns `undefined` |
| `cls.getText = () => ...` | `CoreUtil.setSyntheticText(cls, text)` + `CoreUtil.getNodeText` / `state.getText(node)` | Uses `WeakMap<Node, string>`, falls through to `.text` on `Identifier`/`PrivateIdentifier`, then remote `original.getText(sourceFile)` |
| `registerFunction(ClassName, ...)` in class `static {}` | `registerFunction(this, ...)` (`createKeywordExpression(ts.SyntaxKind.ThisKeyword)`) | `transpileModule` binds post-transform code and hoists `var _a;` / `var Class_1;` aliases assigned after the class when a class with `#private` members or decorators references itself inside `static {}`, causing `_a` to be `undefined` at static initialization |

---

## 4. IPC Optimizations, Type-Only Re-Exports & Source Map Architecture

### 4.1 IPC Caching & Batching

1. **Snapshot-Scoped Caches (`SimpleResolver` & `DocUtil`) + `WeakMap` / `getOrInsertComputed`:**
   `DocUtil` stores a stateless `WeakMap<tss.Checker, Map<number, readonly tss.JSDocTagInfo[]>>` keyed by explicit `checker` on `readDocTagType` / `hasDocTagType` (and automatically GC'd with each `Snapshot`), while `SimpleResolver.#decoratorCache` (`Map<number, DecoratorTargetMeta>`) is keyed by `symbol.id` and `TransformerState.#decoratorListCache` (`WeakMap<ts.Node, DecoratorMeta[]>`) uses `getOrInsertComputed`.
2. **Batched Specifier Resolution (`ImportManager.#collectSpecifierSymbols`):**
   Walks filterable top-level `ImportDeclaration` / `ExportDeclaration` specifiers in a file and issues a single `checker.getSymbolAtLocation(queryNodes)` call using parallel `nodes` / `queryNodes` arrays.
3. **Batched Per-File Emit & Diagnostics (`CompilerEmitUtil.emitSourceFile`):**
   Issues `[getDeclarationEmit.gen, getSemanticDiagnostics.gen, getSyntacticDiagnostics.gen, getDeclarationDiagnostics.gen]` in a single `api.batch(...)` call.
4. **Untransformed Fast Path & Surgical Patching:**
   Unmodified files (`transformed === sourceFile`) use `program.getJavaScriptEmit([sourcePath])`; modified files use [`AstPatcher.patchAndTranspile`](file:///Users/arcsine/Code/travetto/module/compiler/src/patcher.ts), which batches all added/replaced subtree `printNode.gen` calls in a single `api.batch(...)`.

### 4.2 Type-Only Import & Re-Export Stripping (`ImportManager`)

Because `api.transpileModule()` compiles one file in isolation without cross-file type info, files such as `module/test/__index__.ts` (`export { TestWatchEvent } from './src/worker/types.ts'`) would otherwise emit runtime ESM re-exports for type aliases/interfaces and crash Node at load time.

[`ImportManager`](file:///Users/arcsine/Code/travetto/module/transformer/src/importer.ts) handles both `ImportDeclaration` and `ExportDeclaration` uniformly using shared helpers (`#isFilterableModule`, `#getFilterableSpecifiers`, `#filterSpecifiers`, `#collectSpecifierSymbols`):
- Resolves alias chains via `checker.getAliasedSymbol(symbol)` when `symbol.flags & tss.SymbolFlags.Alias`.
- Retains bindings if `checker.isUnknownSymbol(resolved)` or `(resolved.flags & tss.SymbolFlags.Value) !== 0`.
- Drops empty `ImportDeclaration` (when `!clause.name`) and empty `ExportDeclaration` statements after filtering.

### 4.3 `AstPatcher` Exact Source-Map Emit Flow

```mermaid
flowchart TD
    O["Original RemoteSourceFile (sourceFile.text)"] --> D["AST Diff Walker"]
    T["Transformed SourceFile"] --> D
    D -->|"Unchanged RemoteNode"| K["Keep verbatim slice in MagicString (1:1 map)"]
    D -->|"Modified container / statement / member"| R["Recurse into children & modifiers"]
    D -->|"Added / rewritten node"| B["Queue PrintRequest"]
    B --> P["1x api.batch(...printNode.gen)"]
    P --> MS["MagicString.overwrite / prependLeft / appendRight"]
    K --> MS
    MS --> TS["patchedTs + M1 (MagicString.generateMap)"]
    TS --> TM["api.transpileModule(patchedTs, { sourceMap: true })"]
    TM --> JS["output.js + M2"]
    M1["M1"] --> COMP["@jridgewell/trace-mapping + @jridgewell/gen-mapping"]
    M2["M2"] --> COMP
    COMP --> FMT["CompilerUtil.formatSourceMap()"]
    FMT --> MAP["Exact output.js.map (output.js -> original.ts)"]
```

- JSX runtime imports (`support/jsx-runtime` and `./jsx-runtime`) are rewritten via `/(support\/|\.\/)jsx-runtime(?:\.ts)?"/g` → `'$1jsx-runtime.js"'` so both `.js` and `.d.ts` files resolve `.js`.

---

## 5. Shipped Module Structure (`@travetto/transformer` & `@travetto/compiler`)

### 5.1 `@travetto/transformer`

- [`package.json`](file:///Users/arcsine/Code/travetto/module/transformer/package.json): `typescript` set to `^7.1.1-rc`.
- [`__index__.ts`](file:///Users/arcsine/Code/travetto/module/transformer/__index__.ts): Exports core transformer types, utilities, `VisitorFactory`, `TransformerState`, and `TransformerManager` (no custom `ts` facade or factory wrapper).
- [`src/manager.ts`](file:///Users/arcsine/Code/travetto/module/transformer/src/manager.ts): `init(checker, program)` and `transform(sourceFile)` backed by snapshot-scoped `SimpleResolver`.
- [`src/visitor.ts`](file:///Users/arcsine/Code/travetto/module/transformer/src/visitor.ts): Uses `visitEachChild` from `typescript/ast`, `nodeToType` without `TransformationContext`, and `state.factory.updateSourceFile(node, statements, node.endOfFileToken)`.
- [`src/state.ts`](file:///Users/arcsine/Code/travetto/module/transformer/src/state.ts): Sets `factory = AstFactory` (`typescript/ast/factory`), exposes `getText(node)`, `getRange(node)`, `getLine(node)`, `createIdentifier(string | ts.Node)`, narrowed `importDecorator`, snapshot-cached `getDecoratorList` (`WeakMap.getOrInsertComputed`), inline `getJSDocTags` return-tag lookup, `canRedeclare`/`hasIdentifierName` type guards, and `Δm_1` module identifier.
- [`src/importer.ts`](file:///Users/arcsine/Code/travetto/module/transformer/src/importer.ts): Uses `typescript/ast/factory` directly, batched specifier symbol resolution, shared import/export filtering, and `factory.updateSourceFile(..., endOfFileToken)`.
- [`src/resolver/service.ts`](file:///Users/arcsine/Code/travetto/module/transformer/src/resolver/service.ts), [`src/resolver/builder.ts`](file:///Users/arcsine/Code/travetto/module/transformer/src/resolver/builder.ts), [`src/resolver/cache.ts`](file:///Users/arcsine/Code/travetto/module/transformer/src/resolver/cache.ts):
  - `VisitCache` keyed by `tsType.id`.
  - `SimpleResolver` provides `isDefaultLibrary(source)`, unwraps `getOriginalNode` in `getType`, resolves `NodeHandle` declarations, and passes `optional` via `tsFieldTypes` rather than mutating `Type` objects.
  - `TypeCategorize` uses `resolver.isDefaultLibrary(source)` directly; `TypeBuilder.composition.build` collapses 2-element `BooleanLiteral` unions early.
- [`src/util/doc.ts`](file:///Users/arcsine/Code/travetto/module/transformer/src/util/doc.ts): Stateless `DocUtil` using a `WeakMap<tss.Checker, Map<number, readonly tss.JSDocTagInfo[]>>`; `readDocTag` and `hasDocTag` accept `ts.Node` directly while `readDocTagType` and `hasDocTagType` take `tss.Type | tss.Symbol` with explicit `checker`; `extractQuoted` extracts quoted tag tokens; `getDocComment` uses `text || def`.
- [`src/util/core.ts`](file:///Users/arcsine/Code/travetto/module/transformer/src/util/core.ts), [`src/util/declaration.ts`](file:///Users/arcsine/Code/travetto/module/transformer/src/util/declaration.ts), [`src/util/decorator.ts`](file:///Users/arcsine/Code/travetto/module/transformer/src/util/decorator.ts), [`src/util/literal.ts`](file:///Users/arcsine/Code/travetto/module/transformer/src/util/literal.ts), [`src/util/import.ts`](file:///Users/arcsine/Code/travetto/module/transformer/src/util/import.ts):
  - `CoreUtil`: `setSyntheticText`/`getNodeText` (checks synthetic `WeakMap`, then `Identifier`/`PrivateIdentifier.text`, then remote `original.getText`), `getRangeOf`, `getSymbol` (`type instanceof tss.Symbol`), `createAccess`, `createDecorator`, `isAbstract`.
  - `DeclarationUtil`: `isConstantDeclaration`, `isPublic`, `isOptionalDeclaration`, `isClassType`, `getDeclarations` (`handle.resolve()`), `getAccessorPair` (`CoreUtil.getNodeText`), `isStatic` (`getCombinedModifierFlags`), `ensureConstructor`.
  - `LiteralUtil`: Shared `getPropertyName` helper for `toLiteral` and `getObjectValue`, and direct `typescript/ast/factory` calls.

### 5.2 `@travetto/compiler`

- [`package.json`](file:///Users/arcsine/Code/travetto/module/compiler/package.json): Adds `magic-string`, `@jridgewell/gen-mapping`, and `@jridgewell/trace-mapping`.
- [`src/program.ts`](file:///Users/arcsine/Code/travetto/module/compiler/src/program.ts): Extracted `CompilerProgram` managing `API`, `Snapshot` lifecycle/reconfiguration, `fileNotifications`, `TransformerManager.init`, and `dispose()`.
- [`src/emit.ts`](file:///Users/arcsine/Code/travetto/module/compiler/src/emit.ts): Extracted `CompilerEmitUtil` handling batched `api.batch()` `.d.ts`/diagnostics, untransformed fast path, `AstPatcher` invocation, diagnostic filtering/formatting (`flattenDiagnosticMessage` + `startPosition`), module specifier extraction, and JSX runtime `.js` rewrite.
- [`src/patcher.ts`](file:///Users/arcsine/Code/travetto/module/compiler/src/patcher.ts): `AstPatcher` AST-diff splicer and composed source-map generator.
- [`src/util.ts`](file:///Users/arcsine/Code/travetto/module/compiler/src/util.ts): Adds `CompilerUtil.formatSourceMap` and `SourceMapMetadata`.
- [`src/state.ts`](file:///Users/arcsine/Code/travetto/module/compiler/src/state.ts): Slimmed orchestration state delegating TS 7.1 lifecycle and emit to `CompilerProgram` and `CompilerEmitUtil`, keeping `realpath` and `writeFile` intact (zero test file changes).
- [`src/server/server.ts`](file:///Users/arcsine/Code/travetto/module/compiler/src/server/server.ts) & [`src/compiler.ts`](file:///Users/arcsine/Code/travetto/module/compiler/src/compiler.ts): Safe `once`/`off` listen handling, explicit SSE listener teardown on close, and `dispose()` on shutdown.

---

## 6. Per-File Transformer Summary

All concrete transformers import `* as ts from 'typescript/ast'` (and `* as tss from 'typescript/sync'` where needed) directly, call native `typescript/ast/factory` methods via `state.factory`, and use `state.*` helpers instead of raw `.getText()` calls:

| File | Key TS 7.1 Adaptations & Post-Rollout Cleanups |
|---|---|
| [`transformer.rewrite-path-import.ts`](file:///Users/arcsine/Code/travetto/module/runtime/support/transformer.rewrite-path-import.ts) | `node.moduleSpecifier.text` + native `state.factory.updateSourceFile(..., node.endOfFileToken)` |
| [`transformer.dynamic-import.ts`](file:///Users/arcsine/Code/travetto/module/runtime/support/transformer.dynamic-import.ts) | Native `state.factory.updateCallExpression` forwarding `node.questionDotToken` |
| [`transformer.debug-method.ts`](file:///Users/arcsine/Code/travetto/module/runtime/support/transformer.debug-method.ts) | `node.postfixToken` + native `state.factory.updateMethodDeclaration` |
| [`transformer.console-log.ts`](file:///Users/arcsine/Code/travetto/module/runtime/support/transformer.console-log.ts) | `.text` instead of `.escapedText`, `state.getLine(node)`, and `state.fromLiteral(...)` |
| [`transformer.function-metadata.ts`](file:///Users/arcsine/Code/travetto/module/runtime/support/transformer.function-metadata.ts) + [`metadata.ts`](file:///Users/arcsine/Code/travetto/module/runtime/support/transformer/metadata.ts) | `node.name.text`, `state.getText(node)`, `state.getRange(...)`, and `this` (`ThisKeyword`) in `registerClass` static block |
| [`transformer.concrete-type.ts`](file:///Users/arcsine/Code/travetto/module/runtime/support/transformer.concrete-type.ts) | `#isConcreteSimple` via `DocUtil.hasDocTag(node, 'concrete') && DocUtil.readDocTag(node, 'concrete').length === 0`, `state.getText(name)`, explicit `[SyntaxKind.ExportKeyword]` modifier |
| [`transformer.assert.ts`](file:///Users/arcsine/Code/travetto/module/test/support/transformer.assert.ts) | Static `SyntaxKind` operator map, `tss.isRemoteNode(ts.getOriginalNode(exp)) && exp.text === 'assert'`, `state.getText(...)`, `state.getLine(node)`, `state.createAccess(...)` |
| [`transformer.schema.ts`](file:///Users/arcsine/Code/travetto/module/schema/support/transformer.schema.ts) + [`transformer/util.ts`](file:///Users/arcsine/Code/travetto/module/schema/support/transformer/util.ts) | `state.factory.createNodeArray`, `DeclarationUtil.isStatic`, `DeclarationUtil.isOptionalDeclaration`, `CoreUtil.setSyntheticText`, `tss.isRemoteNode(node)`, `state.getText(node.name)`, `DocUtil.readDocTag(node, name)` |
| [`doc/transformer.upper.ts`](file:///Users/arcsine/Code/travetto/module/transformer/doc/transformer.upper.ts) + [`global-test/.../transformer.upper-case.ts`](file:///Users/arcsine/Code/travetto/global-test/transformer-test/support/transformer.upper-case.ts) | `state.getText(...)`, `state.createIdentifier(...)`, and `node.postfixToken` |

---

## 7. Benchmarks & Verification

### 7.1 Build Performance vs. `main` (TS 6.0.3)

| Metric | `main` (TS 6.0.3) | `feat/ts71-migration` (TS 7.1) | Delta |
|---|---|---|---|
| **Cold clean build** (`npx trvc clean && npx trvc build`) | 15.14s | **~7.05s – 9.55s** (latest post-cleanup runs: 7.05s–7.38s warm OS cache / ~9.25s–9.55s cold) | **~1.6x–2.1x faster** |
| **No-op build** | 0.82s | **0.81s** | On par |
| **1-file incremental build** | 3.32s | **1.17s** | **2.83x faster (-64.7%)** |

### 7.2 Verification Commands & Results (`typescript@7.1.1-rc`)

- **Lint & Format (`npx trv lint:check --fix`, `npx trv lint:format`):** 0 warnings, 0 errors across 1,079 files; 1,152 files formatted.
- **Full Clean Build (`npx trvc stop && npx trvc clean && npx trvc build`):** 0 errors across 1,130 workspace files.
- **Test Suites:**
  - Core suites (`runtime`, `schema`, `compiler`, `test`, `di`, `model-sqlite` dialect, `transformer-test`): 256/262 passed, 0 failed, 0 errored, 6 skipped.
  - Full monorepo (`npx trv test -f tap-summary`): 1,827/1,893 passed, 0 failed, 0 errored, 66 skipped.
- **Daemon & Process Cleanup (`npx trvc stop`):** Exits cleanly with zero orphaned `tsgo` / `tsc` processes.
