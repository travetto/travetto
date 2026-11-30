# TypeScript 7.1 Compiler Integration & Transformer Migration Architecture

> **Feasibility Verdict: 100% Portable — with a clean architectural split between native checking/declarations and client-side AST transformation + JS emit.**
>
> All API details in this document were verified directly against the published **`typescript@7.1.0-dev.20261129.1`** `.d.ts` definitions and JS runtime internals, and audited against Travetto's `typescript@6.0.3` codebase.

---

## 1. Executive Summary & Architectural Shift

TypeScript 7.0 replaced the monolithic JS compiler with the native Go binary (`tsc`/`tsgo`), removing the in-process `ts.createProgram()` and `program.emit(..., customTransformers)` hooks. **TypeScript 7.1** restores a modular programmatic API over a persistent Go IPC server — **without** `customTransformers` on emit, **but with** full client-side AST traversal/synthesis (`typescript/ast/*`), server-side AST printing (`api.printer`), single-file transpilation (`api.transpileModule`), layered virtual filesystems (`typescript/fs`), and incremental `Snapshot` updates.

| Capability | TS 6.x (`typescript`) | TS 7.1 (`typescript/*`) | Travetto Migration Impact |
|---|---|---|---|
| **Program / Checker / Diagnostics** | In-process `ts.createProgram` + `CompilerHost` | `API` + `Snapshot` + `Program` + `Checker` (`typescript/sync`) | Replace `CompilerHost` with `Snapshot` + `fileNotifications` |
| **AST Nodes, Guards, Visitors, Factory** | Monolithic `ts.*` / `ts.factory.*` | `typescript/ast`, `/is`, `/factory`, `/visitor`, `/utils`, `/clone` | Client-side `visitEachChild` + AST synthesis still work |
| **Custom Transformers on `emit()`** | `program.emit(..., customTransformers)` | **Removed** on `emit()`, `getJavaScriptEmit()`, `getDeclarationEmit()`, and `transpileModule()` | Decouple `.d.ts` + diagnostics (native Go on original `Program`) from transformed `.js` emit |
| **AST Printing** | `ts.createPrinter().printFile()` | `api.printer.printFile(sf)` / `api.printer.printNode(node)` | Encodes JS AST to binary, prints in Go |
| **Compiler Options Used by Travetto** | `experimentalDecorators`, `importHelpers`, `noEmitHelpers`, `jsx: react-jsx`, `allowImportingTsExtensions`, `erasableSyntaxOnly`, `sourceMap`, `declaration`, `declarationMap` | **All verified present** in `compilerOptions.generated.d.ts` | Zero compiler-option blockers |
| **Content Mappers (`contentMappers`)** | N/A | Pre-parse JSON-RPC protocol for `.vue`/`.svelte` | **Not suitable** for Travetto (runs pre-type-check with no `Checker` access) |

### Why `.d.ts` Emit Stays 100% Native Go

In `module/transformer/src/manager.ts`, Travetto only registers `before: [visitor.visitor()]` and **never** uses `afterDeclarations`. Because `before` transformers only affect JS output (never `.d.ts`), `program.getDeclarationEmit([file])` on the unmodified TS 7.1 `Program` produces equivalent `.d.ts` and `.d.ts.map` files at native Go speed.

### Pipeline Comparison

```mermaid
flowchart LR
    subgraph TS6["Current: TypeScript 6.x (In-Process)"]
        S6[".ts Source"] --> P6["ts.Program + CompilerHost"]
        P6 --> D6["Diagnostics"]
        P6 --> E6["program.emit(before: VisitorFactory)"]
        E6 --> JS6[".js + .js.map"]
        E6 --> DTS6[".d.ts + .d.ts.map"]
    end

    subgraph TS71["Target: TypeScript 7.1 (Go IPC + Client AST)"]
        S7[".ts Source"] --> SN["Snapshot / Program (typescript/sync)"]
        SN --> B1["api.batch(): Diagnostics + getDeclarationEmit"]
        B1 --> D7["Diagnostics"]
        B1 --> DTS7[".d.ts + .d.ts.map (Native Go)"]
        SN --> AST["RemoteSourceFile + Checker"]
        AST --> VF["VisitorFactory (typescript/ast/visitor)"]
        VF --> TAST["Transformed AST"]
        TAST --> EM["JS Emit (Print/Splice + transpileModule)"]
        EM --> JS7[".js + .js.map"]
    end
```

---

## 2. Architectural Decisions

1. **JS Emit & Source Maps (`.js.map`) — Two-Stage Rollout:**
   Because `api.printer.printFile(transformedAst)` returns plain TypeScript text without a source map, feeding its output straight to `api.transpileModule(printedTs, { sourceMap: true })` produces a `.js.map` pointing to `printedTs` lines rather than `original.ts` lines (drifting whenever imports, `Δm`, `static {}` blocks, decorators, or synthetic schema classes are inserted). Since `module/compiler/bin/hook.js` enables `--enable-source-maps` and `module/pack/support/rollup/rollup-travetto-sourcemaps.ts` consumes `.js.map`:
   - **Stage 1 (MVP Parity):** `api.printer.printFile(transformedAst, { preserveSourceNewlines: true })` → `api.transpileModule(tsText, { compilerOptions, fileName })`. Fast to build (~50 lines) and immediately proves the monorepo compiles and passes tests.
   - **Stage 2 (Exact `.js.map` Source Maps):** Replace whole-file `printFile` with an **AST-Diff Surgical Splicer (`AstPatcher`)** using `magic-string` + batched `api.printer.printNode.gen(...)` + `@jridgewell/remapping` (composing `M1: original.ts → transformed.ts` with `M2: transformed.ts → output.js`).
