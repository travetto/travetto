# Travetto 9.0 Build Architecture: `tsc` Build Contract, Pre-Compiled Publishing & Decoupled Watch

> **Context:** Targets **Travetto 9.0 (major semver)** aligned with **TypeScript 7.1 (`tsgo`)**. Supersedes PR #597 (`feat/output-layout-symlink-hybrid` — `.trv/tsc-workspace` symlinks) and PR #599 Part 1.1 (`docs/no-hoisting-proposal` — per-module `node_modules` dependency symlinks), and builds directly on the TypeScript 7.1 compiler migration findings (`feat/ts71-migration`, [`microsoft/TypeScript#64861`](https://github.com/microsoft/TypeScript/issues/64861)).

---

## 1. North Star & Root Cause

Today, published `@travetto/*` packages ship raw TypeScript (`"main": "__index__.ts"`), and Travetto compiles **every** package—both workspace modules and installed `node_modules/@travetto/*` dependencies—into a detached shadow tree at `.trv/output/node_modules/<package-name>` (with external declarations mirrored into `.trv/types/node_modules/<package-name>`).

That detached shadow tree causes cascading friction across modern Node.js tooling and package managers:

1. **Immutable `node_modules` under pnpm and Bun:** Store-based package managers hardlink `node_modules/@travetto/*` from a global store. Compiling those packages in-place is unsafe, forcing a detached `.trv/output/node_modules/` tree.
2. **Broken upward `node_modules` resolution:** When compiled `.js` lives in `.trv/output/node_modules/<pkg>/`, Node.js ESM/CJS resolution and Rollup (`@rollup/plugin-node-resolve`) walk up straight to `<workspace>/node_modules`, missing `<pkg>/node_modules` and pnpm's `.pnpm/<pkg>@<ver>/node_modules/`.
3. **Divergence from `tsc`:** Output keyed by package name (`node_modules/<pkg>`) rather than workspace path (`module/<pkg>`) forces custom emit remapping, `package.json` rewriting, and separate `.trv/types/` emission.
4. **Over-coupling to the compiler daemon:** Because `trvc` owns compilation, manifest maintenance, file watching, and change events together, non-`.ts` asset changes (resources, fixtures, email templates, docs) and test/app watch loops are coupled to a running compiler IPC server.

**Amended 9.0 North Star:**

