# TypeScript 7.1 Migration vs. Go-in-`tsgo` Architectural Comparison

> **Companion to:** [`ts71-migration.md`](./ts71-migration.md)
> **Scope:** Static architectural, code-volume, performance, and safety comparison of `feat/ts71-migration` (at commit `f9503234fb`, `typescript@7.1.1-rc`) against two hypothetical Go-inside-`tsgo` designs, grounded in direct inspection of both Travetto and the TypeScript 7.1 Go compiler source (`gitHead: 75280642094620aaa7fa01077be1f456d0178655`).

---

## 1. Executive Summary & Verdict Matrix

TypeScript 7.1 (`tsgo`) runs parsing, binding, type checking, declaration emit, and JS emit in a native Go binary communicating with Node.js over Msgpack/JSON-RPC (`typescript/sync`), while omitting `customTransformers` from `program.emit()` (tracked upstream at [`microsoft/TypeScript#64861`](https://github.com/microsoft/TypeScript/issues/64861)).

This document evaluates three architectures:

- **Architecture A — Current `feat/ts71-migration` (Stock `tsgo` + TS Transformers + `AstPatcher`):** Unmodified `typescript@7.1.1-rc`, TypeScript AST transformers over `typescript/sync`, `AstPatcher` (`magic-string` + `@jridgewell/{trace,gen}-mapping`), `api.transpileModule`, and `ImportManager` type-only stripping.
- **Architecture B — Thin Go Emit Bridge in `tsgo` (TS Transformers + Native Go Emit):** Minimal Go addition in `tsc/internal/api` + `tsc/internal/compiler` adding a single RPC endpoint (e.g., `emitTransformedFile`) that reuses `tsgo`'s existing binary AST decoder (`printNode` wire format) to feed a client-transformed `*ast.SourceFile` directly into Go's native JS emit pipeline, keeping `@travetto/transformer` and all built-in/consumer transformers in TypeScript.
- **Architecture C — Full Go Port inside `tsgo` (Native Go Transformers + Native Go Emit):** Porting `@travetto/transformer` and all built-in Travetto transformers into Go inside a custom `tsgo` fork and running them in-process during `(*Program).Emit`.

### Summary Verdict

| Dimension | A: Current `feat/ts71-migration` | B: Thin Go Emit Bridge (`tsgo` patch) | C: Full Go Port (`tsgo` fork) |
|---|---|---|---|
| **Code Volume vs. A** | Baseline (~5,813 LOC compiler bridge + transformers; ~700 LOC pure emit workaround) | **Less code (-~700 TS LOC, -3 npm deps; +~180–300 Go LOC)** | **More code (~4,800 TS LOC replaced by ~6,500–9,000+ Go LOC + plugin/manifest plumbing)** |
| **Build Speed vs. A** | Baseline (1.6x–2.1x faster cold / 2.83x faster incremental vs. TS 6.0.3) | **Moderately faster** (removes `AstPatcher`, `printNode`, `transpileModule` re-parse, 2-stage map compose, and import-elision RPC) | **Much faster** (eliminates all per-node IPC + unlocks Go goroutine parallelism across files) |
| **Emit & Map Safety** | Medium-high (700 LOC of workaround invariants + `printFile` fallback + isolated `transpileModule`) | **Highest emit fidelity** (native Go `EmitResolver` + `EmitContext.SetOriginal` source maps), *with one subtle `MarkLinkedReferences` caveat* | **High emit fidelity**, but higher Go-port divergence risk across 8 complex transformers |
| **Operational & Upgrade Safety** | **Safest** (stock npm `typescript`, zero Go fork, zero native binary distribution) | **Riskier operationally** (custom `tsgo` fork + 21 platform binaries unless upstreamed in `#64861`) | **Riskiest** (heavy fork lock-in on unstable `tsc/internal/*` APIs + breaks user TS `$transformer` plugins) |
| **Plugin Extensibility** | Full (dynamic ESM `$transformer` plugins via `ManifestIndex`) | Full (dynamic ESM `$transformer` plugins unchanged) | Broken or split (native Go only, or requires re-introducing JS IPC/Wasm bridge) |

**Direct answers:**
- **Is Go-in-`tsgo` less or more code?**
  - **Architecture B is less code overall** (~700 TS LOC and 3 npm dependencies deleted in exchange for ~180–300 Go LOC), because `tsgo` *already* has the binary AST decoder and `Original`-node mapping machinery built for `printNode`.
  - **Architecture C is substantially more code** (~6,500–9,000+ Go LOC to replace ~4,800 TS LOC), due to Go's AST factory verbosity, explicit nil/interface checks, re-implementing `ManifestIndex` resolution in Go, and losing dynamic JS plugin loading.
- **Is Go-in-`tsgo` faster or safer?**
  - **Speed:** Both B and C are faster than A—B moderately (eliminates post-transform re-printing/re-parsing/map-composition), C dramatically (eliminates all `SimpleResolver` sync IPC round-trips and unlocks Go's `core.WorkGroup` parallelism).
  - **Safety:** **Emit semantics** are safer in B (and C) than A's `AstPatcher` + isolated `transpileModule`, **but operational safety is inverted**: A runs on stock `typescript@7.1.1-rc`, whereas B and C require maintaining and distributing cross-platform native `tsgo` binaries across every OS/architecture—unless B is accepted upstream in `microsoft/TypeScript#64861`.

---

## 2. Architecture & Data-Flow Comparison

Inspecting `tsc/internal/api/session.go` and `tsc/internal/compiler/emitter.go` reveals two critical facts about `typescript@7.1.1-rc`:
1. `tsgo` **already serializes client-transformed ASTs back to Go** for `api.printer.printNode`: `encodePrintNode` (`node_modules/typescript/dist/api/printer.js`) encodes the AST into a flat binary buffer (`encoder.js`) plus `originalFiles`, `originalNodes`, and `emitNodes`. On the Go side, `resolvePrintOriginals` and `decodePrintNode` (`tsc/internal/api/session.go`) reconstruct real `*ast.Node` trees and re-link unchanged/updated subtrees to the snapshot's parsed AST via `emitContext.SetOriginal(node, original)`.
2. `tsgo`'s `(*Program).Emit` (`tsc/internal/compiler/program.go`) has **no** `Before`/`After` custom transformer slice on `compiler.EmitOptions` (`TargetSourceFiles`, `EmitOnly`, `ForceEmit`, `WriteFile`); `getScriptTransformers` (`tsc/internal/compiler/emitter.go`) constructs a hardcoded pipeline of Go transformers (`MetadataTransformer`, `TypeEraserTransformer`, `ImportElisionTransformer`, `RuntimeSyntaxTransformer`, `LegacyDecoratorsTransformer`, `JSXTransformer`, `ESTransformer`, `UseStrictTransformer`, `ModuleTransformer`, `ConstEnumInliningTransformer`).

```mermaid
flowchart LR
    subgraph A["Architecture A: Current feat/ts71-migration (Stock tsgo)"]
        direction TB
        A1["TS: VisitorFactory + SimpleResolver"] <-->|"Sync IPC: checker.* + getSymbolAtLocation"| A2["Go tsgo: Program + Checker"]
        A1 -->|"Unchanged AST"| A3["Go: program.getJavaScriptEmit"]
        A1 -->|"Modified AST"| A4["TS: AstPatcher + batch printNode"]
        A4 -->|"patched.ts + M1"| A5["Go: api.transpileModule (IsolatedModules, NoCheck, NoResolve)"]
        A5 -->|"output.js + M2"| A6["TS: trace-mapping + gen-mapping compose"]
    end

    subgraph B["Architecture B: Thin Go Emit Bridge (TS Transformers + Go Emit)"]
        direction TB
        B1["TS: VisitorFactory + SimpleResolver"] <-->|"Sync IPC: checker.* (no import symbol batch)"| B2["Go tsgo: Program + Checker"]
        B1 -->|"Unchanged AST"| B3["Go: program.getJavaScriptEmit"]
        B1 -->|"Modified AST: binary AST + originalNodes"| B4["Go: decodeAST + SetOriginal + runScriptTransformers (without JS re-parse)"]
        B4 -->|"Native Emitter + SourceMapGenerator"| B5["output.js + exact output.js.map"]
    end

    subgraph C["Architecture C: Full Go Port (Native Go Transformers + Go Emit)"]
        direction TB
        C1["Go: (*Program).Emit with WorkGroup"] --> C2["Go: Travetto Before Transformers (in-process Checker)"]
        C2 --> C3["Go: getScriptTransformers + Printer + SourceMapGenerator"]
        C3 --> C4["output.js + .js.map + .d.ts + .d.ts.map"]
    end
```

---

## 3. Code Volume & Complexity Analysis (Less vs. More Code)

### 3.1 Measured Footprint in `feat/ts71-migration`

Exact line counts measured on branch `feat/ts71-migration` (`f9503234fb`):

| Layer | Files | Measured LOC | Purpose / Notes |
|---|---|---|---|
| **TS 7.1 Emit & Lifecycle Bridge (`@travetto/compiler`)** | `patcher.ts` (575), `program.ts` (271), `emit.ts` (167) | **1,013** | `AstPatcher` (575) is pure workaround; `program.ts` & `emit.ts` replace TS 6 `CompilerHost`/`ts-proxy.ts` |
| **Compiler Orchestration & Server (`@travetto/compiler`)** | `state.ts` (598), `server/*` (829), `compiler.ts` (358), `watch.ts` (318), `util.ts` (185), others (453) | **2,741** | Build queue, watch, dependency graph, IPC server/client |
| **Transformer Core Engine (`@travetto/transformer`)** | `state.ts` (473), `importer.ts` (345), `visitor.ts` (192), `manager.ts` (74), `register.ts` (39) | **1,123** | Includes ~105 LOC in `importer.ts` for isolated-emit type-only stripping |
| **Type Resolver (`@travetto/transformer/src/resolver`)** | `builder.ts` (518), `types.ts` (278), `service.ts` (242), `coerce.ts` (102), `cache.ts` (35) | **1,175** | TS type-graph -> Travetto `AnyType` schema/reflection metadata |
| **Transformer Utilities & Types (`@travetto/transformer`)** | `literal.ts` (209), `declaration.ts` (196), `core.ts` (136), `doc.ts` (131), `decorator.ts` (75), `log.ts` (73), `import.ts` (61), `system.ts` (18), `types/*` (96) | **995** | AST synthesis, JSDoc, decorator, literal helpers |
| **Built-in Concrete Transformers** | `runtime` ×7 files (490), `schema` ×2 files (683), `test/transformer.assert.ts` (334) | **1,507** | Core framework transformations (`global-test` upper-case adds 27 LOC) |
| **Total Compiler + Transformer Surface** | **46 files** | **8,581** | **5,813 LOC** across transformer engine + built-in transformers + TS 7.1 bridge |

### 3.2 Architecture B Delta: Net Less Code (~700 TS LOC Removed vs. ~180–300 Go LOC Added)

Because `tsc/internal/api/session.go` already implements `resolvePrintOriginals`, `decodePrintNode`, and `emitToOutput`, Architecture B deletes almost all TS 7.1 emit workaround code while adding a compact Go bridge:

**Deleted / Simplified in TypeScript (`-@travetto/compiler` & `-@travetto/transformer`):**
- Delete [`module/compiler/src/patcher.ts`](../../module/compiler/src/patcher.ts) (**-575 LOC**).
- Simplify [`module/compiler/src/emit.ts`](../../module/compiler/src/emit.ts): remove `TRAILING_SOURCE_MAP_PATTERN`, `attachSourceMappingUrl`, and the `AstPatcher.patchAndTranspile` branch; call the new RPC emit method (**-25 to -35 net LOC**).
- Simplify [`module/compiler/src/util.ts`](../../module/compiler/src/util.ts): keep `CompilerUtil.formatSourceMap` only if needed for path normalization, or delegate `SourceRoot` directly to Go's `emitter.getSourceRoot` (**-0 to -20 LOC**).
- Simplify [`module/transformer/src/importer.ts`](../../module/transformer/src/importer.ts): delete `#isValueSymbol`, `#isFilterableModule`, `#getFilterableSpecifiers`, `#filterSpecifiers`, `#collectSpecifierSymbols`, `#filterImports`, and `#filterExports` (**-105 LOC**), retaining only `normalizeModuleSpecifier` for `.ts` -> `.js` and module path rewriting (or delegating `.ts` -> `.js` rewriting to `tsgo`'s `ContentMapperExtensionRewrites`).
- Remove 3 npm dependencies from [`module/compiler/package.json`](../../module/compiler/package.json): `magic-string`, `@jridgewell/gen-mapping`, `@jridgewell/trace-mapping`.
- **Total TS deletion:** **~705–730 LOC** + 3 runtime packages.

**Added in Go (`tsc/internal/api` + `tsc/internal/compiler`) + TS client:**
- `tsc/internal/api/proto.go` + regenerated `proto.generated.d.ts`: `EmitTransformedFileParams` embedding/mirroring `PrintNodeParams` plus `Snapshot`, `Project`, and `File` (**~25 Go LOC**).
- `tsc/internal/api/session.go`: `handleEmitTransformedFile` reusing `resolvePrintOriginals` + `decodePrintNode` (linking `SourceFile` original as well) and invoking `emitToOutput` with an `AstOverride` map (**~80–120 Go LOC**).
- `tsc/internal/compiler/program.go` & `tsc/internal/compiler/emitter.go`: `EmitOptions.TransformedFiles map[*ast.SourceFile]*ast.SourceFile` (or `BeforeTransform` hook) + passing the external `*printer.EmitContext` into `emitter.transform()` so `SetOriginal` and `EmitFlags` survive through `getScriptTransformers` and `printer.Write` (**~70–140 Go LOC**).
- TS `typescript/sync` wrapper method on `Program` (**~25 TS LOC**).
- **Net result:** **~400–520 fewer total lines of code** than Architecture A, at the cost of crossing the JS/Go repository boundary.

### 3.3 Architecture C Delta: Substantially More Code (~6,500–9,000+ Go LOC)

Inspecting Go transformers in `tsc/internal/transformers/` (for example, `tstransforms/legacydecorators.go` at 1,038 lines and `tstransforms/metadata.go` at 400 lines) shows why porting TypeScript AST transformers to Go expands code size by roughly **1.3x–1.8x**:

1. **AST Factory & Visitor Verbosity:** In Go (`tsc/internal/ast/ast_generated.go`, `tsc/internal/printer/factory.go`), every node construction or update requires explicit `As...()` union downcasts, explicit nil checks on `*ast.NodeList`/`*ast.ModifierList`, explicit `tx.Factory().Update...(node, ...)` signatures with every child field enumerated, and explicit `.AsNode()` upcasts.
2. **Literal & Dynamic Object Synthesis:** Travetto's [`LiteralUtil`](../../module/transformer/src/util/literal.ts) (209 LOC) and [`TypeBuilder`](../../module/transformer/src/resolver/builder.ts) (518 LOC) dynamically reflect JS constructor functions (`GLOBAL_SIMPLE`, `GLOBAL_COMPLEX`, `RegExp`, `Date`, `Array`, `Map`, `Set`), recursively serialize arbitrary JS object graphs into AST literals (`fromLiteral` / `extendObjectLiteral`), and construct `AnyType` trees with JS union discrimination. In Go, this requires typed structs, `reflect`/JSON-like `any` type switches, and explicit AST builder helpers (~2,000–2,600 Go LOC for `@travetto/transformer`'s resolver + utilities alone).
3. **Hidden New Infrastructure Required in Go:**
   - **Manifest & Module Mapping:** `SimpleResolver` and `ImportManager` depend heavily on `@travetto/manifest` (`ManifestIndex`, `ManifestModuleUtil`, `PackageUtil.resolveImport`, workspace/module file classification). A Go port must either parse `manifest.json` in Go and re-implement module/import path normalization (~400–700 Go LOC) or receive a precomputed manifest table over RPC.
   - **Concrete Transformers:** Porting `SchemaTransformer` + `SchemaTransformUtil` (683 TS LOC), `AssertTransformer` (334 TS LOC), and the 6 `@travetto/runtime` transformers (490 TS LOC) adds ~2,300–3,200 Go LOC.
   - **User-Defined `$transformer` Plugins:** Travetto discovers third-party/workspace `$transformer` plugins dynamically (`TransformerManager.create` in [`manager.ts`](../../module/transformer/src/manager.ts)). A pure Go port **cannot execute user TypeScript transformers** without either dropping extensibility or keeping a JS callback/Wasm bridge (which re-introduces the IPC boundary Architecture C was meant to remove).

---

## 4. Performance Analysis (Faster vs. Slower)

### 4.1 Per-File Cost Breakdown Across A, B, and C

Static audit of the hot paths in [`CompilerState.compileSourceFile`](../../module/compiler/src/state.ts), [`CompilerEmitUtil.emitSourceFile`](../../module/compiler/src/emit.ts), and `tsc/internal/`:

| Pipeline Stage (per `.ts` file) | A: Current `feat/ts71-migration` | B: Thin Go Emit Bridge | C: Full Go Port |
|---|---|---|---|
| **1. Parse + Bind + Check + `.d.ts` + Diagnostics** | 1 batched RPC (`api.batch`: `getDeclarationEmit`, 3 diagnostic calls) | Same (1 batched RPC) | **In-process Go**, parallelized via `core.WorkGroup` + `checkerpool` |
| **2. Travetto AST Transform + Type Resolution** | TS `VisitorFactory` + **sync IPC** per `getTypeAtLocation`, `getPropertiesOfType`, `getTypeArguments`, `getJsDocTags`, `typeToString`, `isSourceFileDefaultLibrary` | Same sync checker IPC (minus `getSymbolAtLocation` / `getAliasedSymbol` in `ImportManager`) | **Zero IPC** — direct `checker.Checker` calls in Go memory |
| **3. Import / Export Type-Only Elision** | 1 batched `getSymbolAtLocation(queryNodes)` + per-alias `getAliasedSymbol` IPC in `ImportManager` | **Zero extra IPC** — handled by Go's `ImportElisionTransformer` + `EmitResolver` | **Zero extra IPC** — handled by Go's `ImportElisionTransformer` |
| **4. Transformed JS + `.js.map` Emit** | **Expensive:** `AstPatcher` diff walk + 1 batched `printNode` RPC for changed subtrees + `MagicString` map + **`api.transpileModule` (creates fresh `Program` + `transpileFS` + re-parses, binds, transforms, prints)** + 2-stage `@jridgewell` map decode/trace/re-encode | **Fast:** 1 binary AST encode (`encodePrintNode`) + single-file Go `runScriptTransformers` + `printer.Write` on active `Program` (no text re-parse, no `MagicString`, no 2-stage map composition) | **Fastest:** Zero binary encode/decode; transforms and emits in the same `(*Program).Emit` pass |
| **5. Untransformed Files Fast Path** | Fast: `program.getJavaScriptEmit` (improved in `f9503234fb` by `ImportManager` returning `source` unchanged when no specifiers changed) | Same fast path (`program.getJavaScriptEmit`) | Same native Go emit (no JS round-trip to check whether modified) |

### 4.2 Expected Performance Impact

- **Architecture B vs. A (Moderate Win):**
  - On **untransformed files** (e.g., pure `.ts` interfaces/types or modules with unmodified imports—especially after `f9503234fb` preserved AST identity in `ImportManager.finalizeImportExportExtension`), A and B take the identical `program.getJavaScriptEmit` path: **~0% delta**.
  - On **transformed files** (classes with `@Schema`, `@Controller`, `@Injectable`, function metadata, test assertions), B eliminates `AstPatcher` diffing, the `api.batch(...printNode.gen)` round-trip, `transpile.TranspileModule`'s full re-parse/bind/program creation (`transpile.go` creates a new `transpileFS` + `compiler.NewProgram` on every call!), and `@jridgewell/trace-mapping` + `@jridgewell/gen-mapping` source-map composition. Expected speedup: **~15%–35% faster** on transformed-heavy cold builds, **smaller** on incremental single-file rebuilds (already 1.17s on `feat/ts71-migration`).
  - *Important limiter:* B does **not** eliminate `SimpleResolver`'s chatty synchronous `checker.*` IPC calls during AST transformation, so JS-to-Go IPC remains the primary bottleneck on schema-heavy files.
- **Architecture C vs. A (Large Win):**
  - Eliminates **100%** of `RemoteSourceFile` decoding, `SimpleResolver` sync IPC, and binary AST re-encoding, and unlocks `(*Program).Emit`'s parallel `checkerpool` + `core.WorkGroup` (`tsc/internal/compiler/program.go`).
  - Expected cold-build speedup on Travetto's ~1,130 workspace files: **~2x–5x faster** than A (approaching raw `tsgo` speed, ~1.5s–3.5s cold instead of ~7.1s–9.5s), though no-op and 1-file incremental builds are already sub-second/1.17s in A.

---

## 5. Safety, Correctness & Operational Risk Analysis (Safer vs. Riskier)

### 5.1 Correctness & Edge-Case Analysis

Grounded in the exact issues encountered during the TS 7.1 migration (`ts71-migration.md`) and real `tsgo` internals:

1. **Type-Only Import & Re-Export Elision (`ImportManager` vs. `EmitResolver`):**
   - **A (Fragile by construction):** `transpile.TranspileModule` (`tsc/internal/transpile/transpile.go`) unconditionally sets `IsolatedModules = true`, `NoCheck = true`, `NoResolve = true`, `NoLib = true`, and `SkipModuleResolution = true`. Without `ImportManager`'s manual `checker.getSymbolAtLocation` + `getAliasedSymbol` stripping, re-exports such as `export { TestWatchEvent } from './src/worker/types.ts'` emit invalid runtime ESM exports. Even with `ImportManager`, module-namespace / re-export edge cases must be maintained by hand in TS.
   - **B & C (Safer, with a subtle B caveat):** Go's `ImportElisionTransformer` (`tsc/internal/transformers/tstransforms/importelision.go`) queries `EmitResolver.IsReferencedAliasDeclaration` / `IsValueAliasDeclaration` against the real cross-file `Program`. Crucially, `ImportElisionTransformer` calls `EmitContext().ParseNode(node)` (`node == nil || ...`), which **automatically preserves newly synthesized imports** (`import * as Δ...`) while eliding type-only original imports/exports!
   - *Subtle Architecture B caveat:* `ImportElisionTransformer` calls `emitResolver.MarkLinkedReferencesRecursively(tx.EmitContext().MostOriginal(node).AsSourceFile())` (`importelision.go:29`), and `EmitResolver.IsReferencedAliasDeclaration` checks `aliasLinks.referenced` computed on the **pre-transform** parsed AST. If a TS `Before` transformer removes the sole value usage of an import—or turns a type-only import into a value usage—without synthesizing a new import node, Go's `ImportElisionTransformer` would still rely on pre-transform reference marks unless `EmitResolver` re-marks or the transformer marks it. (Architecture A's `ImportManager` also checks original specifier symbols, whereas Architecture C can query/synthesize within the same `EmitContext`.)
2. **Binder / Lowering Interactions (`static {}`, `#private`, Decorators):**
   - In `feat/ts71-migration`, `MetadataRegistrationUtil.registerClass` had to switch from `registerFunction(ClassName, ...)` to `registerFunction(this, ...)` inside `static {}` because `ESTransformer` (`tsc/internal/transformers/estransforms/classfields.go:1957`) creates a hoisted `var _a;` (`classAliases[MostOriginal(node)]`) assigned *after* the class body when `#private` fields or decorators are present—causing `_a` to be `undefined` inside `static {}`.
   - Note that **this is a Go `classfields.go` lowering behavior**, not merely a `transpileModule` quirk! So B and C would **still** require `this` inside `static {}` (as already fixed in `metadata.ts`).
   - By contrast, **leading `/** @jsx ... */` pragmas** and comment preservation (handled via regex in `AstPatcher` fallback) are handled natively in Go when AST nodes remain linked via `SetOriginal`.
3. **Source Map Fidelity & Silent Fallback Risk:**
   - **A:** Relies on a 575-line AST-diff splicer (`AstPatcher`) plus 2-stage composition (`MagicString` `M1` + `transpileModule` `M2`). If an AST shape hits `AstPatcher`'s `catch`, `usedFallback` silently degrades to `api.printer.printFile` (source maps point to synthetic printed lines instead of original `.ts` lines).
   - **B & C:** `Printer.Write` (`tsc/internal/printer/printer.go:5942`) reads `emitContext.SourceMapRange(node)` and `MostOriginal(node)` directly in a single pass with `sourcemap.Generator` (`tsc/internal/compiler/emitter.go:342`). Zero diff-walker bugs, zero 2-stage composition drift, zero `printFile` fallback.
4. **Process & Crash Resilience:**
   - **A:** `CompilerProgram` (`module/compiler/src/program.ts`, hardened in `f9503234fb`) isolates `tsgo` behind an RPC child process with automatic `isTransportError` detection and single-retry session recreation (`#recoverIfDisconnected`).
   - **B & C:** Same RPC boundary for B (though passing large AST buffers on every transformed file); in C, a Go panic in any ported transformer crashes the compiler server directly (albeit recoverable by `CompilerProgram` if run in the child process, or fatal if embedded).

### 5.2 Operational, Maintenance & Ecosystem Safety

This is where the safety balance flips sharply against maintaining a Go fork:

- **Cross-Platform Binary Distribution:** `typescript@7.1.1-rc` ships **21 optional platform-specific native binary packages** (`@typescript/typescript-darwin-arm64`, `@typescript/typescript-linux-x64`, `@typescript/typescript-win32-x64`, etc.). Any Travetto-maintained `tsgo` fork (B or C) would force Travetto to compile, code-sign/notarize, version, and publish custom Go binaries for every developer and CI OS/architecture, **and** block seamless `npm install typescript` upgrades.
- **Internal API Churn in `tsgo`:** `tsc/internal/*` is Go-`internal` (explicitly non-public) and actively evolving across TypeScript 7.x RCs. Maintaining Architecture C (~6,500–9,000 Go LOC coupled to `ast`, `checker`, `binder`, `printer`) across TS 7.1 -> 7.2 -> 7.3 upgrades carries an order-of-magnitude higher rebase burden than updating TS public/semi-public `typescript/ast` + `typescript/sync` calls in Architecture A.
- **User Extensibility & Debuggability:** Travetto exposes `@travetto/transformer` to consumers and discovers `$transformer` files dynamically at runtime (`TransformerManager.create`). Architecture A and B preserve full TypeScript authoring, stack traces, and Node inspector debugging for all transformers. Architecture C breaks user-authored TS transformers.

---

## 6. Concrete Blueprint for Architecture B (`microsoft/TypeScript#64861` Reference)

Even though maintaining a custom `tsgo` fork for B is unattractive operationally, static inspection of `tsgo` shows how clean Architecture B would be as an **upstream TypeScript 7.x feature** (addressing `microsoft/TypeScript#64861`).

### 6.1 Hypothetical Go RPC Contract (`tsc/internal/api/proto.go`)

Reusing the exact wire format already defined by `PrintNodeParams`:

```go
type EmitTransformedFileParams struct {
	Snapshot SnapshotID     `json:"snapshot"`
	Project  project.Handle `json:"project"`
	File     DocumentIdentifier `json:"file"`
	EmitOnly *uint32        `json:"emitOnly,omitempty"`

	// Binary-encoded transformed *ast.SourceFile (same wire format as PrintNodeParams)
	Data          string                   `json:"data"`
	EmitNodes     map[int]*PrintEmitNode   `json:"emitNodes,omitempty"`
	OriginalFiles []SourceFileDescriptor   `json:"originalFiles,omitempty"`
	OriginalNodes map[int]*PrintOriginalNode `json:"originalNodes,omitempty"`
}
```

### 6.2 Go Execution Pipeline (`tsc/internal/api/session.go` + `tsc/internal/compiler/`)

1. **Resolve program & original `*ast.SourceFile`:** `program, err := s.getEmitProgram(params.Snapshot, params.Project)` and `origFile, err := s.resolveSourceFile(program, &params.File)`.
2. **Decode binary AST & attach originals/emitNodes:** Call `resolvePrintOriginals(params.OriginalFiles, params.OriginalNodes)` and `decodePrintNode(params.Data, params.EmitNodes, originals)` (`tsc/internal/api/session.go:4448-4570`), **with two additions** required for full `Emit` (unlike `printNode`):
   - **Link the root `SourceFile`:** Call `emitContext.SetOriginal(decodedFile.AsNode(), origFile.AsNode())` (so `ImportElisionTransformer`'s `MostOriginal(node)` reaches the bound parse-tree `SourceFile` for `MarkLinkedReferencesRecursively`), while ensuring `decodedFile` retains any client `EmitFlags` and preserving `origFile.Text()`/`FileName()`/`PathKey()`.
   - **Share `EmitContext` across decode and emit:** Pass the populated `*printer.EmitContext` into `compiler.EmitOptions` instead of `emitter.transform()` creating a blank `printer.NewEmitContext()` (`emitter.go:53`).
3. **Run `emitter.emitJSFile` directly on `decodedFile`:**
   - `e.host.NewEmitResolver(emitContext)` binds the existing `Snapshot` `Checker` to `emitContext`.
   - `e.runScriptTransformers(emitResolver, decodedFile)` runs `TypeEraserTransformer`, `ImportElisionTransformer` (using live cross-file `EmitResolver`), `RuntimeSyntaxTransformer`, `LegacyDecoratorsTransformer`, `JSXTransformer`, `ESTransformer`, `ModuleTransformer`, and `ConstEnumInliningTransformer`.
   - `e.printSourceFile(...)` writes `.js` + `.js.map` directly via `sourcemap.Generator` using `SetOriginal` ranges—zero `transpileModule` re-parse, zero `MagicString`, zero 2-stage map composition.
4. **Unlocks in Travetto:** Deletes `AstPatcher` (-575 LOC), `ImportManager` type-only symbol stripping (-105 LOC), `CompilerEmitUtil` patched fallback (-~30 LOC), and 3 npm dependencies.

> **Important Go constraint observed in `tsc/internal/compiler/emitter.go`:** `decodedFile` nodes created on the TS client lack Go `Node.Parent` pointers unless reconstructed during `decoder.go` or a lightweight parent-assign pass, and `emitTransformedFile` should run `emitOnly = EmitOnlyJs` (keeping `.d.ts` on the unmodified `origFile`, just as `feat/ts71-migration` already does).

---

## 7. Strategic Recommendation

1. **Ship and maintain Architecture A (`feat/ts71-migration`) now:**
   - It achieves **1.6x–2.1x faster cold builds** and **2.83x faster incremental builds** vs. TS 6.0.3 while staying 100% on stock `typescript@7.1.1-rc`.
   - With commit `f9503234fb` (`CompilerProgram` transport crash recovery + `ImportManager` unchanged-AST identity preservation), the two biggest stability and fast-path gaps are already closed.
   - Keep `AstPatcher` + `ImportManager` type-only stripping well-tested as isolated internal modules behind `CompilerEmitUtil` so they remain easy to delete later.
2. **Use Architecture B as the exact design pitch for [`microsoft/TypeScript#64861`](https://github.com/microsoft/TypeScript/issues/64861) — do NOT fork `tsgo` for it:**
   - B's ~700-LOC cleanup and ~15%–35% transformed-file speedup do not justify owning a custom 21-platform `tsgo` binary distribution pipeline.
   - However, because `tsgo` *already* has `decodePrintNode`, `resolvePrintOriginals`, and `EmitContext.SetOriginal`, upstreaming a `getJavaScriptEmit` / `emitTransformedFile` overload in TypeScript 7.x is remarkably small (~180–300 Go LOC) and immediately eliminates `AstPatcher` and `ImportManager` type-only stripping for the entire TypeScript ecosystem.
3. **Avoid Architecture C (`tsgo` fork for Travetto transformers):**
   - Unless `tsgo` introduces an official in-process plugin/Wasm ABI *and* Travetto decides to drop TypeScript-authored `$transformer` plugins, porting ~4,800 TS LOC into ~6,500–9,000+ Go LOC inside `tsc/internal/*` produces worse code-volume economics and unacceptable upgrade/distribution risk.