2. **`typescript/sync` vs `typescript/async` — Use `typescript/sync`:**
   Keeps `VisitorFactory`, `TransformerState`, `SimpleResolver`, and all 8 `TransformerHandler` callbacks synchronous while still supporting `api.batch(...)` with `.gen()` generators to collapse hot-path RPC loops into single IPC round trips.
3. **Factory Ergonomics — Lightweight `AstFactory` Facade on `TransformerState`:**
   Wraps `typescript/ast/factory` with TS 7.1 defaults (`TokenFlags.None`, `NodeFlags.None`, `questionDotToken: undefined`) and restores missing/changed helpers (`createTrue`, `createFalse`, `createNull`, `createThis`, `createSuper`, `createPrefixMinus`, `createUniqueName`, `createModifiersFromModifierFlags`), minimizing churn across all 8 transformers and user-authored plugins.
4. **Target TypeScript Package Version — `7.1.0-beta` (then `^7.1.0` at GA):**
   Develop and validate against `typescript@7.1.0-beta` (or pinned `7.1.0-dev.*`) on a feature branch / stacked PR chain, then bump to `^7.1.0` once 7.1 GA lands.

---

## 3. TypeScript 7.1 Compiler Integration API Deep Dive

### 3.1 Modular Entry Points

```ts
// Compiler client, Program, Snapshot, Checker, Printer, Diagnostics, Flags
import {
  API,
  type Checker,
  type CompilerOptions,
  DiagnosticCategory,
  flattenDiagnosticMessage,
  isRemoteNode,
  JsxEmit,
  ModifierFlags,
  ModuleKind,
  ModuleResolutionKind,
  type NodeHandle,
  ObjectFlags,
  type Program,
  type Project,
  type RawCompilerOptions,
  type Signature,
  type Snapshot,
  type Symbol as TsSymbol,
  SymbolFlags,
  type Type as TsType,
  TypeFlags
} from 'typescript/sync';

// Virtual / layered filesystems
import { createFileSystemLayer, type FileSystemCallbacks, serverFS } from 'typescript/fs';

// AST types, enums, guards, visitors, factory, utils
import {
  formatSyntaxKind,
  getAllJSDocTags,
  getCombinedModifierFlags,
  getCombinedNodeFlags,
  getJSDocTags,
  getOriginalNode,
  type Node,
  NodeFlags,
  setOriginalNode,
  type SourceFile,
  SyntaxKind,
  TokenFlags
} from 'typescript/ast';
import * as astFactory from 'typescript/ast/factory';
import * as astIs from 'typescript/ast/is';
import { visitEachChild, visitNode, visitNodes } from 'typescript/ast/visitor';
```

### 3.2 Process, Snapshot, and Watch Lifecycle