1. Make standard **`tsconfig.json` + `package.json` `exports` + `tsc` (`tsgo`)** the canonical build contract for Travetto 9.0—emitting `.js`, `.js.map`, `.d.ts`, and `.d.ts.map` in-place per package (`<pkg>/dist/`) and publishing pre-compiled `@travetto/*` packages.
2. Keep AST transformers as a **core pillar of the framework** while progressively **decoupling** import management, manifest maintenance, test execution, and file watching from compilation—so that invoking **`tsc` (`tsc -b` / `tsgo`) directly** via `ts-patch`-style / native `tsc` custom transformer plugin support ([`microsoft/TypeScript#64861`](https://github.com/microsoft/TypeScript/issues/64861)) becomes achievable long-term without tying runtime tooling to a bespoke compiler daemon.

---

## 2. Aligning with `tsc` as the Build Contract (TS 7.1 & Path to Direct `tsc`)

### 2.1 The Travetto 9.0 `tsc` Build Contract

In 9.0, `tsconfig.trv.json` (moved from [`module/compiler/tsconfig.trv.json`](../../../module/compiler/tsconfig.trv.json) into `@travetto/transformer` so consumer `"extends"` stays stable even after `@travetto/compiler` is retired post-9.0) and per-package `tsconfig.json` files define a standard TypeScript build layout rather than relying on `noEmit: true` overrides inside `CompilerState`:

- **`rootDir: "."`, `outDir: "./dist"`, `sourceMap: true`, `inlineSources: true`:** Each module compiles into its own `<pkg>/dist/` directory alongside `package.json`, with `.d.ts` and `.js.map` (embedding original `.ts` `sourcesContent` via `inlineSources: true` so published tarballs don't need to ship raw `.ts` files).
- **`rewriteRelativeImportExtensions: true`:** Delegates relative `.ts` -> `.js` import/export rewriting natively to `tsc` instead of transformer AST rewriting.
- **`isolatedModules: true`:** Pairs with existing `erasableSyntaxOnly: true` to guard ambiguous unmarked type-only re-exports inside transformed files, without forcing `verbatimModuleSyntax: true` (preserving TypeScript's normal type-directed import elision).
- **Project References (`composite: true`) readiness:** Monorepo modules already form a DAG in `PackageModuleVisitor` ([`dependencies.ts`](../../../module/manifest/src/dependencies.ts)); splitting each module into a publishable `tsconfig.json` (`composite: true`) and a leaf `tsconfig.test.json` makes `tsc -b` project references directly usable (see Section 2.4).

### 2.2 Why `trvc` Still Wraps TS 7.1 in 9.0

TypeScript 7.1 (`tsgo`) restores programmatic IPC APIs (`API`, `Snapshot`, `Program`, `Checker`, `typescript/ast/*`) but intentionally omits `customTransformers` from `program.emit()` ([`microsoft/TypeScript#64861`](https://github.com/microsoft/TypeScript/issues/64861)). As validated on `feat/ts71-migration`:

- `.d.ts` and `.d.ts.map` emit already run 100% natively in Go (`program.getDeclarationEmit()`), because Travetto never uses `afterDeclarations` transformers.
- Untransformed `.js` files also emit natively in Go (`program.getJavaScriptEmit()`).
- Transformed `.js` files run client-side TS transformers over `typescript/sync` and splice modified subtrees via `AstPatcher` (`magic-string` + `@jridgewell/{trace,gen}-mapping`) + `api.transpileModule()`.

In 9.0, `trvc` aligns its **inputs, outputs, and `exports` contract** completely with `tsc` while retaining the TS 7.1 `AstPatcher` emit bridge only for files that require AST metadata synthesis.

### 2.3 Classifying Transformers on the Path to Direct `tsc`

AST transformers are an intentional core pillar of Travetto. Auditing all eight transformers in `module/*/support/transformer.*.ts` yields a clean three-tier breakdown:

1. **Eliminated natively by `tsc` in 9.0 (1):**
   - [`transformer.dynamic-import.ts`](../../../module/runtime/support/transformer.dynamic-import.ts) — Replaced natively by `tsc`'s `rewriteRelativeImportExtensions: true` (for relative paths) and `package.json` `exports` (for package subpaths).
2. **Retained — Pure Syntax-Only Transforms (3):**
   - [`transformer.rewrite-path-import.ts`](../../../module/runtime/support/transformer.rewrite-path-import.ts) (`PathImportTransformer`), [`transformer.console-log.ts`](../../../module/runtime/support/transformer.console-log.ts) (`ConsoleLogTransformer`), and [`transformer.assert.ts`](../../../module/test/support/transformer.assert.ts) (`AssertTransformer`).
   - Zero `Checker` / type-graph dependency; `PathImportTransformer` and `ConsoleLogTransformer` simply update their emitted specifiers (`PATH_IMPORT` and `CONSOLE_IMPORT`) from `.ts` to `.js` to match `exports` directly.
3. **Retained — Type & Decorator-Graph Transforms (4):**
   - [`transformer.schema.ts`](../../../module/schema/support/transformer.schema.ts), [`transformer.function-metadata.ts`](../../../module/runtime/support/transformer.function-metadata.ts), [`transformer.concrete-type.ts`](../../../module/runtime/support/transformer.concrete-type.ts), and [`transformer.debug-method.ts`](../../../module/runtime/support/transformer.debug-method.ts) (`DebugEntryTransformer` injects `if (tryDebugger()) debugger;` directly on line 1 of `@DebugBreak` methods—including `@Test()` via `@augments @travetto/runtime:DebugBreak`—so the debugger stops at the target call site rather than inside a decorator wrapper; updates `@travetto/runtime/src/debug.ts` -> `.js`).

#### Long-Term Direct `tsc -b` Goal (`ts-patch` / Native `tsgo` Plugins)

Because AST transformers remain central to Travetto, the long-term path to invoking `tsc -b` directly is **standard transformer plugin integration**—either upstream `tsgo` plugin support ([`microsoft/TypeScript#64861`](https://github.com/microsoft/TypeScript/issues/64861)) or a community `ts-patch`-style plugin hook—without Travetto building or maintaining a custom `tsgo` patch:

- In **Travetto 9.0**, we deliberately **minimize compiler scope** strictly to prepare for that transition: `trvc` wraps TS 7.1 (`typescript/sync` + `@travetto/transformer`'s `AstPatcher`) only for transformed JS emit while aligning inputs, outputs, `exports`, `manifest.json`, and watch flows 100% with standard `tsc`.
- **Post-9.0**, once an official (`#64861`) or community (`ts-patch`-style) solution arrives, `AstPatcher` and the slim `@travetto/compiler` driver disappear and `tsc -b` runs Travetto's transformer plugins directly in-line.

### 2.4 Per-Module `tsc` Project References (Monorepo Build Graph)

Treating each workspace module as its own TypeScript project (`composite: true` + `references` + `tsc -b` / `tsgo -b`) aligns Travetto's modular package graph directly with TypeScript's native incremental build engine.

#### Repo Dependency Graph Audit

Inspecting all **67 workspace packages** on `main` establishes two structural constraints:

1. **Zero cycles in declared `package.json` graphs:** Across `dependencies`, `devDependencies`, and `peerDependencies`, the declared workspace graph has **0 circular dependencies**—Travetto's runtime module architecture is already a strict DAG.
2. **Undeclared `src/`/`support/` edges vs. `test/`/`doc/` cycles:**
   - **`src/` (93 edges) and `support/` (53 edges)** currently contain 146 undeclared `@travetto/*` imports (for example, `@travetto/auth` importing `@travetto/di`, `@travetto/runtime`, `@travetto/schema`, and `@travetto/config` transitively). Under non-hoisted pnpm/npm these must be declared regardless, and `composite: true` Project References enforces those package boundaries automatically at compile time.
   - **`test/` (74 edges), `doc/` (37 edges), and `DOC.tsx` (82 edges)** create **real circularity** if compiled in the same `composite` project as library code (for example, `module/test/src/` imports `@travetto/runtime` and `@travetto/di`, while `module/runtime/test/` and `module/di/test/` import `@travetto/test`; similarly `module/doc/src/` imports `@travetto/runtime`, while `module/runtime/DOC.tsx` and `module/manifest/DOC.tsx` import `@travetto/doc`).

#### Two-Project Per-Module Split

Because Travetto already separates publishable folders (`index.ts`, `src/`, `bin/`, `support/`) from dev/doc folders (`test/`, `doc/`, `DOC.tsx`), each monorepo module maps cleanly onto two `tsconfig` files:

1. **Publishable Library Project (`<module>/tsconfig.json` — `composite: true`):**
   - **Includes:** `index.ts`, `src/**`, `bin/**`, `support/**`
   - **Emits to:** `./dist/` (`.js`, `.js.map`, `.d.ts`, `.d.ts.map`, `.tsbuildinfo`) — strictly publishable artifacts, keeping `test/` and `DOC.tsx` out of `dist/` so `npm pack` needs no fragile file exclusions.
   - **`references`:** Only acyclic workspace packages declared in `dependencies` and `peerDependencies`.
2. **Test & Doc Leaf Project (`<module>/tsconfig.test.json` — non-referenced leaf):**
   - **Includes:** `test/**`, `doc/**`, `DOC.tsx`
   - **Emits to:** `./.trv/test/` (completely isolated from publishable `dist/` and already covered by `.trv/` in `.gitignore`)
   - **`references`:** `[{ "path": "." }, ...workspaceDevDependencies, { "path": "../test" }, { "path": "../doc" }]`
   - Because no package ever references another module's `tsconfig.test.json`, every test/doc project is a **DAG leaf**, completely eliminating `@travetto/test` and `@travetto/doc` cycles while giving tests and docs full type-checked incremental builds.

#### Maintenance & Consumer Scope

- **Auto-synced `references`:** A workspace sync command (for example, `trv repo:sync-tsconfig`, or integrated into `trv repo:version-sync`) derives `references` deterministically from each module's `package.json` and root `tsconfig.json` solution file so 67 packages never need manual maintenance.
- **Native TS 7.1 (`tsgo -b`) benefits:** Parallelizes independent DAG layers, stops downstream rebuilds when a module's `.d.ts` signature is unchanged, and feeds `composite` incremental builds natively.
- **Zero overhead for single-package consumer apps:** Single-package consumer applications still use a single plain `tsconfig.json` (`extends: "@travetto/transformer/tsconfig.trv.json"`, `outDir: "./dist"`) with no `composite` or `references`. Project References apply only to multi-package monorepos.

---

## 3. Target Layout, Package Contract (`exports`) & What Simplifies

### 3.1 Before vs. After

- **Before (8.x on `main`):** Published `@travetto/*` ships raw `.ts` (`"main": "__index__.ts"`). Consumers re-compile all `@travetto/*` + workspace modules into `.trv/output/node_modules/<pkg>` and `.trv/types/node_modules/<pkg>`, rewrite `package.json` for every package via [`CompilerUtil.rewritePackageJSON`](../../../module/compiler/src/util.ts#L84-L112), and require [`hook.js`](../../../module/compiler/bin/hook.js) TS stripping in CLI entry points.
- **After (9.0 Proposed):**
  1. Published `@travetto/*` packages ship pre-compiled `dist/` (`.js`, `.js.map` with `inlineSources: true`, `.d.ts`) and standard `package.json` `exports`—without shipping raw `src/` `.ts` files (except explicit raw templates such as `@travetto/web-rpc`'s `support/client/rpc*.ts`)—with `.trv/manifest.json` generated on demand in the consumer workspace just like 8.x.
  2. Workspace modules compile in-place into `<pkg>/dist/` (already in monorepo [`.gitignore`](../../../.gitignore#L24-L25)), and project creation (`project-bootstrap` in [`execute.ts`](../../../module/llm-support/src/execute.ts#L240-L303), which currently does not generate a `.gitignore`) will emit a `.gitignore` containing `dist/` and `.trv/`.
  3. Root `.trv/` stores only workspace-level metadata: `.trv/manifest.json`, `.trv/build-status.json`, incremental `.tsbuildinfo`, and `.trv/tool/` (with no background compiler HTTP server or IPC socket files).

### 3.2 Disk Layout Comparison

#### Monorepo (`@travetto/mono-repo`)

```text
<workspace>/
├── .trv/
│   ├── manifest.json                 # Structural workspace manifest (no per-file mtime)
│   ├── manifests/<pkg>.json          # Per-package workspace manifests (when needed)
│   ├── build-status.json             # Compiler-agnostic build readiness state
│   ├── tsconfig.tsbuildinfo          # Standard TS 7.1 incremental cache
│   └── tool/                         # Tooling artifacts (test durations, logs, etc.)
└── module/
    ├── manifest/
    │   ├── index.ts
    │   ├── package.json              # exports: "." -> ./dist/index.js, "./*.js" -> ./dist/*.js
    │   ├── tsconfig.json             # composite: true, outDir: ./dist (src, bin, support, index.ts)
    │   ├── tsconfig.test.json        # leaf project, outDir: ./.trv/test (test, doc, DOC.tsx)
    │   ├── src/
    │   ├── test/
    │   └── dist/                     # Compiled publishable output in-place (gitignored)
    │       ├── index.js (+ .js.map, .d.ts, .d.ts.map, tsconfig.tsbuildinfo)
    │       └── src/
    └── web/
        ├── package.json
        ├── tsconfig.json
        ├── tsconfig.test.json
        ├── src/
        └── dist/                     # Node resolves module/web/node_modules/* natively
```

#### Consumer Application (`my-app`)

```text
my-app/
├── .trv/
│   ├── manifest.json                 # App structural scan + cached on-demand dep scan
│   ├── build-status.json
│   ├── tsconfig.tsbuildinfo
│   └── tool/
├── node_modules/
│   └── @travetto/
│       └── web/                      # Immutable store/hardlink under pnpm or nested under npm
│           ├── package.json          # Already points to ./dist/*.js & ./dist/*.d.ts
│           └── dist/                 # Pre-compiled .js + .js.map (inlineSources) + .d.ts (scanned for manifest)
├── src/
└── dist/                             # Compiled output of my-app (only my-app is compiled)
```

### 3.3 End-to-End Decoupled Flow

```mermaid
flowchart LR
    subgraph Watch["1. Workspace Watcher (@travetto/watch, dev-only)"]
        FS["src, test, resources, fixtures, package.json"] -->|"Create / Delete / Config"| MAN[".trv/manifest.json (structural)"]
        FS -->|"Asset & manifest events"| EVT["Workspace Event Stream"]
    end

    subgraph Build["2. Compiler (TS 7.1 trvc -> long-term tsc -b)"]
        WS["Workspace .ts + External @travetto/* .d.ts"] -->|"rewriteRelativeImportExtensions + isolatedModules"| DIST["<workspace-module>/dist/ (.js + .d.ts + maps)"]
        WS -->|"building / ready / failed"| STAT[".trv/build-status.json"]
    end

    subgraph Runtime["3. Runtime, Tests & Tooling (Zero Hooks)"]
        NODE["node dist/support/entry.trv.js (or fork / Rollup)"] -->|"Native package.json exports"| DIST
        NODE -->|"Native node_modules walk"| DEPDIST["node_modules/@travetto/*/dist/*.js"]
        DIST -->|"Native upward walk"| THIRDPARTY["<pkg>/node_modules or .pnpm/ store"]
        DIST -->|"Settled .js changes"| TEST["TestWatcher / CliUtil restart"]
        EVT -->|"Resource / fixture / doc / email changes"| TEST
        STAT -->|"pauseUntilWatchReady"| TEST
    end
```

### 3.4 Unified Package Contract (`package.json` `exports` & `files`)

Travetto emits and consumes deep subpath imports across modules—for example `@travetto/manifest/src/path.js`, `@travetto/runtime/src/console.js`, `@travetto/cli/support/entry.trv.js`, and `@travetto/doc/support/jsx-runtime`. A single `exports` map supports both live monorepo development and published consumption:

```json
{
  "name": "@travetto/web",
  "type": "module",
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": {
    ".": "./dist/index.js",
    "./package.json": "./package.json",
    "./*.js": "./dist/*.js"
  },
  "files": ["dist", "bin", "resources", "!dist/**/*.d.ts.map"]
}
```

- **Plain `node` / Rollup / TypeScript consumers:** Plain string targets (`"./dist/index.js"`, `"./dist/*.js"`) resolve runtime `.js` directly, and TypeScript automatically resolves sibling `./dist/index.d.ts` and `./dist/*.d.ts` without nested `{ "types", "default" }` objects. Because raw `.ts` files are not shipped in published tarballs, omitting `dist/**/*.d.ts.map` keeps external Go-to-Definition landing cleanly on `dist/*.d.ts` (with preserved JSDoc) while `.js.map` (`inlineSources: true`) powers stack traces and step-through debugging.
- **Monorepo TypeScript (`tsconfig.json`):** With per-module `composite: true` Project References + `declarationMap: true`, TypeScript natively resolves workspace imports and Go-to-Definition directly to live `.ts` files across module boundaries—eliminating any need for a custom `"travetto-source"` condition.
- **Explicit raw source templates:** Packages that read raw `.ts` templates at runtime (specifically `@travetto/web-rpc`'s `support/client/rpc*.ts`) explicitly include those template paths in their own `"files"` array.
- **Relative `.ts` vs. bare `.js` subpath imports (with lint enforcement):** Relative imports keep `.ts` (rewritten automatically by `rewriteRelativeImportExtensions: true`). The ~40 bare deep `@travetto/*/...` imports across the repo (primarily `@travetto/*/support/test/*.ts`) migrate to `.js`, enforced by an `oxlint` `no-restricted-imports` rule in [`oxlint.ts`](../../../module/lint/support/oxlint.ts) forbidding `.ts` extensions on bare package imports.
- **Package-specific overrides:** Explicit non-`.js` subpaths like `@travetto/doc/support/jsx-runtime` or `@travetto/transformer/tsconfig.trv.json` appear above `"./*.js"`, and `bin` entries (`trv`, `trvc`) point to plain `.js` entry points importing compiled `dist/`.
- **Standardizing on `index.ts` over `__index__.ts`:** `__index__.ts` originally discouraged accidental CJS/extensionless directory imports across module boundaries. Under native ESM (`"type": "module"`), extensionless directory imports are already illegal (`ERR_UNSUPPORTED_DIR_IMPORT`), and an `oxlint` `no-restricted-imports` rule mechanically prevents internal relative `**/index.ts` barrel imports—allowing 9.0 to adopt standard `index.ts` entrypoints during the `package.json` `exports` sweep.

### 3.5 What This Simplifies & Eliminates

| Current Complexity / Risk                                             | Source on `main` / Open PRs                                                                                                                              | 9.0 Impact (`tsc` Contract + `dist/` + Decoupled Watch)                                                                                       |
| :-------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------- |
| **`.trv/tsc-workspace` symlink tree & Windows junctions**             | PR #597 (`WorkspaceLinkUtil`)                                                                                                                            | **Eliminated.** `outDir: ./dist` matches standard `tsc` natively.                                                                             |
| **Non-Travetto dependency symlink mirroring**                         | PR #599 Part 1.1 (`no-hoisting-proposal.md`)                                                                                                             | **Eliminated.** Compiled `.js` lives inside each package, so Node and Rollup walk `<pkg>/node_modules` and `.pnpm/` natively.                 |
| **Detached `.trv/output/node_modules/` & `.trv/types/node_modules/`** | [`CompilerState`](../../../module/compiler/src/state.ts#L28-L100), [`CompilerUtil.resolveEmittedFilePath`](../../../module/compiler/src/util.ts#L52-L76) | **Eliminated.** `.js` and `.d.ts` emit together into `<pkg>/dist/`.                                                                           |
| **Dev-time `package.json` rewriting & dual-writing**                  | [`CompilerUtil.rewritePackageJSON`](../../../module/compiler/src/util.ts#L84-L112)                                                                       | **Eliminated.** Authoritative `package.json` `exports` serve both dev and publish.                                                            |
| **Cold-start compilation of all `@travetto/*` packages**              | [`CompilerState.init`](../../../module/compiler/src/state.ts#L112-L130)                                                                                  | **Eliminated.** Only workspace modules compile; external `@travetto/*` resolve via `.d.ts`.                                                   |
| **Type-only import/re-export elision RPC pass in TS 7.1**             | `feat/ts71-migration` (`ImportManager.#collectSpecifierSymbols`)                                                                                         | **Eliminated.** Untouched barrels use native Go `getJavaScriptEmit()`; `isolatedModules: true` + `oxlint` cover transformed files without `verbatimModuleSyntax`. |
| **Transformer relative extension rewriting**                          | [`ImportManager.finalizeImportExportExtension`](../../../module/transformer/src/importer.ts#L201-L235)                                                   | **Eliminated.** `rewriteRelativeImportExtensions: true` lets `tsc`/TS 7.1 handle `.ts` -> `.js`.                                              |
| **Consumer TS-stripping CLI hook**                                    | [`hook.js`](../../../module/compiler/bin/hook.js), [`trvc.js`](../../../module/compiler/bin/trvc.js), [`trv.js`](../../../module/cli/bin/trv.js)         | **Eliminated for consumers.** Published CLI and compiler packages run as plain `.js`.                                                         |
| **Incremental `tsc` (`BuilderProgram` / `tsc -b`)**                   | `notes/design/2026/compiler-overhaul.md`                                                                                                                 | **Aligned.** Per-module `composite: true` + `tsconfig.test.json` leaf split unlocks native `tsgo -b` DAG caching and clean `dist/` isolation. |
| **Per-file `mtime` tracking & `ManifestDeltaUtil`**                   | [`ManifestDeltaUtil`](../../../module/manifest/src/delta.ts#L39-L112), [`ManifestModuleFile`](../../../module/manifest/src/types/manifest.ts#L5-L7)      | **Eliminated.** Compile freshness moves to TS 7.1/`tsc`; `manifest.json` becomes purely structural.                                           |
| **Coupling app/test/doc/email watch to `trvc` IPC**                   | [`WatchUtil`](../../../module/runtime/src/watch.ts#L86-L160), [`CompilerWatcher`](../../../module/compiler/src/watch.ts#L91-L110)                        | **Eliminated.** Dev-only `@travetto/watch` handles asset watch, `dist/` watch, and `.trv/build-status.json` independently of `trvc`. |
| **Background compiler HTTP daemon (~840 LOC)**                        | `module/compiler/src/server/*` ([`server.ts`](../../../module/compiler/src/server/server.ts), [`client.ts`](../../../module/compiler/src/server/client.ts), [`manager.ts`](../../../module/compiler/src/server/manager.ts)), [`event.ts`](../../../module/compiler/src/event.ts), [`trvc-target.js`](../../../module/compiler/bin/trvc-target.js) | **Eliminated.** Replaced by foreground `trvc watch` (like `tsc -b --watch`) + fast incremental one-shot `trvc build`. |

---

## 4. Managing Imports in the Transformer

Today, [`ImportManager`](../../../module/transformer/src/importer.ts) and [`SimpleResolver`](../../../module/transformer/src/resolver/service.ts) juggle four distinct responsibilities inside `module/transformer/`:

### 4.1 Relative `.ts` -> `.js` Import/Export Extension Rewriting -> Delegate to `tsc`

- **Current:** `ImportManager.finalizeImportExportExtension` walks every top-level `ImportDeclaration` and `ExportDeclaration` in every file (even files with zero `@Schema` or `@concrete` usage), calling `normalizeModuleSpecifier` to rewrite `.ts` to `.js` (and [`transformer.dynamic-import.ts`](../../../module/runtime/support/transformer.dynamic-import.ts) handles string-literal `import()`).
- **9.0 Change:** Enable `"rewriteRelativeImportExtensions": true` in `tsconfig.trv.json`.
  - Relative imports (`./foo.ts`, `../bar.ts`) are rewritten natively by `tsc` / TS 7.1 `getJavaScriptEmit()` / `transpileModule()`.
  - Bare package subpath imports (the ~40 deep `@travetto/*/*.ts` imports across the repo) migrate to `.js` (or explicit `package.json` `exports` subpaths), enforced by an `oxlint` rule in [`oxlint.ts`](../../../module/lint/support/oxlint.ts) forbidding `.ts` extensions on bare package specifiers.
  - Files untouched by metadata transformers become 100% pass-throughs (`transformed === sourceFile`), maximizing TS 7.1's native Go `getJavaScriptEmit()` fast path.

### 4.2 Type-Only Import & Re-Export Elision -> Drop `ImportManager` Elision Without `verbatimModuleSyntax`

- **Why the elision pass existed:** In `feat/ts71-migration`, rewriting `.ts` -> `.js` touched every file, knocking pure barrel files (such as `module/test/index.ts` with `export { TestWatchEvent } from './src/worker/types.ts'`) out of TS 7.1's native Go `program.getJavaScriptEmit()` fast path and into isolated `api.transpileModule()`, which forced `ImportManager` to run a ~105-LOC batched `checker.getSymbolAtLocation` + `checker.getAliasedSymbol` IPC pass.
- **9.0 Change:** Neither `ImportManager`'s `Checker` elision pass nor `verbatimModuleSyntax: true` is needed:
  1. **Untouched files & barrels use native Go emit:** With `rewriteRelativeImportExtensions: true`, files without AST transforms stay `transformed === sourceFile` and go straight through TS 7.1's native Go `program.getJavaScriptEmit()`, where `tsgo`'s `EmitResolver` elides type-only imports and re-exports automatically.
  2. **Transformed files elide local imports natively:** `api.transpileModule()` already elides any `import { Foo }` with zero runtime value references after type erasure (and `@typescript-eslint/consistent-type-imports` is already enforced in [`oxlint.ts`](../../../module/lint/support/oxlint.ts#L19-L25)).
  3. **Ambiguous re-exports inside transformed files:** The sole remaining edge case (an unmarked type-only re-export inside a file that also receives an AST transform) is caught cleanly by **`isolatedModules: true`** (which preserves normal type-directed import elision, unlike `verbatimModuleSyntax`) or `@typescript-eslint/consistent-type-exports` in `oxlint`.
  4. **Result:** Deletes `#rewriteImportClause` and TS 7.1's `#collectSpecifierSymbols` IPC pass without forcing `verbatimModuleSyntax: true` onto consumers.

### 4.3 Synthesized Runtime Imports (Metadata, `@concrete`, `Schema`)

Transformers still synthesize new imports (`importFile` / `finalizeNewImports`) when referencing types resolved through `ts.TypeChecker` (e.g., `@Schema` field types, `FunctionMetadata`, `$Concrete`). Under `dist/` + pre-compiled `.d.ts`, target files fall into two clean cases:

1. **Same-package target:**
   - **Current:** `SimpleResolver.getFileImportName` converts everything to bare package imports (`@my/app/src/model.js`), relying on `.trv/output/node_modules/@my/app` to self-resolve.
   - **9.0 Change:** Emit **relative `.js` specifiers** (`path.relative(path.dirname(sourceFile), targetFile)` rewritten to `.js`) when the target belongs to the same package. Relative imports never depend on `node_modules` self-referencing or `package.json` `exports`, and match standard `tsc` output 1:1.
2. **Cross-package target (pre-compiled `.d.ts` in `dist/`):**
   - **Current:** [`SimpleResolver.getFileImport`](../../../module/transformer/src/resolver/service.ts#L39-L54) strips `/^.*node_modules\//` expecting `.ts`/`.js` paths matching `ManifestIndex`, and [`ImportManager.importFile`](../../../module/transformer/src/importer.ts#L128) skips any path matching `D_OR_D_TS_EXT_REGEX` (`/[.]d([.]ts)?$/`).
   - **9.0 Change:**
     - Teach `SimpleResolver.getFileImport` to recognize `<module.outputPath>/<rel>.d.ts` (both workspace `<pkg>/dist/...` and installed `node_modules/.../<pkg>/dist/...`) and map it back to the owning package's canonical runtime specifier (`<pkg>/<rel>.js`), or the package root `<pkg>` when the symbol is exported from its barrel (`index.ts`).
     - Pure ambient declarations (`@types/*`, `typescript/lib/*.d.ts`, or modules outside Travetto's manifest/package-export set) continue to return `undefined` / `.d.ts` and are skipped by `importFile`.
     - Verify [`TypeBuilder.concrete.build`](../../../module/transformer/src/resolver/builder.ts#L474-L510): because `tsconfig.trv.json` preserves comments (`"removeComments": false`), `/** @concrete */` JSDoc tags survive in `.d.ts`, and mapping `rawSourceFile` (`.d.ts`) via `resolver.getFileImportName` resolves directly to `<pkg>/<file>.js` exporting `<Name>$Concrete`.

### 4.4 Specifier Hygiene in Retained Built-In Transformers

- Update emitted runtime import specifiers in the retained built-in transformers from `.ts` to `.js` so they resolve directly through `package.json` `exports` without relying on secondary import-extension rewriting:
  - [`PathImportTransformer`](../../../module/runtime/support/transformer.rewrite-path-import.ts): `PATH_IMPORT` (`@travetto/manifest/src/path.ts` -> `@travetto/manifest/src/path.js`).
  - [`ConsoleLogTransformer`](../../../module/runtime/support/transformer.console-log.ts): `CONSOLE_IMPORT` (`@travetto/runtime/src/console.ts` -> `@travetto/runtime/src/console.js`).
  - [`DebugEntryTransformer`](../../../module/runtime/support/transformer.debug-method.ts): `@travetto/runtime/src/debug.ts` -> `@travetto/runtime/src/debug.js`.

---

## 5. Maintaining & Updating the Manifest (Beyond `.ts` Changes)

### 5.1 What Actually Drives `manifest.json`

A Travetto manifest is **not** just a TypeScript file list. Inspecting [`ManifestModuleUtil`](../../../module/manifest/src/module.ts#L21-L221) shows that `manifest.json` indexes:

- **Source & entry files:** `index.ts`, `src/**`, `bin/**`, `support/**`, `test/**`, `doc/**`, `DOC.tsx`, `README.md`, `LICENSE`, `DOC.html`
- **Non-TS runtime & test assets:** `resources/**` (YAML config, TLS certificates, SQL/templates), `support/fixtures/**`, `test/fixtures/**`, `support/resources/**`
- **Package topology & roles:** `package.json` (`dependencies`, `devDependencies`, `travetto.roles`, `travetto.workspaceInclude`, `private`), workspace config (`workspaces`, `pnpm-workspace.yaml`), and lockfiles (`package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`).

**Current gap on `main`:** [`CompilerWatcher.#isValidFile`](../../../module/compiler/src/watch.ts#L91-L98) filters out anything that is not `ManifestModuleUtil.isSourceType` (`ts`, `js`, `package-json`, `typings`) or `CONFIGURATION_FILE_PATTERN`. Adding or deleting a file under `resources/`, `test/fixtures/`, or `support/resources/` does **not** update `manifest.json` in watch mode until `trvc` restarts.

### 5.2 Key 9.0 Simplification: Pure Structural Manifest (Drop Per-File `mtime`)

Today, [`ManifestModuleFile`](../../../module/manifest/src/types/manifest.ts#L5-L7) encodes `[path, type, updated]` solely so [`ManifestDeltaUtil`](../../../module/manifest/src/delta.ts#L53-L68) can compare source vs. output timestamps on startup.

Once `tsc` / TS 7.1 `Snapshot` / `.tsbuildinfo` owns compile freshness:

- **Remove per-file `updated` timestamps** from `ManifestModuleFile` and `manifest.json` (or make them omitted in static manifests).
- **Result:** `manifest.json` becomes a **purely structural index** (modules, roles, parent graph, and file paths/types/roles):
  1. Editing the contents of a `.ts`, `.yml`, or `.html` file **never** dirties or rewrites `manifest.json`.
  2. `manifest.json` only changes on **structural events**: file `create` / `delete` / `rename` inside tracked module folders, or `package.json` / lockfile changes.

### 5.3 Compile-Decoupled Manifest Lifecycle (`@travetto/manifest` + Dev-Only `@travetto/watch`)

`@travetto/manifest` stays **production-safe with zero file-watching code or `@parcel/watcher` dependency**—owning only the manifest schema, `ManifestIndex`, on-demand `ManifestModuleUtil.describeModule` scanning, and atomic `ManifestUtil.writeManifest` / `updateManifest` helpers. Continuous watching lives in a dedicated **dev-only `@travetto/watch` module** (`production: false`), decoupled from TypeScript compilation:

1. **On-demand dependency scanning & caching (`!module.workspace`):**
   - Instead of packing `trv-manifest.json` into published tarballs, `@travetto/manifest` scans installed Travetto packages on demand in `<sourcePath>/dist/` (`index.js`, `src/`, `bin/`, `support/`, skipping `.map` and `.d.ts` files) plus top-level `package.json`, `bin/`, and `resources/` using `readdir({ withFileTypes: true })` (independent of whether `src/` is shipped in tarballs).
   - Update [`ManifestIndex.find`](../../../module/manifest/src/manifest-index.ts#L155-L171) so `sourceOnly` accepts `'js'` alongside `'ts'` (`file.type === 'ts' || file.type === 'js'`), allowing registry, CLI command, and transformer discovery to index pre-compiled external packages identically to workspace `.ts` modules.
   - The non-workspace portion of `.trv/manifest.json` is cached against root `package.json` + lockfile `mtime`s, so subsequent manifest refreshes only scan workspace folders.
2. **On-demand CLI / `tsc -b` sync (Daemon-less):**
   - At startup of `trv`, `trv test`, or `trv pack` (or after running plain `tsc -b`), a fast structural check in `@travetto/manifest` compares workspace module directory listings + `package.json`/lockfile `mtime`s against `.trv/manifest.json` and regenerates atomically if stale (typically a few milliseconds since `node_modules/` and `dist/` are excluded).
   - Running `DuplicatePackageError` validation (PR #599 Part 2) on dependency graph changes catches version mismatches before execution even when `trvc` isn't running.
3. **Continuous Watch Sync (Dev-Only Workspace Watcher in `@travetto/watch`):**
   - Revived as a dedicated dev-only package (`@travetto/watch`, `production: false`, owning `@parcel/watcher` and depending strictly on `@travetto/manifest` with zero `@travetto/runtime` dependency so the workspace DAG remains acyclic), the Workspace Watcher runs independently of TypeScript compilation and watches **all** valid module folders (`src`, `bin`, `support`, `test`, `doc`, `resources`, plus `package.json` and lockfiles), ignoring `dist/`, `node_modules/`, and `.trv/`.
   - On file create/delete/rename: calls `@travetto/manifest` to update `.trv/manifest.json` atomically (`ManifestFileUtil.bufferedFileWrite`) and emits typed workspace events (`manifest`, `resource`, `fixture`, `doc`, `config`), working identically alongside either `trvc watch` or direct `tsc -b --watch`.
   - On `package.json`/lockfile change: rebuilds module dependencies, re-runs `DuplicatePackageError` validation, and updates `.trv/manifest.json`.

---

## 6. Running Tests & Watching Changes Outside of Compilation

### 6.1 Current Watch Consumers on `main`

All five watch-mode workflows currently subscribe to `WatchUtil.watchCompilerEvents` ([`watch.ts`](../../../module/runtime/src/watch.ts#L97-L160)), which connects to `trvc`'s HTTP event stream:

| Consumer                                             | File                                                                                                               | Current Trigger                                     | Gap Today                                                                                                            |
| :--------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------- |
| **Test Runner (`trv test -w`)**                      | [`watcher.ts`](../../../module/test/src/watch/watcher.ts), [`impact.ts`](../../../module/test/src/watch/impact.ts) | `change` event from `trvc`                          | Only sees compiled `.ts`/`.js`; `test/fixtures/**` and `resources/**` changes do not re-trigger tests.               |
| **Restartable CLI / App (`trv run -w`)**             | [`CliUtil.runWithRestartOnChange`](../../../module/cli/src/util.ts#L24-L64)                                        | `change` event + `pauseUntilWatchReady()`           | `resources/*.yml` config edits do not restart the server; requires `trvc` HTTP server even if `tsc --watch` is used. |
| **Doc Generator (`trv doc -w`)**                     | [`DocCommand.runWatch`](../../../module/doc/support/cli.doc.ts#L44-L56)                                            | `change` event filtered to `this.input` (`DOC.tsx`) | Re-running `trv doc` on `DOC.tsx` / snippet edits goes through `trvc` change events instead of direct file watching. |
| **Email Template Compiler (`trv email:compile -w`)** | [`EmailCompileCommand`](../../../module/email-compiler/support/cli.email_compile.ts#L35-L41)                       | `change` event filtered by `isTemplateFile`         | Relies on `trvc` watching `.html` files as unknown/ignored or non-source files—currently fragile.                    |
| **Email Live Editor**                                | [`editor.ts`](../../../module/email-compiler/support/bin/editor.ts#L91-L105)                                       | `change` event filtered by `isTemplateFile`         | Same as above; template edits don't depend on TypeScript compilation at all.                                         |

Notably, [`TestImpactGraph`](../../../module/test/src/watch/impact.ts#L53-L84) already builds its same-module reverse-import graph by reading **compiled `.js` output files on disk** (`fs.readFile(outputFile, 'utf8')`) rather than querying TypeScript's in-memory `Program`. It does not depend on `trvc` internals—only on settled `.js` output and `ManifestIndex`.

### 6.2 Decoupled Two-Layer Watch & Test Architecture

In 9.0, watching moves out of `@travetto/compiler` and `@travetto/runtime` (removing [`watch.ts`](../../../module/runtime/src/watch.ts#L86-L94)'s phantom `@travetto/compiler` import completely) into dev-only **`@travetto/watch`** (`production: false`, optional peer/dev dependency of `@travetto/test`, `@travetto/cli`, `@travetto/doc`, and `@travetto/email-compiler`, and direct dependency of `@travetto/compiler`), ensuring production builds and `trv pack` never bundle `@parcel/watcher`'s native bindings. It operates across **two compile-decoupled signal layers** plus a thin **Build Status Contract**:

```text
Layer 1: Workspace Asset & Manifest Watcher (@travetto/watch, dev-only -> updates @travetto/manifest)
  ├── Watches: resources/**, **/fixtures/**, DOC.tsx, *.email.*, package.json, lockfiles
  ├── Updates: .trv/manifest.json (on create / delete / config change)
  └── Feeds:   trv doc -w, trv email:compile -w, fixture-aware test re-runs, resource-driven app restarts

Layer 2: Output Watcher + Build Status Contract (@travetto/watch, dev-only)
  ├── Watches: <workspace-module>/dist/**/*.js (settled compiled output)
  ├── Reads:   .trv/build-status.json ({ state: 'building' | 'ready' | 'failed', updatedAt, errors })
  └── Feeds:   TestWatcher + TestImpactGraph, CliUtil.runWithRestartOnChange, pauseUntilWatchReady()
```

#### How Each Mode Works Under This Design

1. **With `trvc` (TS 7.1) running:**
   - `trvc` updates `.trv/build-status.json` (and optional IPC stream) as batches start (`building`), finish cleanly (`ready`), or fail (`failed`).
   - `CliUtil.runWithRestartOnChange` and `TestWatcher` wait via `pauseUntilWatchReady()` while `state === 'building'` or `'failed'`, then react to settled `dist/**/*.js` changes (and Layer 1 resource/fixture changes).
2. **With `tsc -b --watch` directly (Long-Term Target):**
   - A minimal ~50-line `tsc --watch` stdout adapter (or `trv build -w --tsc`) watches `tsc`'s standard status lines (`"Starting compilation"`, `"Found 0 errors"`, `"Found N errors"`) and writes the exact same `.trv/build-status.json`.
   - `TestWatcher` and `CliUtil` work identically without `trvc` running.
3. **With zero build watcher (plain `tsc -b` in another terminal or CI):**
   - If `.trv/build-status.json` has no active builder PID, `WatchUtil` skips build-gate pausing and reacts directly to debounced `dist/**/*.js` writes + Layer 1 asset events.
4. **One-shot `trv test` (no daemon):**
   - `trv test` ensures `.trv/manifest.json` is structurally current, runs an incremental build (skippable via `--no-build` if `tsc -b` already ran), and forks `node <cli>/dist/support/entry.trv.js test:child` ([`standard.ts`](../../../module/test/src/worker/standard.ts#L22-L30)) directly—zero persistent compiler daemon required.
5. **Fixture & Resource Test Impact:**
   - Because Layer 1 watches `test/fixtures/**`, `support/fixtures/**`, and `resources/**` in addition to `dist/**/*.js`, editing a fixture or config file re-queues affected tests in that module (and downstream dependent modules when `resources/` changes), fixing a long-standing watch-mode blind spot.

---

## 7. Remaining Subsystem Blueprint

### 7.1 `@travetto/manifest`

- Keep PR #599 Part 1.2 + Part 2 improvements: module-relative resolution in `PackageUtil` ([`package.ts`](../../../module/manifest/src/package.ts#L21-L62)) and `PackageModuleVisitor` ([`dependencies.ts`](../../../module/manifest/src/dependencies.ts#L189-L194)), `fs.realpathSync` canonicalization, `DuplicatePackageError`, `pnpm-workspace.yaml` detection, and multi-root `resolvePackageCommand` ([`manifest-index.ts`](../../../module/manifest/src/manifest-index.ts#L352-L354)).
- Point `outputFolder` / `outputPath` in [`ManifestIndex`](../../../module/manifest/src/manifest-index.ts#L58-L134) to each module's in-place `dist/` directory (`<sourcePath>/dist`) instead of `.trv/output/node_modules/<pkg>`.
- Scan `<sourcePath>/dist/` (skipping `.map` and `.d.ts`) plus top-level `package.json`, `bin/`, and `resources/` for `!module.workspace` packages in [`ManifestModuleUtil.describeModule`](../../../module/manifest/src/module.ts#L251-L267), and update `sourceOnly` in [`ManifestIndex.find`](../../../module/manifest/src/manifest-index.ts#L155-L171) to accept `'ts'` or `'js'`.
- Exclude `dist/` and `.trv/` in [`ManifestModuleUtil.#scanFolder`](../../../module/manifest/src/module.ts#L85-L140); remove `ManifestDeltaUtil` ([`delta.ts`](../../../module/manifest/src/delta.ts)) and per-file timestamps.

### 7.2 `@travetto/compiler`, `@travetto/transformer`, `@travetto/watch` & `@travetto/cli`

- **Retire the ~840-LOC background HTTP compiler daemon:** With `vscode-plugin` removing `CompilerWatchFeature`, `WatchUtil` moving to `@travetto/watch`, and consumers compiling only workspace modules incrementally on TS 7.1 (`.tsbuildinfo`), remove `module/compiler/src/server/*` ([`server.ts`](../../../module/compiler/src/server/server.ts), [`client.ts`](../../../module/compiler/src/server/client.ts), [`manager.ts`](../../../module/compiler/src/server/manager.ts)), [`event.ts`](../../../module/compiler/src/event.ts), and [`trvc-target.js`](../../../module/compiler/bin/trvc-target.js). Replace them with a standard foreground **`trvc watch`** (matching `tsc -b --watch`) + fast incremental one-shot **`trvc build`**, shrinking [`invoke.ts`](../../../module/compiler/support/invoke.ts) to `build`, `watch`, `clean`, and `exec`.
- **Move `tsconfig.trv.json` and `AstPatcher` (`patcher.ts`) into `@travetto/transformer`:**
  - Moving `tsconfig.trv.json` from `@travetto/compiler` into `@travetto/transformer` keeps consumer `"extends": "@travetto/transformer/tsconfig.trv.json"` unchanged both in 9.0 and after `@travetto/compiler` is retired post-9.0.
  - Moving `AstPatcher` (`patcher.ts` — the TS JS-AST transformer runner / emit patcher) into `@travetto/transformer` keeps all TypeScript AST transformation mechanics in one package and enables `@travetto/transformer` tests to assert `.ts` → `.js` + `.js.map` directly without depending on `@travetto/compiler`.
- **What remains in `@travetto/compiler` in 9.0 vs. post-9.0:**
  - *In 9.0 (~350-LOC temporary `trvc` CLI driver):* Only the thin TS 7.1 build driver (`program.ts`, `emit.ts`, `compiler.ts` writing `<module.sourcePath>/dist/` and `.trv/build-status.json`), slim `util.ts` (`clean`), [`invoke.ts`](../../../module/compiler/support/invoke.ts), and `bin/trvc.js` remain (dropping `.trv/output/node_modules/`, `.trv/types/node_modules/`, `ts-proxy.ts`, and `CompilerUtil.rewritePackageJSON`).
  - *Post-9.0 (direct `tsc -b` via `ts-patch` / `#64861`):* `@travetto/compiler` is cleanly deleted with zero impact on `@travetto/transformer`, `@travetto/watch`, or consumer `tsconfig.json` files.
- **Revive dev-only `@travetto/watch` (`production: false`):** Owns `@parcel/watcher`, Workspace Asset & Manifest Watcher, `dist/**/*.js` Output Watcher, `.trv/build-status.json` / `pauseUntilWatchReady()`, and the optional `tsc -b --watch` stdout adapter. Depends strictly on `@travetto/manifest` + `@parcel/watcher` (zero `@travetto/runtime` dependency, keeping the workspace DAG acyclic). Consumed by `@travetto/compiler` (for `trvc watch`) and as an optional peer/dev dependency by `@travetto/test`, `@travetto/cli`, `@travetto/doc`, and `@travetto/email-compiler`.
- **Plain Node CLI bootstrap:** Published `bin/trvc.js` and `bin/trv.js` import compiled `../dist/...js` directly under plain `node`. Inside the Travetto monorepo itself, a minimal bootstrap fallback runs when `../dist/` does not yet exist on a fresh clone (eliminating [`hook.js`](../../../module/compiler/bin/hook.js) for consumers).

### 7.3 `@travetto/repo` (Build & Publish Pipeline)

- [`RepoPublishCommand`](../../../module/repo/support/cli.repo_publish.ts) and [`PackageManager`](../../../module/repo/support/bin/package-manager.ts) run a clean build across workspace modules, verify tarball contents via `npm pack --dry-run` (`dist/`, `bin/`, `resources/`), and publish directly from `module.sourcePath`.

### 7.4 `@travetto/pack` (Required Fixes & Standard Bundler Alignment)

1. **Required 9.0 layout fixes:**
   - **[`rollup-travetto-entry.ts`](../../../module/pack/support/rollup/rollup-travetto-entry.ts#L10-L12):** Replace `file.split('node_modules/').pop()!` and `/__index__.js` with `IndexedFile.import` (normalized to `.js`) from `ManifestIndex` and `/index.js`, since workspace modules emit to `<pkg>/dist/` rather than `.trv/output/node_modules/`.
   - **[`operation.ts`](../../../module/pack/support/bin/operation.ts#L52-L63) & [`config.ts`](../../../module/pack/support/rollup/config.ts#L11-L47):** Run bundling with `cwd = Runtime.mainSourcePath` / `Runtime.workspace.path` and resolve `entryPoint` and `files` via `IndexedFile.outputFile` instead of `.trv/output`, so module-resolution plugins traverse non-hoisted npm and pnpm `.pnpm/` dependencies natively.
   - **[`operation.ts`](../../../module/pack/support/bin/operation.ts#L226-L238) (`writeManifest`):** Generate the production manifest in-process via `ManifestUtil.createProductionManifest` instead of spawning `trvc manifest:production`.
2. **9.0 standard-alignment modernization (in initial scope):**
   - **Rollup -> Rolldown (Oxc stack alignment):** Because Travetto already standardizes on `oxlint` and `oxfmt`, adopting Rolldown (Rollup-compatible plugin API) provides built-in `node-resolve`, `commonjs`, `json`, Oxc minification, and native input sourcemap chaining—allowing `@travetto/pack` to drop `rollup`, `@rollup/plugin-node-resolve`, `@rollup/plugin-commonjs`, `@rollup/plugin-json`, `@rollup/plugin-terser`, and custom [`rollup-travetto-sourcemaps.ts`](../../../module/pack/support/rollup/rollup-travetto-sourcemaps.ts).
   - **Eliminate [`rollup-travetto-import.ts`](../../../module/pack/support/rollup/rollup-travetto-import.ts) (`estree-walker` + `magic-string`):** Route dynamic framework imports (`Runtime.importFrom`, `Registry` loading) through a single `globalThis.__trv_imp?.(id) ?? import(id)` hook so bundling no longer parses and AST-walks every module file.
   - **First-class unbundled Node/Docker deploys:** With pre-compiled `dist/` + `exports`, `pack:docker` can support an unbundled deploy mode (`pnpm deploy --prod` / plain `node dist/...`), reserving single-file bundling for Lambda, zip, and minified targets.

### 7.5 `related/vscode-plugin` (Retire Status Bar & Compiler Watch, Focus on Editor Value)

- **Remove `CompilerWatchFeature` & status bar item ([`watch/main.ts`](../../../related/vscode-plugin/src/feature/compiler/watch/main.ts)):** Delete the 290-line compiler daemon watcher, `travetto.build` status bar item, progress notifications, and `trvc` lifecycle commands (`start`/`stop`/`clean`/`restart`), along with `compilerState` / `isCompilerWatching` / `onCompilerState` plumbing in [`workspace.ts`](../../../related/vscode-plugin/src/core/workspace.ts#L30-L57) and the extension's import dependency on `@travetto/compiler/src/types.ts`. VS Code's native `tsgo` language server and standard VS Code Build Tasks (`tasks.json` or an optional `TaskProvider` running `trvc` / `tsc -b --watch`) already surface diagnostics and build-watch output in the Problems panel and terminal.
- **Un-gate `TestRunnerFeature` & `EmailEditorFeature` ([`test/main.ts`](../../../related/vscode-plugin/src/feature/test/test/main.ts#L48-L51), [`email/editor/main.ts`](../../../related/vscode-plugin/src/feature/email/editor/main.ts#L38-L41)):** Remove the `Workspace.compilerState !== 'watch-start'` and `onCompilerState` gates so tests and the email editor run regardless of how `dist/` is built (`trvc`, `tsc -b --watch`, or manual `tsc -b`).
- **Simplify manifest lookup & optional `view-output` ([`workspace.ts`](../../../related/vscode-plugin/src/core/workspace.ts#L68-L140)):** Load `.trv/manifest.json` directly instead of `.trv/output/node_modules/<pkg>/manifest.json`, and optionally keep a minimal ~10-line `view-output` command opening `entry.outputFile` (`<pkg>/dist/...js`).
- **Keep high-value editor features:** Retain `TestRunnerFeature` (CodeLens, inline diff diagnostics, gutter test runs), `CliRunFeature` (`TRV_CLI_IPC` debug attach), and `EmailEditorFeature`.

### 7.6 `@travetto/runtime`, `@travetto/web-rpc` & `@travetto/doc`

- **`@travetto/runtime`:** Update [`Runtime.importFrom`](../../../module/runtime/src/context.ts#L112-L138) to resolve via package `exports` / `IndexedFile.outputFile` (`<module.outputPath>/...js`), and include the `globalThis[Symbol.for('@travetto/runtime:instance')]` duplicate-runtime guard (PR #599 Part 2.2).
- **`@travetto/web-rpc`:** Update [`WebRpcClientGeneratorService.#getClasses`](../../../module/web-rpc/src/service.ts#L23-L38) to reference controller `dist/*.d.ts` (or package subpath exports) instead of `${typesFolder}/node_modules/...`.
- **`@travetto/doc`:** [`DocFileUtil.readSource`](../../../module/doc/src/util/file.ts#L42-L88) continues reading workspace `.ts` source files (and can read embedded `sourcesContent` from `.js.map` if documenting an external installed package).

---

## 8. Breaking Changes (Travetto 9.0 Semver), Risks & Mitigations

### 8.1 Travetto 9.0 Breaking Changes Summary

Aligning this effort with **9.0** lets us make clean, explicit breaking changes instead of carrying compatibility shims:

1. **TypeScript 7.1 (`tsgo`) & `tsc` contract baseline:** Requires `rewriteRelativeImportExtensions: true` and `isolatedModules: true` alongside `erasableSyntaxOnly: true`.
2. **Pre-compiled package contract & `index.ts` entrypoint:** `@travetto/*` and third-party `"travetto"` packages publish compiled `dist/` (`.js` + `.d.ts` + maps) and `package.json` `exports` with standard `index.ts` / `dist/index.js` entrypoints instead of raw `"main": "__index__.ts"` (with an `oxlint` rule blocking internal relative `**/index.ts` barrel imports).
3. **In-place `<pkg>/dist/` output layout:** Replaces `.trv/output/node_modules/` and `.trv/types/node_modules/`.
4. **Structural `.trv/manifest.json` schema:** Drops per-file `mtime` tuples and moves manifest location to `.trv/manifest.json`.
5. **Decoupled watch/status contract & no compiler HTTP daemon:** Retires `trvc`'s background HTTP server/IPC daemon (`src/server/*`) in favor of foreground `trvc watch` + one-shot `trvc build`, and moves workspace/output/status watching into dev-only `@travetto/watch`.

### 8.2 Risks & Mitigations

| Risk / Trade-Off                           | Detail                                                                                                                                  | Mitigation                                                                                                                                                                                                          |
| :----------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Transformer / Runtime ABI coupling**     | Pre-compiled `@travetto/schema@9.x` emitted calls must remain compatible with `@travetto/runtime@9.x` across 9.x minor/patch releases.  | Treat emitted AST metadata formats (`FunctionMetadataTag`, `$Concrete`, `@Schema` registration) as a strict semver ABI within 9.x, covered by contract tests.                                                       |
| **Consumer hackability & debugging**       | Consumers cannot edit `.ts` inside `node_modules/@travetto/*` and expect `trvc` to re-transform `@Schema` or `@concrete`.               | Emit `.js.map` with `inlineSources: true` so stack traces and debugger stepping show exact `.ts` lines without shipping raw `.ts`; quick runtime tweaks in `dist/*.js` take effect immediately with zero recompile. |
| **Tarball size**                           | Shipping `dist/` + `.js.map` (`inlineSources`) increases map size slightly compared to unmapped `.js`.                                  | Omit `src/`, `support/`, and `.d.ts.map` from published tarballs (shipping only `dist/` JS + `.js.map` + `.d.ts`, plus explicit raw templates like `module/web-rpc/support/client/rpc*.ts`).                          |
| **Monorepo self-hosting bootstrap**        | Fresh `git clone` of `travetto` has no gitignored `module/*/dist/`.                                                                     | Provide a small bootstrap fallback in `bin/trvc.js` when `../dist/` is missing, using Node's native `module.stripTypeScriptTypes` to build `dist/` on first run.                                                    |
| **Third-party Travetto packages**          | Community `"travetto"` packages must build `dist/` before publishing.                                                                 | Provide `trv build --package` / `trv repo:publish` validation and emit an actionable diagnostic at manifest build time if an external `"travetto"` package ships raw `.ts` without `dist/`. |
| **Transitioning to direct `tsc` post-9.0** | Until `tsgo` supports custom transformer plugins (`microsoft/TypeScript#64861` / `ts-patch`-style hooks), transformers still run via TS 7.1 `AstPatcher`. | Keep `AstPatcher` isolated behind `CompilerEmitUtil`, remove `DynamicImportTransformer`, and align `exports`, `tsconfig.json`, and `.trv/build-status.json` with standard `tsc -b` from day one. |

---

## 9. Phased 9.0 Implementation Roadmap

1. **Phase 0 — Prerequisite Resolution & Duplicate Hygiene (PR #599 Part 1.2 + Part 2):**
   - Module-relative `PackageUtil` / `PackageModuleVisitor`, phantom dependency fixes, multi-root `resolvePackageCommand`, `DuplicatePackageError`, and `@travetto/runtime` singleton guard.
2. **Phase 1 — `tsc` Contract & Transformer Specifier Alignment (`@travetto/transformer`, `@travetto/compiler`, `@travetto/runtime`):**
   - Move `tsconfig.trv.json` and `AstPatcher` (`patcher.ts`) into `@travetto/transformer` (so consumer `tsconfig.json` extends `@travetto/transformer/tsconfig.trv.json` and transformer tests can assert `.ts` → `.js` + `.js.map` directly).
   - Enable `rewriteRelativeImportExtensions: true` and `isolatedModules: true` across the monorepo (on TS 7.1).
   - Remove `DynamicImportTransformer`; update `PathImportTransformer`, `ConsoleLogTransformer`, and `DebugEntryTransformer` specifiers to `.js`; drop `ImportManager`'s type-only symbol-elision IPC pass (`#collectSpecifierSymbols` / `#rewriteImportClause`).
   - Migrate the ~40 bare deep `@travetto/*/*.ts` imports to `.js` and add an `oxlint` rule in [`oxlint.ts`](../../../module/lint/support/oxlint.ts) forbidding `.ts` extensions on bare package imports.
   - Update `SimpleResolver` and `ImportManager` to emit relative same-package `.js` imports and map compiled cross-package `.d.ts` symbols back to canonical package exports; verify `@concrete` across `.d.ts`.
3. **Phase 2 — In-Place `dist/` Emit, Project References, Package `exports` & Structural Manifest (`@travetto/manifest`, `@travetto/compiler`, `@travetto/pack`, `@travetto/web-rpc`, `@travetto/repo`):**
   - Declare the 146 missing `src/` (93) and `support/` (53) `@travetto/*` workspace dependencies in `module/*/package.json`.
   - Add the flat 3-line `exports` and the two-project `tsconfig.json` (`composite: true`, `outDir: ./dist`) + `tsconfig.test.json` (leaf project emitting to `<module>/.trv/test/`) setup across workspace modules, backed by `trv repo:sync-tsconfig`.
   - Update `project-bootstrap` in `@travetto/llm-support` ([`execute.ts`](../../../module/llm-support/src/execute.ts#L240-L303)) to generate a `.gitignore` including `dist/` and `.trv/`.
   - Rename module entrypoints from `__index__.ts` to `index.ts` across `module/*` and remove hardcoded `__index__` fallbacks in [`state.ts`](../../../module/compiler/src/state.ts#L209), [`impact.ts`](../../../module/test/src/watch/impact.ts#L47), and [`module.ts`](../../../module/manifest/src/module.ts#L19), paired with an `oxlint` rule banning relative `**/index.ts` barrel imports.
   - Switch `CompilerState` to workspace-only compilation emitting directly into `<pkg>/dist/` (and test/doc leaf outputs), drop `.trv/output/node_modules/` and `.trv/types/node_modules/`.
   - Remove per-file `mtime` from `manifest.json` and delete `ManifestDeltaUtil`; update `ManifestModuleUtil.describeModule` to scan `<sourcePath>/dist/` for external packages and `ManifestIndex.find` (`sourceOnly`) to accept `'js'`.
4. **Phase 3 — Revive `@travetto/watch`, Retire Compiler HTTP Daemon & Decouple Tooling/VS Code (`@travetto/watch`, `@travetto/compiler`, `@travetto/runtime`, `@travetto/test`, `@travetto/cli`, `@travetto/doc`, `@travetto/email-compiler`, `vscode-plugin`):**
   - Revive dev-only `@travetto/watch` (`production: false`, owning `@parcel/watcher` and depending strictly on `@travetto/manifest`), moving watch code out of `@travetto/compiler` and removing [`module/runtime/src/watch.ts`](../../../module/runtime/src/watch.ts)'s phantom `@travetto/compiler` dependency (keeping `@travetto/manifest` and `@travetto/runtime` watcher-free and the workspace DAG acyclic).
   - Implement the Workspace Asset & Manifest Watcher, `dist/**/*.js` Output Watcher, and `.trv/build-status.json` reader in `@travetto/watch`; update `TestWatcher`, `CliUtil.runWithRestartOnChange`, `DocCommand`, and `EmailCompileCommand` to consume `@travetto/watch` and support daemon-less `trv test`.
   - Retire `@travetto/compiler`'s background HTTP daemon (`src/server/*`, `event.ts`, `trvc-target.js`) in favor of foreground `trvc watch` + incremental one-shot `trvc build`.
   - Simplify `related/vscode-plugin` by removing `CompilerWatchFeature` / status bar item (plus `compilerState` plumbing), un-gating `TestRunnerFeature` and `EmailEditorFeature` from `trvc`, and reading `.trv/manifest.json` / `<pkg>/dist/`.
5. **Phase 4 — Publish Pipeline, `@travetto/pack` Modernization, Non-Hoisted Validation & Cleanup (`@travetto/repo`, `@travetto/pack`):**
   - Update `RepoPublishCommand` / `PackageManager` to build `dist/` and validate tarballs.
   - Update `@travetto/pack` entry/output path resolution, migrate Rollup -> Rolldown, drop `rollup-travetto-import.ts` via `globalThis.__trv_imp`, and add unbundled `pack:docker` mode as part of initial 9.0 delivery.
   - Validate consumer workflows (dev watch, `trv test`, `trv pack`, `web-rpc`) under npm (hoisted and `--install-strategy=nested`), Yarn, pnpm (`active: true`), and Bun.
   - Remove dev-time `CompilerUtil.rewritePackageJSON` and consumer `hook.js`; close/supersede PR #597 and PR #599 Part 1.1.
6. **Phase 5 (Post-9.0 North Star) — Direct `tsc -b` via Transformer Plugins (`ts-patch` / `#64861`) & Retire `@travetto/compiler`:**
   - Wait for an official (`microsoft/TypeScript#64861`) or community (`ts-patch`-style) TypeScript 7.x custom transformer plugin solution rather than maintaining a custom `tsgo` patch; once available, retire the slim `@travetto/compiler` (`trvc`) package cleanly with zero `tsconfig.json` changes (since `tsconfig.trv.json` and `AstPatcher` already live in `@travetto/transformer`), and invoke `tsc -b` directly with Travetto's transformer plugins configured in `tsconfig.json` (while `@travetto/watch` continues serving dev watch workflows unchanged).

---

## 10. Resolved & Open Design Questions

### Resolved Decisions
1. **Per-package output folder:** Standardized on `<pkg>/dist/` (already in monorepo [`.gitignore`](../../../.gitignore#L24-L25)); project creation (`project-bootstrap` in `@travetto/llm-support`) will generate a `.gitignore` including `dist/` and `.trv/`.
2. **Test/doc leaf project output (`tsconfig.test.json`):** Decided on `<module>/.trv/test/`, keeping publishable `<module>/dist/` strictly clean.
3. **Direct-`tsc` transformer plugin path:** Wait for an official (`microsoft/TypeScript#64861`) or community (`ts-patch`-style) solution rather than building a custom `tsgo` patch; minimize 9.0 compiler scope strictly to prepare for that transition.
5. **`@travetto/pack` scope in 9.0:** Include the Rollup -> Rolldown migration, removing `rollup-travetto-import.ts` via `globalThis.__trv_imp`, and unbundled `pack:docker` directly in the initial 9.0 change.

### Remaining Open Question
4. **Build Status Protocol transport:** Standardize `.trv/build-status.json` (zero-daemon, easy for a `tsc --watch` stdout adapter to write) vs. a lightweight local socket/IPC protocol?