1. **`API` (`new API({ cwd, fs })`)**:
   - Spawns a persistent Go `tsc` server process communicating over synchronous IPC.
   - **MUST be explicitly disposed** (`api.close()` / `[Symbol.dispose]()`) in `Compiler.#shutdown()` and in unit tests (`CompilerState.dispose()`), otherwise orphaned Go child processes keep Node alive.
   - Supports optional host `fs?: FileSystemCallbacks` (`serverFS.useOS` falls back directly to the Go server's OS filesystem, avoiding reverse-IPC overhead for normal files).
2. **`Snapshot` (Do NOT use `api.createProgram` for incremental/watch builds)**:
   - `api.createProgram(...)` wraps an internal single-use owned snapshot that cannot be updated incrementally.
   - Instead, create an explicit `Snapshot` with a synthetic program:
     ```ts
     let snapshot = api.createSnapshot({
       createPrograms: [{ rootFiles: this.getAllFiles(), compilerOptions: rawOptions }]
     });
     let program = snapshot.operation.createdPrograms[0];
     let project = program.getProject(); // exposes .program, .checker, .languageService
     ```
   - On watch batches or file changes:
     ```ts
     const nextSnapshot = snapshot.update({
       fileNotifications: { changed, created, deleted },
       ...(rootFilesChanged
         ? { reconfigurePrograms: [{ id: program.id, rootFiles: this.getAllFiles(), compilerOptions: rawOptions }] }
         : {})
     });
     snapshot.dispose(); // Release old Go snapshot memory
     snapshot = nextSnapshot;
     program = snapshot.getProgram(program.id)!;
     project = program.getProject();
     ```
   - **Critical:** `Checker`, `Type`, `Symbol`, `Signature`, and `NodeHandle` objects are scoped to a `Snapshot`. Whenever `snapshot` is replaced, call `transformerManager.init(project.checker, program)` and clear all snapshot-scoped caches.
3. **Config Parsing**:
   - `api.parseConfigFile(tsconfigFile)` replaces `ts.readJsonConfigFile` + `ts.parseJsonSourceFileConfigFileContent`.
   - `rawOptions` (`RawCompilerOptions`) supports all options in `module/compiler/tsconfig.trv.json` (`experimentalDecorators`, `importHelpers`, `noEmitHelpers`, `allowImportingTsExtensions`, `erasableSyntaxOnly`, `jsx: JsxEmit.ReactJSX`, `declaration`, `declarationMap`, `sourceMap`).
4. **Module Resolution**:
   - `program.getResolvedModuleFromModuleSpecifier(specifier, tsSourceFile)` replaces `ts.resolveModuleName(...)`, directly reusing the active program's resolution cache.
5. **Diagnostics**:
   - `DiagnosticResponse` provides `category`, `text`, `messageChain`, `startPosition?: { line, character }` (0-based), `pos`, `end`, `fileName`, and `code`.
   - Use `flattenDiagnosticMessage(diagnostic)` (exported from `typescript/sync`) and `diagnostic.startPosition` (`line + 1`, `character + 1`) without needing to fetch the source file.

### 3.3 Complete TS 6.x → TS 7.1 Breaking Changes Matrix

#### A. `Program`, `Checker`, `Type`, `Symbol`, `Signature`

| TS 6.x Pattern (Current Code) | TS 7.1 Equivalent | Notes / Critical Pitfall |
|---|---|---|
| `program.getTypeChecker()` | `program.getProject().checker` | Removed from `Program` |
| `type.getFlags()` | `type.flags` | Method removed; readonly property only |
| `ts.getObjectFlags(type)` (internal) | `type.isObjectType() ? type.objectFlags : 0` | Official public property on `ObjectType` |
| `type.symbol` | `type.getSymbol()` | `.symbol` is an internal `CompactSymbolReference`, NOT a `Symbol` |
| `type.aliasSymbol` / `type.aliasTypeArguments` | `type.getAliasSymbol()` / `type.getAliasTypeArguments()` | Methods returning `Symbol \| undefined` / `readonly Type[]` |
| `type.target` | `type.isTypeReference() ? type.getTarget() : undefined` | Method call (`GenericType` / `TupleType`) |
| `type.types` (Union/Intersection/Template) | `type.getTypes()` | Method call returning `readonly Type[]` |
| `type.isUnion()` / `isIntersection()` / `isLiteral()` / `isStringLiteral()` | `isUnionType()` / `isIntersectionType()` / `isLiteralType()` / `isStringLiteralType()` | Renamed |
| `type.isUnionOrIntersection()` | `type.isUnionType() \|\| type.isIntersectionType()` | Method removed |
| `type.isClass()` | `type.isObjectType() && !!(type.objectFlags & ObjectFlags.Class)` | **`isClass()` removed!** Only `isClassOrInterface()` exists |
| `resType.resolvedTypeArguments` (internal) | `resType.isTypeReference() ? checker.getTypeArguments(resType) : []` | Internal property removed |
| `Object.defineProperty(memberType, UNDEFINED, ...)` | Pass `optional: boolean` in `ResolverContext` / `WeakSet` | **CRITICAL:** TS 7.1 `TypeObject`s are shared singletons in `ProjectObjectRegistry`! Never mutate them |
| `symbol.getName()` / `symbol.getFlags()` | `symbol.name` / `symbol.flags` | Readonly properties only |
| `symbol.getDeclarations()` | `symbol.declarations.map(h => h.resolve()).filter(Boolean)` | `declarations` is `readonly NodeHandle<Declaration>[]` |
| `symbol.valueDeclaration` | `symbol.valueDeclaration?.resolve()` | `NodeHandle<Declaration> \| undefined` |
| `symbol.getJsDocTags()` | `symbol.getJsDocTags(checker)` | **Requires `checker` arg** AND `tag.text` is `string \| undefined` (NOT `SymbolDisplayPart[]`) |
| `signature.parameters` | `signature.getParameters()` | `.parameters` is internal `CompactSymbolReference[]` |
| `sourceFile.includes('typescript/lib')` | `program.isSourceFileDefaultLibrary(source)` | **CRITICAL:** TS 7.1 embedded libs may live at virtual paths (e.g. `bundled:///libs/...`) |

#### B. AST Nodes, Guards, and Utilities

| TS 6.x Pattern (Current Code) | TS 7.1 Equivalent | Notes / Critical Pitfall |
|---|---|---|
| `identifier.escapedText` | `identifier.text` | `escapedText` removed on `Identifier` |
| `node.questionToken` on `PropertyDeclaration` / `MethodDeclaration` / `PropertySignature` | `node.postfixToken?.kind === SyntaxKind.QuestionToken` | **CRITICAL:** `NamedMemberBase` uses `postfixToken?: QuestionToken \| ExclamationToken`! Checking truthiness alone breaks `prop!: T` (`ParameterDeclaration` still uses `questionToken`) |
| `node.original` | `getOriginalNode(node)` from `typescript/ast` | Stored in a `WeakMap` |
| `checker.getTypeAtLocation(node)` | `checker.getTypeAtLocation(getOriginalNode(node))` | **CRITICAL:** `Checker` throws if passed a synthesized/updated `NodeObject` instead of a `RemoteNode`! Always unwrap `getOriginalNode(node)` first |
| `ts.getDecorators(node)` | `canHaveDecorators(node) ? node.modifiers?.filter(isDecorator) : undefined` | Removed (`node.getModifiers()` returns non-decorator modifiers; `node.modifiers` includes both) |
| `ts.getJSDocReturnType(node)` | `getJSDocTags(node).find(isJSDocReturnTag)?.typeExpression?.type` | Helper removed |
| `ts.getLineAndCharacterOfPosition(sf, pos)` | `sf.getLineAndCharacterOfPosition(pos)` | Method on `SourceFile` |
| `ts.isParameter` / `isGetAccessor` / `isSetAccessor` / `isPropertySignature` / `isClassLike` | `isParameterDeclaration` / `isGetAccessorDeclaration` / `isSetAccessorDeclaration` / `isPropertySignatureDeclaration` / `isClassLikeDeclaration` | Renamed in `typescript/ast/is` |
| `ts.visitEachChild(node, visitor, ctx)` | `visitEachChild(node, visitor)` (`typescript/ast/visitor`) | No `TransformationContext` parameter |
| `DeclarationUtil.isConstantDeclaration` (`.getText().startsWith('const ')`) | `Boolean(getCombinedNodeFlags(node) & NodeFlags.Const)` | Works reliably in TS 7.1 |
| `JSDoc.comment` as `string` | `getTextOfJSDocComment(doc.comment)` | TS 7.1 `JSDoc.comment` is `NodeArray<JSDocComment>` |
| `node.getSourceFile()` truthiness on synthetic node | `isRemoteNode(node)` | On synthetic `NodeObject`, `getSourceFile()` walks to root `this`, NOT `undefined` |
| `cls.getText = () => ...` | `WeakMap<Node, string>` (`CoreUtil.setSyntheticText` / `getNodeText`) | Avoids mutating `NodeObject` methods |

#### C. `typescript/ast/factory` Signature Differences

| TS 6.x `ts.factory.*` | TS 7.1 `typescript/ast/factory` |
|---|---|
| `createStringLiteral(text)` | `createStringLiteral(text, TokenFlags.None)` |
| `createNumericLiteral(num)` | `createNumericLiteral(`${num}`, TokenFlags.None)` |
| `createBigIntLiteral(str)` | `createBigIntLiteral(str.endsWith('n') ? str : `${str}n`, TokenFlags.None)` |
| `createRegularExpressionLiteral(text)` | `createRegularExpressionLiteral(text, TokenFlags.None)` |
| `createTrue()` / `createFalse()` / `createNull()` / `createThis()` / `createSuper()` | `createKeywordExpression(SyntaxKind.TrueKeyword \| FalseKeyword \| NullKeyword \| ThisKeyword \| SuperKeyword)` |
| `createPrefixMinus(expr)` | `createPrefixUnaryExpression(SyntaxKind.MinusToken, expr)` |
| `createCallExpression(expr, typeArgs, args)` | `createCallExpression(expr, undefined, typeArgs, args, NodeFlags.None)` |
| `updateCallExpression(node, expr, typeArgs, args)` | `updateCallExpression(node, expr, node.questionDotToken, typeArgs, args)` |
| `createPropertyAccessExpression(expr, name)` | `createPropertyAccessExpression(expr, undefined, typeof name === 'string' ? createIdentifier(name) : name, NodeFlags.None)` |
| `createElementAccessExpression(expr, index)` | `createElementAccessExpression(expr, undefined, typeof index === 'number' ? createNumericLiteral(`${index}`, TokenFlags.None) : index, NodeFlags.None)` |
| `createPropertyAssignment(name, init)` | `createPropertyAssignment(undefined, typeof name === 'string' ? createIdentifier(name) : name, undefined, undefined, init)` |
| `createPropertyDeclaration(mods, name, qToken, type, init)` | `createPropertyDeclaration(mods, typeof name === 'string' ? createIdentifier(name) : name, postfixToken, type, init)` |
| `createFunctionDeclaration(mods, star, name, tp, params, type, body)` | `name` MUST be `Identifier \| undefined` (not `string`) |
| `createClassStaticBlockDeclaration(body)` | `createClassStaticBlockDeclaration(undefined, body)` |
| `createConstructorDeclaration(mods, params, body)` | `createConstructorDeclaration(mods, undefined, params, undefined, body)` |
| `updateConstructorDeclaration(node, mods, params, body)` | `updateConstructorDeclaration(node, mods, node.typeParameters, params, node.type, body)` |
| `updateGetAccessorDeclaration(node, mods, name, params, type, body)` | `updateGetAccessorDeclaration(node, mods, name, node.typeParameters, params, type, body)` |
| `updateSetAccessorDeclaration(node, mods, name, params, body)` | `updateSetAccessorDeclaration(node, mods, name, node.typeParameters, params, undefined, body)` |
| `updateMethodDeclaration(node, mods, star, name, qToken, ...)` | `postfixToken` replaces `questionToken` |
| `updateSourceFile(sf, stmts, ...)` | `updateSourceFile(sf, stmts, sf.endOfFileToken)` |
| `updateImportClause(clause, isTypeOnly, name, bindings)` | `updateImportClause(clause, name, bindings)` (use `createImportClause` if changing `phaseModifier`) |
| `updateExportDeclaration(node, mods, isTypeOnly, clause, spec, attrs)` | `updateExportDeclaration(node, mods, clause, spec, attrs)` |
| `createUniqueName(text)` | **Removed** — implement per-file unique identifier generator in `TransformerState` |
| `createModifiersFromModifierFlags(flags)` | **Removed** — implement helper converting `ModifierFlags` bits to `createToken(SyntaxKind.*Keyword)[]` |

---

## 4. IPC Performance & Type-Only Re-Export Correctness

### 4.1 Mandatory IPC Optimizations

In TS 7.1, every uncached `Checker` / `Symbol` / `Printer` call crosses a synchronous IPC boundary (~20–100µs). Build these 5 optimizations into core `@travetto/transformer` and `@travetto/compiler` from Day 1:

1. **Snapshot-Scoped `DecoratorMeta` Cache (`SimpleResolver`) + Per-File `WeakMap<Node, DecoratorMeta[]>` (`TransformerState`):**
   Today, `state.getDecoratorList(node)` is called up to **9 times on the exact same property node** during `@Schema` processing, each issuing 4–5 checker/JSDoc calls. Caching `getDecoratorList(node)` per node AND caching resolved decorator metadata (`{ file, module, targets, options }`) by `Symbol.id` across the entire `Snapshot` eliminates ~90% of decorator IPC traffic.
2. **Snapshot-Scoped `JSDocTagInfo` Cache (`SimpleResolver`):**
   TS 7.1's `Symbol.getJsDocTags(checker)` is **not** cached internally by `Symbol`. Memoize `Map<number, readonly JSDocTagInfo[]>` by `symbol.id` inside `SimpleResolver`.
3. **Plural Batch Queries in `ImportManager`:**
   Use TS 7.1 `Checker`'s plural overloads (`checker.getSymbolAtLocation(nodes: readonly Node[])`) to resolve all import/export specifiers in a file in **1 IPC call**.
4. **Batched Per-File Diagnostics & `.d.ts` Emit (`api.batch()`):**
   In `CompilerState.compileSourceFile`, issue all 4 read-only Go requests in **1 IPC round trip**:
   ```ts
   const [declEmit, semantic, syntactic, declaration] = this.#api.batch(
     program.getDeclarationEmit.gen([sourceFile]),
     program.getSemanticDiagnostics.gen(sourceFile),
     program.getSyntacticDiagnostics.gen(sourceFile),
     program.getDeclarationDiagnostics.gen(sourceFile)
   );
   ```
5. **Untransformed Fast-Path:**
   If `transformed === originalSourceFile` (no AST changes), skip `printer` + `transpileModule` and call `program.getJavaScriptEmit([sourceFile])` directly.

### 4.2 Critical Catch: Type-Only Re-Exports Under `transpileModule`

Files such as `module/test/__index__.ts` contain type-only re-exports without the `type` keyword:
```ts
export { TestWatchEvent } from './src/worker/types.ts';
```
Because `api.transpileModule()` has **no TypeChecker**, it cannot elide `TestWatchEvent` and would emit an invalid runtime ESM export that crashes Node.js.

**Required Fix in `module/transformer/src/importer.ts`:**
Extend `finalizeImportExportExtension` to strip type-only specifiers from **both** `ImportDeclaration` (`NamedImports`) and `ExportDeclaration` (`NamedExports`):
1. Batch-resolve `checker.getSymbolAtLocation(specifierIdentifiers)` in one IPC call.
2. For each specifier: resolve aliases via `symbol.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol`.
3. Keep the specifier if `checker.isUnknownSymbol(resolved)` (safe fallback) OR `(resolved.flags & SymbolFlags.Value) !== 0`.
4. Drop any `ImportDeclaration` whose `NamedImports` becomes empty (when there is no default `clause.name`), and drop any `ExportDeclaration` whose `NamedExports` becomes empty.
*(This also fixes the latent bug in current `importer.ts` that bit-masked `ObjectFlags` with `SymbolFlags`.)*

### 4.3 Stage 2 Exact Source-Map Emit Architecture (`AstPatcher`)

```mermaid
flowchart TD
    O["Original RemoteSourceFile (original.text)"] --> D["AST-Diff Walker (original, transformed)"]
    T["Transformed SourceFile"] --> D
    D -->|"Unchanged RemoteNode (newNode === oldNode)"| K["Keep verbatim slice in MagicString (1:1 map)"]
    D -->|"Modified container (SourceFile, Class, Method, Block, Constructor)"| R["Recurse into statements/members/modifiers/params"]
    D -->|"Added / Replaced node"| B["Collect into print batch"]
    B --> P["1x api.batch(...printNode.gen(node))"]
    P --> MS["MagicString.overwrite / prependLeft / appendRight"]
    K --> MS
    MS --> TS["transformedTs + M1 (original.ts -> transformed.ts)"]
    TS --> TM["api.transpileModule(transformedTs, { sourceMap: true })"]
    TM --> JS["output.js + M2 (transformed.ts -> output.js)"]
    M1["M1"] --> RM["@jridgewell/remapping(M2, M1)"]
    JS --> RM
    RM --> MAP["Exact output.js.map (output.js -> original.ts)"]
```

- Unchanged `RemoteNode` subtrees stay verbatim from `original.text` (preserving 1:1 line/column mappings and shrinking IPC payloads).
- Structural insertions (`import * as Δ...`, `const Δm = [...]`, `static { ... }`, decorators, debugger guard) use `prependLeft`/`appendRight` at exact token anchors.
- Arbitrary rewrites (`MakeUpper`, `ConsoleLogTransformer`, `AssertTransformer`) fall back cleanly to `magicString.overwrite(oldNode.getStart(source), oldNode.getEnd(), printedNewNode)`.

---

## 5. Core Migration Blueprint (`@travetto/transformer` & `@travetto/compiler`)

### 5.1 `@travetto/transformer`

- **`module/transformer/package.json`**: Bump `"typescript"` to `"7.1.0-beta"` (and in Stage 2 add `"magic-string"` + `"@jridgewell/remapping"`).
- **NEW `module/transformer/src/ast/factory.ts` & `module/transformer/src/ast/index.ts`**:
  - Implement `AstFactory` wrapping `typescript/ast/factory` with ergonomic defaults and `createTrue`/`createFalse`/`createNull`/`createThis`/`createSuper`/`createPrefixMinus`/`createModifiersFromModifierFlags`/`createUniqueName`.
  - Re-export TS 7.1 AST types, enums (`SyntaxKind`, `ModifierFlags`, `NodeFlags`, `TokenFlags`), `typescript/ast/is` guards, `getDecorators`, `getJSDocReturnType`, `getOriginalNode`, `isRemoteNode`.
- **`module/transformer/src/manager.ts`**:
  - Replace `ts.CustomTransformers` with `init(checker: Checker, program: Program)` and `transform(sourceFile: SourceFile): SourceFile`.
  - Share a single `SimpleResolver` instance per snapshot across all files so decorator/JSDoc caches persist across the build.
- **`module/transformer/src/visitor.ts`**:
  - Remove `ts.TransformationContext`.
  - Use `visitEachChild(node, child => this.visit(state, child))` from `typescript/ast/visitor`.
  - Update `nodeToType` to use `isParameterDeclaration`, `isGetAccessorDeclaration`, `isSetAccessorDeclaration`, `getCombinedModifierFlags`.
- **`module/transformer/src/state.ts`**:
  - Use `AstFactory`, shared `SimpleResolver`, per-state `WeakMap<Node, DecoratorMeta[]>`, `getOriginalNode`, `Identifier.text`, `DecoratorUtil.getDecorators`, `getJSDocTags` return-type lookup, `sourceFile.getLineAndCharacterOfPosition`, `property.declarations[0]?.resolve()`, and per-file `Δm_1` unique name generation.
- **`module/transformer/src/importer.ts`**:
  - Batched `checker.getSymbolAtLocation` + type-only binding stripping on both `ImportDeclaration` and `ExportDeclaration`.
- **`module/transformer/src/resolver/cache.ts`**:
  - Key `VisitCache` by `tsType.id` (`Map<number, AnyType>`).
- **`module/transformer/src/resolver/service.ts`**:
  - Unwrap `getOriginalNode` in `getType()`.
  - Hold `Program` for `program.isSourceFileDefaultLibrary(source)`.
  - Add snapshot-scoped `JSDocTagInfo` and `DecoratorMeta` caches keyed by `symbol.id`.
  - Replace `'resolvedTypeArguments' in resType` with `resType.isTypeReference() ? checker.getTypeArguments(resType) : []`.
  - Resolve `NodeHandle` declarations via `.resolve()`.
- **`module/transformer/src/resolver/builder.ts`**:
  - Port all `Type`/`Symbol`/`Signature` property→method changes.
  - Replace `type.isClass()` with `DeclarationUtil.isClassType(type)` (`type.isObjectType() && !!(type.objectFlags & ObjectFlags.Class)`).
  - Replace `sourceFile?.includes('typescript/lib')` with `resolver.isDefaultLibrary(source)`.
  - Replace `declaration.questionToken` with `declaration.postfixToken?.kind === SyntaxKind.QuestionToken`.
  - Replace `Object.defineProperty(memberType, UNDEFINED, { value: true })` with `optional: boolean` in `ResolverContext`.
- **`module/transformer/src/util/*.ts`**:
  - `core.ts`: `getOriginalNode`, `isTypeReference()`, `setSyntheticText`/`getNodeText` `WeakMap`, `getSymbol` via `getAliasSymbol() ?? getSymbol()`, 3-arg `updateSourceFile`, `createStaticField`.
  - `declaration.ts`: `getCombinedNodeFlags & NodeFlags.Const`, `NodeHandle.resolve()`, `type.objectFlags`, `isClassType`, `isOptionalDeclaration`, `isGetAccessorDeclaration`/`isSetAccessorDeclaration`, `AstFactory` `ensureConstructor`.
  - `decorator.ts`: `getDecorators(node)` (`canHaveDecorators(node) ? node.modifiers?.filter(isDecorator) : []`), `canHaveDecorators` from `typescript/ast/is`.
  - `doc.ts`: `getOriginalNode`, `getJSDocTags`, `isJSDoc`, `isJSDocReturnTag`, `isJSDocParameterTag`, `getTextOfJSDocComment`, `symbol.getJsDocTags(checker)` with `tag.text` as `string`.
  - `import.ts` & `literal.ts`: `typescript/ast` + `typescript/ast/is` + `TypeFlags` + `AstFactory`.

### 5.2 `@travetto/compiler`

- **`module/compiler/src/ts-proxy.ts`**:
  - Lazily import `'typescript/sync'`, `'typescript/ast'`, `'typescript/ast/is'` (TS 7.1's root `'typescript'` export only exposes `{ version }`).
- **`module/compiler/src/state.ts`**:
  - Drop `implements CompilerHost`. Manage `#api`, `#snapshot`, `#program`, `#project`, `#rawCompilerOptions`, and pending file change sets (`changed`/`created`/`deleted`).
  - Add `dispose(): void` to close `#snapshot` and `#api`.
  - In `compileSourceFile` (`case 'ts'`):
    1. Fetch `tsSourceFile = program.getSourceFile(sourceFile)`.
    2. Run `transformed = this.#transformerManager.transform(tsSourceFile)`.
    3. Batch `[getDeclarationEmit.gen([sourceFile]), getSemanticDiagnostics.gen(sourceFile), getSyntacticDiagnostics.gen(sourceFile), getDeclarationDiagnostics.gen(sourceFile)]`.
    4. Emit JS + `.js.map` via `program.getJavaScriptEmit([sourceFile])` (if unchanged) or `printer` + `api.transpileModule` (Stage 1) / `AstPatcher` + `@jridgewell/remapping` (Stage 2).
    5. Format diagnostics with `flattenDiagnosticMessage(diagnostic)` and `diagnostic.startPosition`.
  - Keep `realpath()` and `writeFile()` methods intact (directly exercised by `module/compiler/test/state.ts`).
- **`module/compiler/src/compiler.ts` & `module/compiler/test/state.ts`**:
  - Call `state.dispose()` in `Compiler.#shutdown()` and in test `finally` blocks so the Go server process always exits cleanly.

---

## 6. Per-File Deep Dive: All 8 Transformers (+ Helpers & Doc Example)

| # | File | Phases / Targets | Checker Intensity | Effort |
|---|---|---|---|---|
| 1 | `module/runtime/support/transformer.rewrite-path-import.ts` | `before: file` | None | Trivial |
| 2 | `module/runtime/support/transformer.dynamic-import.ts` | `before: call` | None | Trivial |
| 3 | `module/runtime/support/transformer.debug-method.ts` | `before: method [DebugBreak]` | Decorator only | Trivial |
| 4 | `module/runtime/support/transformer.console-log.ts` | `before/after: class, method, static-method, function`; `before: call` | None | Easy |
| 5 | `module/runtime/support/transformer.function-metadata.ts` + `module/runtime/support/transformer/metadata.ts` | `before/after: class`; `before: method, function` | None | Easy |
| 6 | `module/runtime/support/transformer.concrete-type.ts` | `before: interface, type, call` | Medium | Easy |
| 7 | `module/test/support/transformer.assert.ts` | `before/after: method [AssertCheck]`; `before: call` | Medium | Easy-Mod |
| 8 | `module/schema/support/transformer.schema.ts` + `module/schema/support/transformer/util.ts` | `before/after: class [Schema]`; `before: method, static-method, property, getter, setter` | **Heavy** | Moderate |
| 9 | `module/transformer/doc/transformer.upper.ts` | `before: class, method, property` | None | Trivial |

### 6.1 `module/runtime/support/transformer.rewrite-path-import.ts`
- Replace `import ts from 'typescript'` with `@travetto/transformer` / `typescript/ast/is` guards (`isImportDeclaration`, `isStringLiteral`).
- Use `CoreUtil.updateSource(state.factory, node, ...)` (adapting to 3-arg `updateSourceFile`).
- `createStringLiteral(PATH_IMPORT)` uses `AstFactory` (`TokenFlags.None`).

### 6.2 `module/runtime/support/transformer.dynamic-import.ts`
- Switch guards to `typescript/ast/is` (`isCallExpression`, `isLiteralExpression`, `SyntaxKind.ImportKeyword`).
- `updateCallExpression` forwards `node.questionDotToken` via `AstFactory`.

### 6.3 `module/runtime/support/transformer.debug-method.ts`
- `node.questionToken` → `node.postfixToken` on `MethodDeclaration`.
- `updateMethodDeclaration` via `AstFactory`.

### 6.4 `module/runtime/support/transformer.console-log.ts`
- `expr.escapedText` → `expr.text`; `name.escapedText` → `name.text`.
- `state.source.getLineAndCharacterOfPosition(getOriginalNode(node).getStart(state.source)).line + 1`.
- `updateCallExpression` & `createStringLiteral` via `AstFactory`. (`PrivateIdentifier.text` retains `#` in TS 7.1.)

### 6.5 `module/runtime/support/transformer.function-metadata.ts` & `module/runtime/support/transformer/metadata.ts`
- `node.name.escapedText.toString()` → `node.name.text` in both files.
- `metadata.ts`: Replace `node.getText()` in `tag()` with `CoreUtil.getNodeText(node, state.source)` (checks synthetic text `WeakMap` before `getOriginalNode(node).getText(source)`).
- `metadata.ts`: `createClassStaticBlockDeclaration` takes `(undefined, body)` in TS 7.1 (wrapped by `AstFactory`).
- Child `MethodDeclaration` nodes remain `RemoteNode`s with original `parent` even if a `before: class` transformer updated the enclosing `ClassDeclaration`, so `isClassDeclaration(node.parent)` continues to hold.

### 6.6 `module/runtime/support/transformer.concrete-type.ts`
- `getOriginalNode(node).getFullText(state.source)` in `#isConcreteSimple`.
- Replace `state.factory.createModifiersFromModifierFlags(ts.ModifierFlags.Export | ts.ModifierFlags.Const)` with `[state.factory.createToken(SyntaxKind.ExportKeyword)]` (`Const` was invalid on `FunctionDeclaration` and ignored in TS 6.x).
- Pass `state.factory.createIdentifier(`${final}$Concrete`)` instead of a bare string to `createFunctionDeclaration`.
- `createCallExpression` / `updateCallExpression` via `AstFactory`.
- Newly added `FunctionDeclaration` has `parent === undefined`, so `RegisterTransformer.registerFunctionMetadata` (`isSourceFile(node.parent)`) still cleanly skips double-registering it.

### 6.7 `module/test/support/transformer.assert.ts`
- Replace `Object.keys(ts.SyntaxKind)` reverse-enum scan in `lookupOpToken` with a static `Map<SyntaxKind, string>`.
- Replace `ts.getLineAndCharacterOfPosition(state.source, node.getStart())` with `state.source.getLineAndCharacterOfPosition(getOriginalNode(node).getStart(state.source))`.
- Replace `exp.getSourceFile() && exp.getText() === ASSERT_CMD` with `isRemoteNode(exp) && exp.text === ASSERT_CMD` (**critical:** `NodeObject.getSourceFile()` never returns `undefined`).
- Replace `.escapedText` → `.text`.
- Use `CoreUtil.getNodeText(first, state.source)` defensively.
- `DeclarationUtil.isConstantDeclaration` uses `Boolean(getCombinedNodeFlags(declaration) & NodeFlags.Const)`.

### 6.8 `module/schema/support/transformer.schema.ts` & `module/schema/support/transformer/util.ts`
- In `transformer.schema.ts`:
  - Fix `ts.factory.createNodeArray([...])` leak → `state.factory.createNodeArray([...])`.
  - `updateConstructorDeclaration` via `AstFactory` (preserves `typeParameters` & `type`).
  - `node.questionToken` → `node.postfixToken` on `MethodDeclaration`.
- In `transformer/util.ts`:
  - Replace `cls.getText = () => ...` with `CoreUtil.setSyntheticText(cls, ...)`.
  - Wrap `key` string in `state.factory.createIdentifier(key)` in `createPropertyDeclaration`.
  - **CRITICAL:** Replace `node.questionToken` with `DeclarationUtil.isOptionalDeclaration(node)` (`isParameterDeclaration(node) ? !!node.questionToken : node.postfixToken?.kind === SyntaxKind.QuestionToken`) so definite-assignment `prop!: string` is NOT treated as optional.
  - Replace `node.getSourceFile()?.text ? node.name.getText() : undefined` with `isRemoteNode(node) ? node.name.getText(state.source) : undefined`.
  - Port `isSetAccessorDeclaration`, `isParameterDeclaration`, `updatePropertyDeclaration` (`node.postfixToken`), `updateGetAccessorDeclaration` & `updateSetAccessorDeclaration` (preserving `typeParameters`), and `state.factory.createThis()`.
  - Ensure `DocUtil.describeDocs` and `DocUtil.readNodeDocTags` short-circuit cleanly on synthetic `PropertyDeclaration` nodes (`isRemoteNode(node) === false`).

### 6.9 `module/transformer/doc/transformer.upper.ts`
- Wrap `node.name.getText().toUpperCase()` in `state.createIdentifier(...)` and use `AstFactory` `update*` wrappers (`node.postfixToken`).
- Regenerate docs (`npx trv repo:exec -cf DOC.tsx trv doc`).

---

## 7. Phased Execution Roadmap & Verification Plan

### Ordered Phases (Dependency-First)
1. **Phase 1 — `@travetto/transformer` AST & Utils:** Bump `typescript` to `7.1.0-beta`, add `src/ast/factory.ts` + `src/ast/index.ts`, port `src/util/*.ts`.
2. **Phase 2 — `@travetto/transformer` Resolver, Importer, Visitor, State, Manager:** Port `resolver/*` (with snapshot caches, `isSourceFileDefaultLibrary`, `getOriginalNode`, no `TypeObject` mutation), `importer.ts` (including type-only `ExportDeclaration` stripping), `state.ts`, `visitor.ts`, `manager.ts`.
3. **Phase 3 — `@travetto/compiler` Core:** Port `ts-proxy.ts`, `state.ts` (`API` + `Snapshot` + `api.batch()` + Stage 1 `printFile` → `transpileModule`), `compiler.ts` (`dispose()`), and `test/state.ts`.
4. **Phase 4 — Port All 8 Transformers + Doc Example:** Port in order `rewrite-path-import` → `dynamic-import` → `debug-method` → `console-log` → `function-metadata` → `concrete-type` → `assert` → `schema` → `upper`.
5. **Phase 5 — Stage 1 Gate (Full Monorepo Build & Test):** Run `npx trvc clean` and full test suites; benchmark cold & watch timings vs TS 6.0.3 baseline.
6. **Phase 6 — Stage 2 Exact Source Maps:** Implement `AstPatcher` (`magic-string` + batched `printNode.gen` + `@jridgewell/remapping`) and verify `--enable-source-maps` stack traces and Rollup source maps map to exact original `.ts` lines.
7. **Phase 7 — Finalization:** Run `npx trv lint --fix` and `npx trv repo:exec -cf DOC.tsx trv doc`.

### Automated Verification Commands

```bash
# 1. Clean & rebuild entire monorepo with TS 7.1 compiler daemon
npx trvc clean
npx trvc info   # Must show state: "watch-start" or "compile-end", zero errors

# 2. Core compiler & transformer-heavy module test suites
npx trv test module/compiler/test/
npx trv test module/runtime/test/
npx trv test module/schema/test/
npx trv test module/test/test/
npx trv test module/di/test/
npx trv test module/email-inky/test/   # Validates TSX (react-jsx) emit
npx trv test module/pack/test/         # Validates Rollup source-map loading

# 3. Full monorepo test suite
npm test

# 4. Linter & docs
npx trv lint --fix
npx trv repo:exec -cf DOC.tsx trv doc
```

### Targeted Edge-Case Verification Checklist
- **Zero orphaned Go `tsc` processes** after `npx trvc stop` and after `module/compiler/test/`.
- **Type-only re-exports elided:** `.trv/output/node_modules/@travetto/test/__index__.js` does not emit `export { TestWatchEvent }`.
- **Definite assignment (`prop!: string`) vs optional (`prop?: string`):** `@Schema` marks `prop!: string` as `required: { active: true }`.
- **Default libs:** `Date`, `RegExp`, `Array<T>`, `Map`, `Set` classify as `'literal'`, not `'foreign'`.
- **JSX & `tslib`:** `module/email-inky/test/*.tsx` emits valid `react-jsx` + `support/jsx-runtime.js` rewrite, and decorated classes emit `import { __decorate } from "tslib"`.
- **Watch mode propagation:** `verifyWorkspaceScopedLazyDependencyTracking` passes via `Snapshot.update({ fileNotifications })`.

### Re-Plan Triggers (For Execution Agent)
Stop and re-plan if any of these occur:
1. `api.transpileModule` diverges on `experimentalDecorators` + `importHelpers` + `noEmitHelpers` or `jsx: react-jsx`.
2. Any synthesized `AstFactory` node fails binary encoding in `api.printer.printFile` / `printNode`.
3. Cold build latency regresses vs TS 6.0.3 (diagnose immediately using `new API({ collectTiming: true })` → `api.getTimingInfo()`).
4. A newer 7.1 RC/GA build alters `typescript/sync` or `typescript/ast/factory` signatures.
