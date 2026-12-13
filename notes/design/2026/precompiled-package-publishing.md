# Travetto 9.0 Build Architecture: `tsc` Build Contract, Pre-Compiled Publishing & Decoupled Watch

> **Context:** Targets **Travetto 9.0 (major semver)** aligned with **TypeScript 7.1 (`tsgo`)**. Supersedes PR #597 (`feat/output-layout-symlink-hybrid` — `.trv/tsc-workspace` symlinks) and PR #599 Part 1.1 (`docs/no-hoisting-proposal` — per-module `node_modules` dependency symlinks), and builds directly on the TypeScript 7.1 compiler migration findings (`feat/ts71-migration`, [`microsoft/TypeScript#64861`](https://github.com/microsoft/TypeScript/issues/64861)).
> **Explicit Package-Manager Goal:** Unblock and ship **first-class `pnpm` support** (zero hoisting, zero `.pnpmfile.cjs` hacks, `active: true` in `@travetto/manifest`, working `repo` + `pack:docker` pnpm commands) alongside npm (hoisted & nested), Yarn, and Bun.
> **Execution Runbook:** See [Section 11](#11-execution-runbook--34-pr-linear-stack) below for the concrete, Hydrogen-ready 34-PR linear stack (contracts, templates, file lists, and per-PR verification gates).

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
3. **First-class `pnpm` support (unblocking the paused `pnpm` migration):** Eliminate all root-`node_modules` hoisting assumptions and obsolete workarounds ([`.pnpmfile.cjs`](../../../resources/pnpm/.pnpmfile.cjs)) so strict store-based `pnpm` (alongside nested npm, Yarn, and Bun) works natively across monorepo and consumer builds, tests, `pack:docker` (`pnpm deploy --prod`), and `@travetto/repo` publishing (`active: true` in `@travetto/manifest`).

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
  3. Root `.trv/` stores only workspace-level metadata: `.trv/manifest.json`, incremental `.tsbuildinfo`, and `.trv/tool/` (with no background compiler HTTP server, IPC socket files, or build-status coordination files).

### 3.2 Disk Layout Comparison

#### Monorepo (`@travetto/mono-repo`)

```text
<workspace>/
├── .trv/
│   ├── manifest.json                 # Structural workspace manifest (no per-file mtime)
│   ├── manifests/<pkg>.json          # Per-package workspace manifests (when needed)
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
    end

    subgraph Runtime["3. Runtime, Tests & Tooling (Zero Hooks)"]
        NODE["node dist/support/entry.trv.js (or fork / Rollup)"] -->|"Native package.json exports"| DIST
        NODE -->|"Native node_modules walk"| DEPDIST["node_modules/@travetto/*/dist/*.js"]
        DIST -->|"Native upward walk"| THIRDPARTY["<pkg>/node_modules or .pnpm/ store"]
        DIST -->|"Debounced .js changes"| TEST["TestWatcher / CliUtil restart"]
        EVT -->|"Resource / fixture / doc / email changes"| TEST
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
| **Coupling app/test/doc/email watch to `trvc` IPC**                   | [`WatchUtil`](../../../module/runtime/src/watch.ts#L86-L160), [`CompilerWatcher`](../../../module/compiler/src/watch.ts#L91-L110)                        | **Eliminated.** Dev-only `@travetto/watch` handles asset watch and debounced `dist/` + `.trv/test/` output watch with zero compiler coordination protocol. |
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

In 9.0, watching moves out of `@travetto/compiler` and `@travetto/runtime` (removing [`watch.ts`](../../../module/runtime/src/watch.ts#L86-L94)'s phantom `@travetto/compiler` import completely) into dev-only **`@travetto/watch`** (`production: false`, optional peer/dev dependency of `@travetto/test`, `@travetto/cli`, `@travetto/doc`, and `@travetto/email-compiler`, and direct dependency of `@travetto/compiler`), ensuring production builds and `trv pack` never bundle `@parcel/watcher`'s native bindings. It operates across **two compile-decoupled signal layers** with zero coordination protocol between the compiler and `@travetto/watch`:

```text
Layer 1: Workspace Asset & Manifest Watcher (@travetto/watch, dev-only -> updates @travetto/manifest)
  ├── Watches: resources/**, **/fixtures/**, DOC.tsx, *.email.*, package.json, lockfiles
  ├── Updates: .trv/manifest.json (on create / delete / config change)
  └── Feeds:   trv doc -w, trv email:compile -w, fixture-aware test re-runs, resource-driven app restarts

Layer 2: Output Watcher (@travetto/watch, dev-only)
  ├── Watches: <workspace-module>/dist/**/*.js and <workspace-module>/.trv/test/**/*.js (sliding debounce)
  └── Feeds:   TestWatcher + TestImpactGraph, CliUtil.runWithRestartOnChange (drops pauseUntilWatchReady())
```

#### How Each Mode Works Under This Design

1. **Watch Mode (`trvc watch`, `tsc -b --watch`, or manual `tsc -b`):**
   - There is **no coordination protocol** between the compiler and `@travetto/watch`—eliminating `pauseUntilWatchReady()` and any `tsc --watch` stdout-scraping adapter.
   - The compiler simply emits `<workspace-module>/dist/**/*.js` and `<workspace-module>/.trv/test/**/*.js` (with standard `tsconfig` `noEmitOnError: true` if restarts should pause on type errors), and `@travetto/watch` coalesces multi-file bursts via a short sliding debounce (~150–250ms) alongside Layer 1 asset events.
2. **One-shot `trv test` (no daemon):**
   - `trv test` ensures `.trv/manifest.json` is structurally current, runs an incremental build (skippable via `--no-build` if `tsc -b` already ran), and forks `node <cli>/dist/support/entry.trv.js test:child` ([`standard.ts`](../../../module/test/src/worker/standard.ts#L22-L30)) directly—zero persistent compiler daemon required.
3. **Fixture & Resource Test Impact:**
   - Because Layer 1 watches `test/fixtures/**`, `support/fixtures/**`, and `resources/**` in addition to compiled `.js`, editing a fixture or config file re-queues affected tests in that module (and downstream dependent modules when `resources/` changes), fixing a long-standing watch-mode blind spot.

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
  - *In 9.0 (~350-LOC temporary `trvc` CLI driver):* Only the thin TS 7.1 build driver (`program.ts`, `emit.ts`, `compiler.ts` writing `<module.sourcePath>/dist/` and `<module.sourcePath>/.trv/test/`), slim `util.ts` (`clean`), [`invoke.ts`](../../../module/compiler/support/invoke.ts), and `bin/trvc.js` remain (dropping `.trv/output/node_modules/`, `.trv/types/node_modules/`, `ts-proxy.ts`, and `CompilerUtil.rewritePackageJSON`).
  - *Post-9.0 (direct `tsc -b` via `ts-patch` / `#64861`):* `@travetto/compiler` is cleanly deleted with zero impact on `@travetto/transformer`, `@travetto/watch`, or consumer `tsconfig.json` files.
- **Revive dev-only `@travetto/watch` (`production: false`):** Owns `@parcel/watcher`, Workspace Asset & Manifest Watcher, and debounced `dist/**/*.js` + `.trv/test/**/*.js` Output Watcher (zero compiler coordination protocol). Depends strictly on `@travetto/manifest` + `@parcel/watcher` (zero `@travetto/runtime` dependency, keeping the workspace DAG acyclic). Consumed by `@travetto/compiler` (for `trvc watch`) and as an optional peer/dev dependency by `@travetto/test`, `@travetto/cli`, `@travetto/doc`, and `@travetto/email-compiler`.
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
5. **Decoupled watch architecture & no compiler HTTP daemon:** Retires `trvc`'s background HTTP server/IPC daemon (`src/server/*`) in favor of foreground `trvc watch` + one-shot `trvc build`, and moves workspace and debounced output watching into dev-only `@travetto/watch` (removing `pauseUntilWatchReady()`).

### 8.2 Risks & Mitigations

| Risk / Trade-Off                           | Detail                                                                                                                                  | Mitigation                                                                                                                                                                                                          |
| :----------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Transformer / Runtime ABI coupling**     | Pre-compiled `@travetto/schema@9.x` emitted calls must remain compatible with `@travetto/runtime@9.x` across 9.x minor/patch releases.  | Treat emitted AST metadata formats (`FunctionMetadataTag`, `$Concrete`, `@Schema` registration) as a strict semver ABI within 9.x, covered by contract tests.                                                       |
| **Consumer hackability & debugging**       | Consumers cannot edit `.ts` inside `node_modules/@travetto/*` and expect `trvc` to re-transform `@Schema` or `@concrete`.               | Emit `.js.map` with `inlineSources: true` so stack traces and debugger stepping show exact `.ts` lines without shipping raw `.ts`; quick runtime tweaks in `dist/*.js` take effect immediately with zero recompile. |
| **Tarball size**                           | Shipping `dist/` + `.js.map` (`inlineSources`) increases map size slightly compared to unmapped `.js`.                                  | Omit `src/`, `support/`, and `.d.ts.map` from published tarballs (shipping only `dist/` JS + `.js.map` + `.d.ts`, plus explicit raw templates like `module/web-rpc/support/client/rpc*.ts`).                          |
| **Monorepo self-hosting bootstrap**        | Fresh `git clone` of `travetto` has no gitignored `module/*/dist/`.                                                                     | Provide a small bootstrap fallback in `bin/trvc.js` when `../dist/` is missing, using Node's native `module.stripTypeScriptTypes` to build `dist/` on first run.                                                    |
| **Third-party Travetto packages**          | Community `"travetto"` packages must build `dist/` before publishing.                                                                 | Provide `trv build --package` / `trv repo:publish` validation and emit an actionable diagnostic at manifest build time if an external `"travetto"` package ships raw `.ts` without `dist/`. |
| **Transitioning to direct `tsc` post-9.0** | Until `tsgo` supports custom transformer plugins (`microsoft/TypeScript#64861` / `ts-patch`-style hooks), transformers still run via TS 7.1 `AstPatcher`. | Keep `AstPatcher` isolated behind `CompilerEmitUtil`, remove `DynamicImportTransformer`, and align `exports` and `tsconfig.json` with standard `tsc -b` from day one. |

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
   - Implement the Workspace Asset & Manifest Watcher and Output Watcher (debounced `dist/**/*.js` + `.trv/test/**/*.js`) in `@travetto/watch`, removing `pauseUntilWatchReady()`; update `TestWatcher`, `CliUtil.runWithRestartOnChange`, `DocCommand`, and `EmailCompileCommand` to consume `@travetto/watch` and support daemon-less `trv test`.
   - Retire `@travetto/compiler`'s background HTTP daemon (`src/server/*`, `event.ts`, `trvc-target.js`) in favor of foreground `trvc watch` + incremental one-shot `trvc build`.
   - Simplify `related/vscode-plugin` by removing `CompilerWatchFeature` / status bar item (plus `compilerState` plumbing), un-gating `TestRunnerFeature` and `EmailEditorFeature` from `trvc`, and reading `.trv/manifest.json` / `<pkg>/dist/`.
5. **Phase 4 — Publish Pipeline, `@travetto/pack` Modernization, First-Class `pnpm` Support & Cleanup (`@travetto/repo`, `@travetto/pack`, `@travetto/manifest`):**
   - Update `RepoPublishCommand` / `PackageManager` to build `dist/` and validate tarballs.
   - Update `@travetto/pack` entry/output path resolution, migrate Rollup -> Rolldown, drop `rollup-travetto-import.ts` via `globalThis.__trv_imp`, and add unbundled `pack:docker` mode (including `pnpm deploy --prod`) as part of initial 9.0 delivery.
   - Activate **first-class `pnpm` support** (`active: true` in [`package.ts`](../../../module/manifest/src/types/package.ts#L9)), remove the obsolete hoisting workaround [`resources/pnpm/.pnpmfile.cjs`](../../../resources/pnpm/.pnpmfile.cjs), fix `case 'pnpm'` CLI flags in [`package-manager.ts`](../../../module/repo/support/bin/package-manager.ts#L115-L161), and validate end-to-end workflows (dev watch, `trv test`, `trv pack`, `pack:docker`, `web-rpc`) under strict `pnpm`, npm (hoisted and `--install-strategy=nested`), Yarn, and Bun.
   - Remove dev-time `CompilerUtil.rewritePackageJSON` and consumer `hook.js`; close/supersede PR #597 and PR #599 Part 1.1.
6. **Phase 5 (Post-9.0 North Star) — Direct `tsc -b` via Transformer Plugins (`ts-patch` / `#64861`) & Retire `@travetto/compiler`:**
   - Wait for an official (`microsoft/TypeScript#64861`) or community (`ts-patch`-style) TypeScript 7.x custom transformer plugin solution rather than maintaining a custom `tsgo` patch; once available, retire the slim `@travetto/compiler` (`trvc`) package cleanly with zero `tsconfig.json` changes (since `tsconfig.trv.json` and `AstPatcher` already live in `@travetto/transformer`), and invoke `tsc -b` directly with Travetto's transformer plugins configured in `tsconfig.json` (while `@travetto/watch` continues serving dev watch workflows unchanged).

---

## 10. Resolved Design Decisions

1. **Per-package output folder:** Standardized on `<pkg>/dist/` (already in monorepo [`.gitignore`](../../../.gitignore#L24-L25)); project creation (`project-bootstrap` in `@travetto/llm-support`) will generate a `.gitignore` including `dist/` and `.trv/`.
2. **Test/doc leaf project output (`tsconfig.test.json`):** Decided on `<module>/.trv/test/`, keeping publishable `<module>/dist/` strictly clean.
3. **Direct-`tsc` transformer plugin path:** Wait for an official (`microsoft/TypeScript#64861`) or community (`ts-patch`-style) solution rather than building a custom `tsgo` patch; minimize 9.0 compiler scope strictly to prepare for that transition.
4. **Zero build-status coordination protocol:** Drop `.trv/build-status.json`, `pauseUntilWatchReady()`, and any `tsc --watch` stdout-scraping adapter. Rely on sliding-debounced `@parcel/watcher` events on `dist/**/*.js` / `.trv/test/**/*.js` (plus standard `tsconfig` `noEmitOnError` when error-gated restarts are desired), leaving zero protocol between the compiler and `@travetto/watch`.
5. **`@travetto/pack` scope in 9.0:** Include the Rollup -> Rolldown migration, removing `rollup-travetto-import.ts` via `globalThis.__trv_imp`, and unbundled `pack:docker` directly in the initial 9.0 change.

---

## 11. Execution Runbook & 34-PR Linear Stack

> **Stack Root:** `feat/ts71-migration` (PR #591, linearly rebased onto `main`)
> **Target Audience:** Execution models (including lower-tier models such as Hydrogen). Every PR below is sized to one coherent change, specifies exact files and symbols, includes literal templates where needed, and defines exact verification gates.

### 11.1 Mandatory Execution Protocol (Every PR)

#### 11.1.1 Git Workflow (Rebase-Only, Never Merge)

1. Always branch from the previous PR's head branch (starting from `feat/ts71-migration` for `PR-01`):
   ```bash
   git checkout -b v9/<NN>-<slug> <base-branch>
   ```
2. Keep commits small and strictly scoped to the current PR's **Files** list. Do not bundle refactors from later PRs.
3. Never create merge commits (`git merge`). If an upstream branch in the stack moves, replay your branch linearly:
   ```bash
   git rebase <updated-base-branch>
   # or if re-parenting across commits:
   git rebase --onto <new-base> <old-base> v9/<NN>-<slug>
   ```
4. Push and open each PR targeting its immediate stack predecessor:
   ```bash
   git push --force-with-lease origin v9/<NN>-<slug>
   gh pr create --base <base-branch> --head v9/<NN>-<slug> --title "<pr-title>" --body-file <body-file>
   ```
   - Always lead PR descriptions with `**TL;DR:**` (1–2 concise sentences explaining *what* changed and *why*) followed by `### Summary` with 2–4 high-level bullets—no file-by-file or command-by-command play-by-play.
5. **Progress & Handoff Tracking:**
   - Before pushing, mark this PR's row in [`Stack Overview Checklist`](#stack-overview-checklist) inside `notes/design/2026/precompiled-package-publishing.md` from `[ ]` to `[x]` and add any concise state/caveat note for downstream PRs under [`Handoff Notes`](#handoff-notes).
   - Commit code + `[x]` checklist update, push, run `gh pr create ...`, then update the row's `PR #` column with `#<num>`, amend (`git commit --amend --no-edit`), and `git push --force-with-lease`. That gives the next fresh subagent exact progress state directly from this file.

#### 11.1.2 Coding Conventions

- **No abbreviated identifiers** unless already established by an external API (`idx` on existing signatures only when untouched; use `descriptor`, `manifestIndex`, `sourceDirectory`, `outputLocation`, `packageJson`, etc. for all new or edited identifiers).
- **Avoid `Boolean(...)`, `Number(...)`, `String(...)` for coercion:** use `!!value`, `+value`, or `${value}` / `value.toString()`.
- **Preserve unrelated comments and JSDoc.** Give every new public class or method a concise JSDoc comment.
- **Strict scope:** Never touch files outside the current PR's `Files` section unless an unexpected compiler error forces a direct caller fix.

#### 11.1.3 Standard Verification Gate (Run Before Every Commit/Push)

Unless a PR overrides this gate:

```bash
npm run format        # Runs trv lint:format (do NOT run `npx trv lint --fix`)
npm run lint          # Runs trv lint:check (must report 0 warnings, 0 errors)
npx trvc clean && npx trvc build   # (After PR-27, use: npx trvc build --clean)
npx trv test '<targeted-test-files>'  # Quote multi-file globs so zsh/bash does not expand extra positional args
npx trvc stop         # (Omit after PR-27 once daemon is retired)
```

> **Note:** Bare `npx trv lint --fix` fails in this monorepo because the registered CLI commands are `trv lint:format` and `trv lint:check` (exposed via `npm run format` and `npm run lint`).

#### 11.1.4 Sequencing & Workspace Guardrails

1. **Self-hosting order:** Do **not** switch `module/*/package.json` `exports` / `main` from `__index__.ts` / `index.ts` to `./dist/index.js` until **PR-20** (missing-`dist/` bootstrap fallback in `bin/trvc.js`) and **PR-21** (`dist/` emit) are already landed.
2. **All workspace packages count:** Always include `module/*`, `global-test/*`, `doc-exec/*`, and `related/todo-app` in workspace sweeps unless a PR explicitly scopes to publishable `module/*` packages only.
3. **`@travetto/watch` DAG rule:** Dev-only `@travetto/watch` may depend **only** on `@travetto/manifest` and `@parcel/watcher`. Never add `@travetto/runtime` as a dependency of `@travetto/watch`.

---

### 11.2 Copy-Pasteable Contracts, Schemas & Templates

#### 11.2.1 Updated `@travetto/manifest` Types (`module/manifest/src/types/`)

- **`common.ts`:** Update `ManifestModuleRole` only if needed; folder/file types stay unchanged (`'ts' | 'js' | 'typings' | 'json' | 'package-json' | 'unknown' | 'fixture' | 'md'`).
- **`manifest.ts`:** Drop per-file `updated: number` timestamps in PR-16 and update `FindConfig.sourceOnly` / output paths in PR-17 and PR-18:

```ts
// After PR-16 (drop updated timestamp from ManifestModuleFile):
export type ManifestModuleFile =
  | [path: string, type: ManifestModuleFileType]
  | [path: string, type: ManifestModuleFileType, role: ManifestModuleRole];

// IndexedFile & IndexedModule routing after PR-18:
// - Publishable folders (`$index`, `src`, `bin`, `support`, `$transformer`):
//     outputPath = <module.sourcePath>/dist
//     outputFile = <module.sourcePath>/dist/<relFileWithOutputExt>
// - Dev/test/doc folders (`test`, `doc` / `DOC.tsx`):
//     testOutputPath = <module.sourcePath>/.trv/test
//     outputFile = <module.sourcePath>/.trv/test/<relFileWithOutputExt>
```

- **`context.ts`:** `build` drops `compilerUrl`, `outputFolder`, `typesFolder` in PR-18/PR-27, leaving `toolFolder` (`'.trv/tool'`) and manifest location (`'.trv/manifest.json'`).

#### 11.2.2 Exact `tsconfig` & `.gitignore` Templates

##### `module/transformer/tsconfig.trv.json` (Created in PR-07, updated in PR-11 & PR-19)

```json
{
  "compilerOptions": {
    "target": "ESNext",
    "module": "NodeNext",
    "moduleResolution": "bundler",
    "allowImportingTsExtensions": true,
    "rewriteRelativeImportExtensions": true,
    "isolatedModules": true,
    "erasableSyntaxOnly": true,
    "experimentalDecorators": true,
    "strictPropertyInitialization": false,
    "jsx": "react-jsx",
    "lib": ["ESNext"],
    "types": ["node"],
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true,
    "inlineSources": true,
    "inlineSourceMap": false,
    "removeComments": false,
    "importHelpers": true,
    "noEmitHelpers": true,
    "allowJs": true,
    "resolveJsonModule": true,
    "noErrorTruncation": true,
    "noEmitOnError": false,
    "rootDir": ".",
    "outDir": "./dist"
  },
  "watchOptions": {
    "excludeDirectories": ["**/node_modules", "**/.trv", "**/dist", "**/.git"]
  }
}
```

##### Publishable Module `<module>/tsconfig.json` (PR-19)

```json
{
  "extends": "../transformer/tsconfig.trv.json",
  "compilerOptions": {
    "composite": true,
    "rootDir": ".",
    "outDir": "./dist"
  },
  "include": ["index.ts", "src/**/*.ts", "src/**/*.tsx", "bin/**/*.ts", "support/**/*.ts", "support/**/*.tsx"],
  "references": [
    { "path": "../manifest" }
  ]
}
```

*(Note: for `module/transformer/tsconfig.json`, `"extends": "./tsconfig.trv.json"`. For non-publishable workspace folders like `global-test/*`, `doc-exec/*`, `related/todo-app`, extend `../../module/transformer/tsconfig.trv.json` or `@travetto/transformer/tsconfig.trv.json` without `composite` if leaf-only.)*

##### Test & Doc Leaf `<module>/tsconfig.test.json` (PR-19)

```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": {
    "composite": false,
    "rootDir": ".",
    "outDir": "./.trv/test"
  },
  "include": ["test/**/*.ts", "doc/**/*.ts", "doc/**/*.tsx", "DOC.tsx"],
  "references": [
    { "path": "." },
    { "path": "../test" },
    { "path": "../doc" }
  ]
}
```

*(Include only dependencies actually declared or needed for test/doc folders; avoid self-reference cycles on `module/test/tsconfig.test.json` and `module/doc/tsconfig.test.json` where `{ "path": "." }` already covers the module itself.)*

##### Root Solution `<workspace>/tsconfig.json` (PR-19)

```json
{
  "files": [],
  "references": [
    { "path": "module/manifest" },
    { "path": "module/manifest/tsconfig.test.json" }
  ]
}
```

##### Generated App `.gitignore` in `module/llm-support` (`project-bootstrap`, PR-20)

```gitignore
node_modules/
dist/
.trv/
*.tsbuildinfo
*.log
.DS_STORE
local.yml
```

#### 11.2.3 Standard `package.json` `exports` / `files` & Exception Table (PR-22)

Default publishable shape (`module/*` except overrides below):

```json
{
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

| Package | Extra `"exports"` Keys (Must Appear Above `"./*.js"`) | Extra `"files"` Entries | Notes |
| :--- | :--- | :--- | :--- |
| **`@travetto/doc`** | `"./support/jsx-runtime": "./dist/support/jsx-runtime.js"` | *(standard)* | Keeps extensionless `jsxImportSource: "@travetto/doc"` working |
| **`@travetto/transformer`** | `"./tsconfig.trv.json": "./tsconfig.trv.json"` | Add `"tsconfig.trv.json"` | Consumer `"extends": "@travetto/transformer/tsconfig.trv.json"` |
| **`@travetto/web-rpc`** | *(standard)* | Add `"support/client/rpc.ts"`, `"support/client/rpc-fetch.ts"`, etc. (exact client template paths in `module/web-rpc/support/client/`) | Runtime template files read raw `.ts` |
| **`@travetto/cli`** | *(standard)* | Keep `"bin"` | `"bin": { "trv": "./bin/trv.js" }` |
| **`@travetto/compiler`** | *(standard)* | Keep `"bin"` | `"bin": { "trvc": "./bin/trvc.js" }`; temporary in 9.0 |

#### 11.2.4 Exact `oxlint` Rules (`module/lint/support/oxlint.ts`)

- **PR-09 (Forbid `.ts`/`.tsx` extensions on bare package imports):**

```ts
'no-restricted-imports': [
  'error',
  {
    patterns: [
      {
        regex: '^(?!\\.|/)[^/].*\\.tsx?$',
        message: 'Use .js extensions for bare package subpath imports (for example, @travetto/foo/support/bar.js).'
      }
    ]
  }
]
```

- **PR-15 (Also forbid relative `**/index.ts` / `**/index.js` barrel imports):** Extend `patterns` with:

```ts
      {
        regex: '^\\..*/index\\.(ts|tsx|js|mjs)$',
        message: 'Do not import internal directory barrels directly; import concrete module files instead.'
      }
```

#### 11.2.5 `@travetto/watch` Package & Public API Contract (PR-24)

- **Location:** `module/watch/`
- **Production flag:** `"travetto": { "displayName": "Watch", "roles": ["build"], "production": false }`
- **Dependencies:** `@travetto/manifest`, `@parcel/watcher` (**zero `@travetto/runtime` dependency**)
- **Primary exports (`module/watch/index.ts` -> `src/watcher.ts`, `src/types.ts`):**
  - `WorkspaceChangeEvent`: `{ module: string; file: string; action: ChangeEventType; sourceFile: string; folder: ManifestModuleFolderType }`
  - `OutputChangeEvent`: `{ module: string; relativeFile: string; action: ChangeEventType; outputFile: string; import: string }`
  - `WorkspaceWatcher`:
    - Watches workspace module folders (`src`, `bin`, `support`, `test`, `doc`, `resources`, `support/fixtures`, `test/fixtures`, `support/resources`, root `DOC.tsx` / `package.json`, lockfiles) while ignoring `**/dist/**`, `**/node_modules/**`, `**/.trv/**`, `**/.git/**`.
    - Coalesces atomic saves (delete+create -> update), calls `ManifestUtil.updateManifest` / `ManifestUtil.buildManifest` + `ManifestUtil.writeManifest` atomically, runs `DuplicatePackageError` checks on `package.json`/lockfile edits, and emits `WorkspaceChangeEvent[]`.
  - `OutputWatcher`:
    - Watches `<workspaceModule>/dist/**/*.js` and `<workspaceModule>/.trv/test/**/*.js` using `@parcel/watcher` with a configurable sliding debounce (`debounceMs = 200`).
    - Maps each settled output path back to `OutputChangeEvent` (`import` normalized with `.js`) without reading any `.trv/build-status.json` file.

#### 11.2.6 `@travetto/compiler` File Disposition Table

| File in `module/compiler/` | Action | Target PR | Notes |
| :--- | :--- | :--- | :--- |
| `tsconfig.trv.json` | **Move** -> `module/transformer/tsconfig.trv.json` | PR-07 | Keep re-export/update references |
| `src/patcher.ts` | **Move** -> `module/transformer/src/patcher.ts` | PR-08 | Re-export from `@travetto/transformer` |
| `src/server/server.ts`, `client.ts`, `manager.ts` | **Delete** | PR-27 | Retire ~840-LOC HTTP daemon |
| `src/event.ts` | **Delete** | PR-27 | Daemon event bus retired |
| `src/watch.ts`, `src/queue.ts` | **Move logic -> `@travetto/watch`, Delete from `compiler`** | PR-24 / PR-27 | Replaced by `@travetto/watch` |
| `src/state.ts` (`CompilerState` 690 LOC) | **Shrink -> thin `CompilerDriver`** | PR-21 / PR-27 | Workspace-only incremental build |
| `src/ts-proxy.ts`, `bin/hook.js`, `bin/trvc-target.js` | **Delete** | (TS 7.1 removed `ts-proxy.ts`) / PR-20 / PR-27 | Plain `.js` `bin/trvc.js` + monorepo fallback |
| `src/program.ts`, `src/emit.ts`, `src/compiler.ts`, `src/common.ts`, `src/log.ts`, `src/types.ts` | **Keep & Slim** | PR-21 / PR-27 | Temporary ~350-LOC `trvc` driver in 9.0 |
| `src/util.ts` | **Slim** | PR-22 / PR-27 | Drop `rewritePackageJSON` and `.trv/output` helpers |
| `support/invoke.ts`, `bin/trvc.js` | **Slim** | PR-20 / PR-27 | Commands: `build`, `watch`, `clean`, `exec` |

#### 11.2.7 `@travetto/pack` Rolldown & `globalThis.__trv_imp` Contract (PR-29–PR-32)

- **Hook symbol in `module/runtime/src/context.ts` (`Runtime.importFrom`):**
  ```ts
  const dynamicImporter = (globalThis as { __trv_imp?: <T>(id: string) => Promise<T> }).__trv_imp;
  const imported = await (dynamicImporter ? dynamicImporter<T>(location) : import(location));
  ```
- **Bundle entry registration (generated by `pack` entry plugin):**
  Registers a module lookup map on `globalThis.__trv_imp` mapping normalized `.js` package specifiers (`'@travetto/...'` / app specifiers) to static `() => import('<file>')` factories so bundler dead-code-free chunks resolve dynamic framework imports with zero AST rewriting (`rollup-travetto-import.ts` deleted).
- **Rolldown swap (`module/pack/package.json`):** Replace `rollup`, `@rollup/plugin-commonjs`, `@rollup/plugin-json`, `@rollup/plugin-node-resolve`, `@rollup/plugin-terser`, `estree-walker`, `magic-string`, and custom `rollup-travetto-sourcemaps.ts` with `rolldown`.
- **Unbundled `pack:docker` (`--unbundled` / default Docker mode):** Emits production workspace `dist/` + pruned production `node_modules` (`npm prune --omit=dev` / `pnpm deploy --prod`) + standalone `dist/` entrypoint invoked via `node`.

---

### 11.3 34-PR Linear Stack (`PR-01` to `PR-34`)

#### Stack Overview Checklist

| PR | Status | PR # | Branch | Base | Phase | One-Line Summary |
| :-- | :-- | :-- | :--- | :--- | :--- | :--- |
| `PR-01` | `[ ]` | `—` | `v9/01-manifest-package-resolution` | `feat/ts71-migration` | Phase 0 | Fix `PackageUtil.resolveImport`/`resolvePackagePath` parent-root lookup |
| `PR-02` | `[ ]` | `—` | `v9/02-manifest-duplicate-detection` | `v9/01-...` | Phase 0 | Canonicalize package paths and add `DuplicatePackageError` |
| `PR-03` | `[ ]` | `—` | `v9/03-manifest-pnpm-and-bin-lookup` | `v9/02-...` | Phase 0 | Multi-root `resolvePackageCommand` and pnpm workspace root detection |
| `PR-04` | `[ ]` | `—` | `v9/04-transformer-misc-resolution-fixes` | `v9/03-...` | Phase 0 | Fix hardcoded `node_modules` lookups in compiler, transformer, lint, pack, doc, email-inky |
| `PR-05` | `[ ]` | `—` | `v9/05-runtime-singleton-guard` | `v9/04-...` | Phase 0 | Add `globalThis[Symbol.for('@travetto/runtime:instance')]` duplicate guard |
| `PR-06` | `[ ]` | `—` | `v9/06-declare-workspace-dependencies` | `v9/05-...` | Phase 0 | Declare all 146 missing `@travetto/*` `src/` and `support/` dependencies |
| `PR-07` | `[ ]` | `—` | `v9/07-move-tsconfig-to-transformer` | `v9/06-...` | Phase 1 | Move `tsconfig.trv.json` from `@travetto/compiler` to `@travetto/transformer` |
| `PR-08` | `[ ]` | `—` | `v9/08-move-ast-patcher-to-transformer` | `v9/07-...` | Phase 1 | Move `AstPatcher` (`patcher.ts`) into `@travetto/transformer` with direct `.ts -> .js` tests |
| `PR-09` | `[ ]` | `—` | `v9/09-bare-deep-imports-to-js-and-lint` | `v9/08-...` | Phase 1 | Migrate ~40 bare deep `@travetto/*/*.ts` imports to `.js` + add `oxlint` rule |
| `PR-10` | `[ ]` | `—` | `v9/10-update-retained-transformer-specifiers` | `v9/09-...` | Phase 1 | Update `PathImport`, `ConsoleLog`, and `DebugEntry` transformer runtime imports to `.js` |
| `PR-11` | `[ ]` | `—` | `v9/11-enable-rewrite-ext-and-isolated-modules` | `v9/10-...` | Phase 1 | Enable `rewriteRelativeImportExtensions` and `isolatedModules` in `tsconfig.trv.json` |
| `PR-12` | `[ ]` | `—` | `v9/12-remove-dynamic-import-transformer` | `v9/11-...` | Phase 1 | Remove `DynamicImportTransformer` (covered by `rewriteRelativeImportExtensions` + `.js`) |
| `PR-13` | `[ ]` | `—` | `v9/13-drop-import-manager-rewriting-and-elision` | `v9/12-...` | Phase 1 | Drop `finalizeImportExportExtension` and `ImportManager` type-elision IPC pass |
| `PR-14` | `[ ]` | `—` | `v9/14-transformer-relative-and-dts-resolution` | `v9/13-...` | Phase 1 | Emit relative same-package imports and map compiled `.d.ts` back to package `.js` exports |
| `PR-15` | `[ ]` | `—` | `v9/15-rename-index-entrypoints` | `v9/14-...` | Phase 2 | Rename `__index__.ts` -> `index.ts` across workspace + add `oxlint` relative-barrel ban |
| `PR-16` | `[ ]` | `—` | `v9/16-structural-manifest-drop-mtime` | `v9/15-...` | Phase 2 | Drop per-file `mtime` from `manifest.json`, move to `.trv/manifest.json`, delete `ManifestDeltaUtil` |
| `PR-17` | `[ ]` | `—` | `v9/17-manifest-external-dist-scan-and-sourceonly` | `v9/16-...` | Phase 2 | Scan `<sourcePath>/dist/` for external packages and allow `'js'` in `sourceOnly` |
| `PR-18` | `[ ]` | `—` | `v9/18-manifest-inplace-output-paths` | `v9/17-...` | Phase 2 | Point `IndexedModule`/`IndexedFile` outputs to `<pkg>/dist/` and `<pkg>/.trv/test/` |
| `PR-19` | `[ ]` | `—` | `v9/19-project-references-and-sync-tsconfig` | `v9/18-...` | Phase 2 | Generate per-module `tsconfig.json` + `tsconfig.test.json` + root `tsconfig.json` via `repo:sync-tsconfig` |
| `PR-20` | `[ ]` | `—` | `v9/20-bootstrap-gitignore-and-trvc-fallback` | `v9/19-...` | Phase 2 | Generate `.gitignore` (`dist/`, `.trv/`) in `project-bootstrap`; add plain-Node `bin/trvc.js` + fallback |
| `PR-21` | `[ ]` | `—` | `v9/21-compiler-inplace-dist-emit` | `v9/20-...` | Phase 2 | Switch compiler emit to `<pkg>/dist/` + `<pkg>/.trv/test/`, dropping `.trv/output` & `.trv/types` |
| `PR-22` | `[ ]` | `—` | `v9/22-package-exports-and-files-sweep` | `v9/21-...` | Phase 2 | Switch `package.json` `exports`/`main`/`types`/`files` to `./dist/*` and delete `rewritePackageJSON` |
| `PR-23` | `[ ]` | `—` | `v9/23-daemonless-manifest-sync-at-startup` | `v9/22-...` | Phase 2 | Add fast daemon-less startup manifest sync + duplicate validation to `trv`/`trv test`/`trv pack` |
| `PR-24` | `[ ]` | `—` | `v9/24-create-watch-module` | `v9/23-...` | Phase 3 | Revive dev-only `@travetto/watch` (`WorkspaceWatcher` + debounced `OutputWatcher`) |
| `PR-25` | `[ ]` | `—` | `v9/25-migrate-test-and-cli-watch` | `v9/24-...` | Phase 3 | Migrate `TestWatcher` (`test -w`) and `CliUtil.runWithRestartOnChange` (`run -w`) to `@travetto/watch` |
| `PR-26` | `[ ]` | `—` | `v9/26-migrate-doc-and-email-watch` | `v9/25-...` | Phase 3 | Migrate `DocCommand`, `EmailCompileCommand`, and live email editor to `@travetto/watch` |
| `PR-27` | `[ ]` | `—` | `v9/27-retire-compiler-http-daemon` | `v9/26-...` | Phase 3 | Remove `compiler/src/server/*`, `event.ts`, `watch.ts`, `runtime/src/watch.ts` compiler coupling; slim `trvc` |
| `PR-28` | `[ ]` | `—` | `v9/28-vscode-plugin-retire-compiler-watch` | `v9/27-...` | Phase 3 | Remove `CompilerWatchFeature`/status bar from `vscode-plugin`; un-gate test and email features |
| `PR-29` | `[ ]` | `—` | `v9/29-pack-dist-paths-and-inprocess-manifest` | `v9/28-...` | Phase 4 | Update `@travetto/pack` entry/output paths to `IndexedFile` and write production manifest in-process |
| `PR-30` | `[ ]` | `—` | `v9/30-pack-trv-imp-hook` | `v9/29-...` | Phase 4 | Add `globalThis.__trv_imp` in `Runtime.importFrom` and delete `rollup-travetto-import.ts` |
| `PR-31` | `[ ]` | `—` | `v9/31-pack-migrate-rollup-to-rolldown` | `v9/30-...` | Phase 4 | Replace Rollup + plugins + custom sourcemap code with Rolldown |
| `PR-32` | `[ ]` | `—` | `v9/32-pack-unbundled-docker` | `v9/31-...` | Phase 4 | Add first-class unbundled `pack:docker` deploy mode |
| `PR-33` | `[ ]` | `—` | `v9/33-repo-publish-dist-validation` | `v9/32-...` | Phase 4 | Update `@travetto/repo` publish pipeline to build `dist/` and validate packed tarballs |
| `PR-34` | `[ ]` | `—` | `v9/34-multi-pm-and-pnpm-validation` | `v9/33-...` | Phase 4 | Ship first-class `pnpm` (`active: true`, drop `.pnpmfile.cjs`, fix repo flags) & validate across PMs |

#### Handoff Notes

- *(Add short bullets here during stack execution for any non-obvious adjustments, path updates, or caveats discovered in earlier PRs.)*

---

#### Phase 0 — Prerequisite Resolution & Duplicate Hygiene

##### PR-01 — Fix parent-root package resolution in `@travetto/manifest`
- **Branch:** `v9/01-manifest-package-resolution`
- **Base:** `feat/ts71-migration`
- **Goal:** Make `PackageUtil.resolveImport` and `PackageUtil.resolvePackagePath` resolve relative to a requiring module's root rather than `./node_modules` under CWD.
- **Files:**
  - `module/manifest/src/package.ts`:
    - In `resolveImport(imp, root)` (lines 21–24), use `path.resolve(root ?? '.', 'package.json')` instead of `'node_modules'` as the base for `createRequire`.
    - In `resolvePackagePath(name, root)` (line 54), return `path.dirname(pkg)` instead of `pkg` when the fallback loop finds `package.json`.
  - `module/manifest/src/dependencies.ts`:
    - In `PackageModuleVisitor.visit` (line 190), pass `PackageUtil.getPackagePath(pkg)` as `root` to `PackageUtil.resolvePackagePath(name, root)`.
  - `module/manifest/test/package.ts` (or existing `module/manifest/test/`): Add unit test resolving a dependency nested inside `<temp>/a/node_modules/<dep>/package.json` from `root = <temp>/a`.
- **Do NOT touch:** `DuplicatePackageError` or `resolvePackageCommand` (those are PR-02 / PR-03).
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc clean && npx trvc build`
  - `npx trv test 'module/manifest/test/*.ts'`
  - `npx trvc stop`

##### PR-02 — Canonicalize package paths and add `DuplicatePackageError`
- **Branch:** `v9/02-manifest-duplicate-detection`
- **Base:** `v9/01-manifest-package-resolution`
- **Goal:** Detect multiple physical copies or mismatched versions of any Travetto package during `PackageModuleVisitor` traversal and fail fast with a structured `DuplicatePackageError`.
- **Files:**
  - `module/manifest/src/dependencies.ts`:
    - Canonicalize resolved package paths with `fs.realpathSync` so identical symlink targets deduplicate.
    - Cache modules in `PackageModuleVisitor.#create` by canonical path, while tracking installations per package name: `Map<packageName, Map<canonicalPath, { version, workspace, requirers: { from: string; range: string }[] }>>`.
    - Never short-circuit edges via `#workspaceModules`; always resolve via `PackageUtil.resolvePackagePath(depName, parentRoot)` so version mismatches in nested `node_modules` are discovered alongside workspace copies.
    - Perform best-effort tracking of `peerDependencies` and `optionalDependencies` on Travetto nodes (ignoring missing unmet optionals/peers).
    - Throw `DuplicatePackageError` listing every offending package, all installed versions/paths, and the requiring parents/ranges whenever `installations.size > 1` on any Travetto package (`workspace || pkg.travetto`).
  - `module/manifest/src/module.ts`: Reject duplicate module names instead of silently overwriting in `Object.fromEntries`.
  - `module/manifest/test/dependencies.ts`: Add tests covering (1) nested version conflict, (2) workspace vs. `node_modules` copy, and (3) symlinked identical target deduplication (passes cleanly).
- **Do NOT touch:** Runtime guard (`PR-05`), pnpm workspace parsing (`PR-03`).
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc build`
  - `npx trv test 'module/manifest/test/*.ts'`
  - `npx trvc stop`

##### PR-03 — Multi-root `resolvePackageCommand` and pnpm workspace root detection
- **Branch:** `v9/03-manifest-pnpm-and-bin-lookup`
- **Base:** `v9/02-manifest-duplicate-detection`
- **Goal:** Remove hardcoded `<workspace>/node_modules/.bin` and `TRV_MODULE` assumptions and support `pnpm-workspace.yaml` discovery in `@travetto/manifest`.
- **Files:**
  - `module/manifest/src/manifest-index.ts`:
    - Update `resolvePackageCommand(command, ownerModule?)` (lines 352–354) to check manifest modules' own `package.json#bin` first, then search `node_modules/.bin/<command>` across `[ownerModule?.sourcePath, this.mainModule.sourcePath, this.manifest.workspace.path]`.
  - `module/manifest/src/context.ts`:
    - Detect `mono` from either `pkg.workspaces` or workspace config files (`pnpm-workspace.yaml`).
    - Resolve `TRV_MODULE` across workspace package paths rather than `<workspace>/node_modules`.
  - `module/manifest/src/package.ts`: Filter root workspace entry out of `pnpm ls -r --depth -1 --json` output cleanly.
  - `module/manifest/test/`: Add tests for `resolvePackageCommand` across owner/main/workspace roots.
- **Do NOT touch:** Do **not** flip `pnpm` to `active: true` yet (saved for PR-34).
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc build`
  - `npx trv test 'module/manifest/test/*.ts'`
  - `npx trvc stop`

##### PR-04 — Fix remaining module-relative resolution call sites
- **Branch:** `v9/04-transformer-misc-resolution-fixes`
- **Base:** `v9/03-manifest-pnpm-and-bin-lookup`
- **Goal:** Eliminate all remaining callers assuming root `node_modules` hoisting across compiler, transformer, lint, pack, doc, and email-inky.
- **Files:**
  - `module/compiler/src/server/manager.ts`: Spawn via direct file URL paths (`../../bin/trvc-target.js`, `../../bin/trvc.js`) instead of `-e 'import("@travetto/compiler/...")'`.
  - `module/compiler/bin/trvc.js`: Import `../support/invoke.ts` directly.
  - `module/transformer/src/manager.ts`: Load transformers via `pathToFileURL(entry.sourceFile).href` instead of bare `entry.import`.
  - `module/transformer/src/util/import.ts`: Pass `base` to `PackageUtil.resolveImport` and remove hardcoded `path.resolve('node_modules', file)`.
  - `module/transformer/src/resolver/builder.ts`: Change `source.fileName.split('node_modules/')[1]` to `.split('node_modules/').pop()!`.
  - `module/lint/support/cli.lint_check.ts` & `module/lint/support/cli.lint_format.ts`: Resolve `oxlint` and `oxfmt` via `ManifestIndex.resolvePackageCommand` passing `@travetto/lint` as owner module.
  - `module/pack/support/bin/operation.ts`: Pass owner module when resolving commands/binaries.
  - `module/email-inky/src/wrapper.ts`, `module/doc/src/util/file.ts`, `module/doc/src/util/run.ts`: Pass owning module `sourcePath` (or `Runtime.mainSourcePath`) to `PackageUtil.resolveImport` / `resolvePackagePath`.
- **Do NOT touch:** `SimpleResolver.getFileImport` `.d.ts` mapping (PR-14).
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc build`
  - `npx trv test 'module/compiler/test/*.ts'` and `npx trv test global-test/transformer-test/test/transform.ts` and `npx trv test 'module/email-inky/test/*.tsx'`
  - `npx trvc stop`

##### PR-05 — Add `@travetto/runtime` process singleton guard
- **Branch:** `v9/05-runtime-singleton-guard`
- **Base:** `v9/04-transformer-misc-resolution-fixes`
- **Goal:** Fail immediately if two physical copies of `@travetto/runtime` are ever loaded in the same Node process.
- **Files:**
  - `module/runtime/src/context.ts` (or `module/runtime/src/manifest-index.ts`):
    - Guard on `globalThis[Symbol.for('@travetto/runtime:instance')]` storing `{ version, url: import.meta.url }`; throw an Error displaying both versions and URLs if already initialized from a different URL.
  - `module/runtime/test/`: Add a unit test simulating a mismatched existing symbol value (cleaning up in `finally`).
- **Do NOT touch:** `Runtime.importFrom` extension/hook logic (PR-30).
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc build`
  - `npx trv test 'module/runtime/test/*.ts'`
  - `npx trvc stop`

##### PR-06 — Declare all 146 missing `@travetto/*` workspace dependencies
- **Branch:** `v9/06-declare-workspace-dependencies`
- **Base:** `v9/05-runtime-singleton-guard`
- **Goal:** Fix all undeclared `@travetto/*` imports across `module/*/src/` (93 edges) and `module/*/support/` (53 edges) in `module/*/package.json` so strict non-hoisted resolution and Project References succeed with 0 cycles.
- **Files:**
  - `module/*/package.json`: Add missing `@travetto/*` entries in `dependencies` (for `src/`) or `peerDependencies`/`devDependencies` as appropriate (e.g., `typescript` in `compiler`, `@travetto/compiler` on `module/cli/package.json` temporarily, etc.).
  - `package-lock.json` (if workspace lockfile links update).
- **Do NOT touch:** Do not declare `test/` or `DOC.tsx` dependencies inside `dependencies` (that would introduce cycles into `module/test` and `module/doc`).
- **Verify:**
  - Write a quick node verification check confirming 0 undeclared `@travetto/*` imports in `module/*/src` and `module/*/support`, and 0 dependency cycles across `module/*/package.json`.
  - `npm run format && npm run lint`
  - `npx trvc clean && npx trvc build`
  - `npx trvc stop`

---

#### Phase 1 — `tsc` Contract & Transformer Specifier Alignment

##### PR-07 — Move `tsconfig.trv.json` into `@travetto/transformer`
- **Branch:** `v9/07-move-tsconfig-to-transformer`
- **Base:** `v9/06-declare-workspace-dependencies`
- **Goal:** Move `tsconfig.trv.json` to `@travetto/transformer/tsconfig.trv.json` so consumer `"extends"` stays constant when `@travetto/compiler` is retired post-9.0.
- **Files:**
  - Move `module/compiler/tsconfig.trv.json` -> `module/transformer/tsconfig.trv.json`.
  - `module/transformer/package.json`: Add `"tsconfig.trv.json"` to `"files"`.
  - `module/compiler/package.json`: Remove `"tsconfig.trv.json"` from `"files"`.
  - Update `@travetto/compiler/tsconfig.trv.json` references across `module/compiler/src/program.ts`, `module/compiler/test/state.ts`, and any `tsconfig.json` files in `module/*`, `global-test/*`, `doc-exec/*`, `related/todo-app` to `@travetto/transformer/tsconfig.trv.json`.
- **Do NOT touch:** Compiler options inside `tsconfig.trv.json` (`rewriteRelativeImportExtensions`, `isolatedModules`, `outDir` are changed in PR-11 / PR-19).
- **Verify:**
  - `git grep -n "compiler/tsconfig.trv.json"` returns 0 matches.
  - `npm run format && npm run lint`
  - `npx trvc clean && npx trvc build`
  - `npx trv test module/compiler/test/state.ts`
  - `npx trvc stop`

##### PR-08 — Move `AstPatcher` (`patcher.ts`) into `@travetto/transformer`
- **Branch:** `v9/08-move-ast-patcher-to-transformer`
- **Base:** `v9/07-move-tsconfig-to-transformer`
- **Goal:** Consolidate JS-AST emit patching with `@travetto/transformer` and enable direct `.ts -> .js + .js.map` unit testing inside `@travetto/transformer`.
- **Files:**
  - Move `module/compiler/src/patcher.ts` -> `module/transformer/src/patcher.ts`.
  - `module/transformer/package.json`: Add `@jridgewell/gen-mapping`, `@jridgewell/trace-mapping`, and `magic-string` to `dependencies`.
  - `module/transformer/__index__.ts`: Export `AstPatcher` (and its source-map metadata types).
  - `module/compiler/src/emit.ts` & `module/compiler/package.json`: Import `AstPatcher` from `@travetto/transformer` and remove the three bundler/map dependencies from `module/compiler/package.json` if unused there.
  - `module/transformer/test/patcher.ts` (or `global-test/transformer-test/test/`): Add a focused test invoking `AstPatcher.patchAndTranspile` on a sample `.ts` file and asserting emitted `.js` + `.js.map` (with `inlineSources`).
- **Do NOT touch:** `AstPatcher` behavior or transform logic.
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc clean && npx trvc build`
  - `npx trv test 'module/transformer/test/*.ts'` and `npx trv test module/compiler/test/state.ts`
  - `npx trvc stop`

##### PR-09 — Migrate bare deep `@travetto/*/*.ts` imports to `.js` and add `oxlint` rule
- **Branch:** `v9/09-bare-deep-imports-to-js-and-lint`
- **Base:** `v9/08-move-ast-patcher-to-transformer`
- **Goal:** Standardize all bare package subpath imports across the repo onto `.js` and enforce with `oxlint`.
- **Files:**
  - Update the ~40 bare deep imports matching `@travetto/<pkg>/<subpath>.ts` (or `.tsx`) across `module/`, `global-test/`, `doc-exec/`, `related/` -> replace trailing `.ts` with `.js` (primarily `@travetto/*/support/test/*.ts` and `RuntimeIndex.resolveFileImport(...)` only where `ManifestIndex.getFromImport` accepts `.js` cleanly—verify via tests!).
  - `module/lint/support/oxlint.ts`: Add the Section 11.2.4 `no-restricted-imports` pattern forbidding `.ts`/`.tsx` extensions on bare package imports.
- **Do NOT touch:** Relative imports (`./foo.ts`, `../bar.ts` stay `.ts`!).
- **Verify:**
  - `npm run format && npm run lint` (0 errors under the new rule!)
  - `npx trvc clean && npx trvc build`
  - `npx trv test 'module/lint/test/*.ts'`
  - `npx trvc stop`

##### PR-10 — Update retained built-in transformer runtime specifiers to `.js`
- **Branch:** `v9/10-update-retained-transformer-specifiers`
- **Base:** `v9/09-bare-deep-imports-to-js-and-lint`
- **Goal:** Emit `.js` bare package specifiers directly from built-in transformers instead of relying on secondary specifier extension rewriting.
- **Files:**
  - `module/runtime/support/transformer.rewrite-path-import.ts`: Update `PATH_IMPORT` to `@travetto/manifest/src/path.js`.
  - `module/runtime/support/transformer.console-log.ts`: Update `CONSOLE_IMPORT` to `@travetto/runtime/src/console.js`.
  - `module/runtime/support/transformer.debug-method.ts`: Update `@travetto/runtime/src/debug.ts` to `@travetto/runtime/src/debug.js`.
  - Update any transformer snapshot/assertion tests in `module/runtime/test/` or `global-test/transformer-test/`.
- **Do NOT touch:** `transformer.dynamic-import.ts` (PR-12).
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc clean && npx trvc build`
  - `npx trv test 'module/runtime/test/*.ts'` and `npx trv test global-test/transformer-test/test/transform.ts`
  - `npx trvc stop`

##### PR-11 — Enable `rewriteRelativeImportExtensions` and `isolatedModules`
- **Branch:** `v9/11-enable-rewrite-ext-and-isolated-modules`
- **Base:** `v9/10-update-retained-transformer-specifiers`
- **Goal:** Turn on `rewriteRelativeImportExtensions: true`, `isolatedModules: true`, `module: "NodeNext"`, and fix any unmarked type-only re-exports flagged across the workspace.
- **Files:**
  - `module/transformer/tsconfig.trv.json`: Add `"rewriteRelativeImportExtensions": true`, `"isolatedModules": true`, `"module": "NodeNext"`, `"inlineSources": true`.
  - Fix any TS `isolatedModules` re-export errors across `module/`, `global-test/`, `doc-exec/`, `related/todo-app` (adding `export type` where needed—no `verbatimModuleSyntax`).
- **Do NOT touch:** `ImportManager` code yet (PR-13 drops elision once these flags are proven clean across the build).
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc clean && npx trvc build` (0 errors across all files)
  - `npx trvc stop`

##### PR-12 — Remove `DynamicImportTransformer`
- **Branch:** `v9/12-remove-dynamic-import-transformer`
- **Base:** `v9/11-enable-rewrite-ext-and-isolated-modules`
- **Goal:** Eliminate `DynamicImportTransformer` now that `tsc` (`rewriteRelativeImportExtensions: true`) rewrites relative `import('./foo.ts')` natively and bare imports already use `.js`.
- **Files:**
  - Delete `module/runtime/support/transformer.dynamic-import.ts`.
  - Remove any references or tests in `module/runtime/test/` or `module/transformer/` tied exclusively to `DynamicImportTransformer`.
  - Migrate any remaining relative/bare `import('...*.ts')` call sites that must resolve dynamically if needed.
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc clean && npx trvc build`
  - `npx trv test 'module/runtime/test/*.ts'` and `npx trv test global-test/transformer-test/test/transform.ts`
  - `npx trvc stop`

##### PR-13 — Drop `ImportManager` extension rewriting and type-elision IPC pass
- **Branch:** `v9/13-drop-import-manager-rewriting-and-elision`
- **Base:** `v9/12-remove-dynamic-import-transformer`
- **Goal:** Make files without metadata transforms 100% pass-throughs (`transformed === sourceFile`) on TS 7.1 native Go emit, and delete `#finalizeImportExportExtension`, `#rewriteImportClause`, and `#collectSpecifierSymbols`.
- **Files:**
  - `module/transformer/src/importer.ts`:
    - Delete `finalizeImportExportExtension` / top-level `ImportDeclaration` & `ExportDeclaration` specifier rewriting.
    - Delete `ts.TypeChecker` `#collectSpecifierSymbols` and `#rewriteImportClause` type-elision pass.
  - `module/transformer/src/manager.ts`: Ensure `transform(sourceFile)` returns the exact original `sourceFile` identity whenever only untouched imports exist.
  - `module/transformer/test/` & `module/compiler/test/state.ts`: Verify untouched files stay `transformed === sourceFile` and transformed files still elide type-only imports cleanly.
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc clean && npx trvc build`
  - `npx trv test module/compiler/test/state.ts` and `npx trv test global-test/transformer-test/test/transform.ts`
  - `npx trvc stop`

##### PR-14 — Emit relative same-package imports and map compiled `.d.ts` back to canonical `.js`
- **Branch:** `v9/14-transformer-relative-and-dts-resolution`
- **Base:** `v9/13-drop-import-manager-rewriting-and-elision`
- **Goal:** Make `SimpleResolver` and `ImportManager` emit standard relative `.js` imports within the same package and map cross-package `.d.ts` symbols (including `/** @concrete */` from `TypeBuilder.concrete`) back to `<pkg>` / `<pkg>/<rel>.js`.
- **Files:**
  - `module/transformer/src/importer.ts`: Emit relative `.js` specifier (`path.relative(path.dirname(sourceFile), targetFile)` rewritten to `.js`) for same-package synthesized imports (`finalizeNewImports`).
  - `module/transformer/src/resolver/service.ts`:
    - Update `SimpleResolver.getFileImport` to recognize `<module.outputPath>/<rel>.d.ts` (workspace or `node_modules/.../<pkg>/dist/...`) and map it to `<pkg>/<rel>.js` (or `<pkg>` for barrel symbols), skipping pure ambient declarations (`@types/*`, `typescript/lib/*.d.ts`).
  - `module/transformer/test/`: Add tests verifying:
    1. Same-package synthesized import emits `./...js` / `../...js`.
    2. Cross-package symbol from a `.d.ts` in `<pkg>/dist/` with `/** @concrete */` resolves to `<pkg>/<file>.js` exporting `<Name>$Concrete` (without hitting `D_OR_D_TS_EXT_REGEX` skip).
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc clean && npx trvc build`
  - `npx trv test 'module/transformer/test/*.ts'` and `npx trv test global-test/transformer-test/test/transform.ts`
  - `npx trvc stop`

---

#### Phase 2 — In-Place `dist/`, Project References, `exports` & Structural Manifest

##### PR-15 — Rename `__index__.ts` -> `index.ts` across workspace and ban relative barrel imports
- **Branch:** `v9/15-rename-index-entrypoints`
- **Base:** `v9/14-transformer-relative-and-dts-resolution`
- **Goal:** Standardize all module entrypoints on `index.ts` and block internal relative `**/index.ts` barrel imports via `oxlint`.
- **Files:**
  - `git mv` all `**/__index__.ts` across `module/*`, `global-test/*`, `doc-exec/*`, `related/*` to `index.ts`.
  - Temporarily update `"main": "index.ts"` in `module/*/package.json` (and `"files": ["index.ts", ...]` during transition until PR-22 flips to `dist/`).
  - Remove hardcoded `__index__` fallbacks/checks in `module/manifest/src/module.ts` (`index.ts`), `module/compiler/src/state.ts`, `module/transformer/`, `module/test/src/watch/impact.ts`, and `module/pack/`.
  - `module/lint/support/oxlint.ts`: Add the Section 11.2.4 relative `**/index.(ts|tsx|js|mjs)` ban rule.
- **Verify:**
  - `git grep -n "__index__"` returns 0 code references (excluding historical `notes/design/` docs).
  - `npm run format && npm run lint`
  - `npx trvc clean && npx trvc build`
  - `npx trv test 'module/manifest/test/*.ts'` and `npx trv test module/test/test/impact.ts`
  - `npx trvc stop`

##### PR-16 — Pure structural `.trv/manifest.json` (drop per-file `mtime` & `ManifestDeltaUtil`)
- **Branch:** `v9/16-structural-manifest-drop-mtime`
- **Base:** `v9/15-rename-index-entrypoints`
- **Goal:** Remove per-file `updated` timestamps from `ManifestModuleFile`, remove `ManifestDeltaUtil`, and standardize root manifest file output on `.trv/manifest.json`.
- **Files:**
  - `module/manifest/src/types/manifest.ts`: Drop `updated: number` from `ManifestModuleFile`.
  - Delete `module/manifest/src/delta.ts` (and its exports/tests).
  - `module/manifest/src/util.ts` & `module/manifest/src/module.ts`: Omit `mtime` when scanning/writing manifests; write workspace manifest to `.trv/manifest.json`.
  - `module/compiler/`: Replace `ManifestDeltaUtil` startup delta checks with full TS 7.1 `Snapshot` / `.tsbuildinfo` incremental freshness.
  - Update affected tests in `module/manifest/test/` and `module/compiler/test/`.
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc clean && npx trvc build`
  - `npx trv test 'module/manifest/test/*.ts'` and `npx trv test module/compiler/test/state.ts`
  - `npx trvc stop`

##### PR-17 — External `<sourcePath>/dist/` scanning & `sourceOnly` `'js'` support
- **Branch:** `v9/17-manifest-external-dist-scan-and-sourceonly`
- **Base:** `v9/16-structural-manifest-drop-mtime`
- **Goal:** Teach `@travetto/manifest` to index pre-compiled external packages from `<sourcePath>/dist/` cleanly (skipping `.map` and `.d.ts`) and allow `ManifestIndex.find({ sourceOnly: true })` to return `'js'` files.
- **Files:**
  - `module/manifest/src/module.ts`: Update `describeModule` so when `!workspace`, it scans `<sourcePath>/dist/` (`index.js`, `src/`, `bin/`, `support/`, excluding `.map`, `.d.ts`, and `.d.ts.map`) plus top-level `package.json`, `bin/`, and `resources/`; emit an actionable diagnostic if an external `"travetto"` package ships raw `.ts` without `dist/`.
  - `module/manifest/src/manifest-index.ts`: Update `FindConfig` `sourceOnly` matching to accept `'ts' | 'js'`.
  - `module/manifest/test/`: Add tests for external `dist/`-only package scanning (no `src/`) and `sourceOnly: true` returning `.js` entries.
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc clean && npx trvc build`
  - `npx trv test 'module/manifest/test/*.ts'`
  - `npx trvc stop`

##### PR-18 — In-place `<pkg>/dist/` and `<pkg>/.trv/test/` manifest path mapping
- **Branch:** `v9/18-manifest-inplace-output-paths`
- **Base:** `v9/17-manifest-external-dist-scan-and-sourceonly`
- **Goal:** Map `IndexedModule.outputPath` to `<pkg>/dist` and `IndexedFile.outputFile` for `test`/`doc`/`DOC.tsx` to `<pkg>/.trv/test/...js` in `@travetto/manifest`.
- **Files:**
  - `module/manifest/src/types/manifest.ts`, `module/manifest/src/manifest-index.ts`, `module/manifest/src/module.ts`:
    - Publishable folders (`$index`, `src`, `bin`, `support`, `$transformer`) resolve `outputFile` under `<module.sourcePath>/dist/`.
    - Dev folders (`test`, `doc`, root `DOC.tsx`) resolve `outputFile` under `<module.sourcePath>/.trv/test/`.
  - Keep existing test assertions green (updating manifest path expectations in `module/manifest/test/`).
- **Do NOT touch:** `CompilerState` emit destination yet if doing so breaks bootstrap before PR-20/PR-21 (keep `CompilerState` working cleanly on `.trv/output` until PR-21 flips it!).
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc clean && npx trvc build`
  - `npx trv test 'module/manifest/test/*.ts'`
  - `npx trvc stop`

##### PR-19 — Per-module Project References & `trv repo:sync-tsconfig`
- **Branch:** `v9/19-project-references-and-sync-tsconfig`
- **Base:** `v9/18-manifest-inplace-output-paths`
- **Goal:** Add `<module>/tsconfig.json` (`composite: true`, `outDir: ./dist`), `<module>/tsconfig.test.json` (leaf, `outDir: ./.trv/test`), root solution `tsconfig.json`, and an automated `repo:sync-tsconfig` command.
- **Files:**
  - Create `module/repo/support/cli.repo_sync-tsconfig.ts` (derives `tsconfig.json`, `tsconfig.test.json`, and root `tsconfig.json` `references` directly from `package.json` using Section 11.2.2 templates).
  - Run `npx trv repo:sync-tsconfig` to generate `tsconfig.json` + `tsconfig.test.json` across `module/*` and root `tsconfig.json` (and leaf `tsconfig.json` for `global-test/*`, `doc-exec/*`, `related/todo-app`).
- **Verify:**
  - Run `npx tsc -b --noEmit` (or `npx tsgo -b --noEmit`) to validate the Project Reference graph is 100% cycle-free.
  - `npm run format && npm run lint`
  - `npx trvc clean && npx trvc build`
  - `npx trvc stop`

##### PR-20 — Add `.gitignore` generation in `project-bootstrap` and plain-Node CLI bootstrap
- **Branch:** `v9/20-bootstrap-gitignore-and-trvc-fallback`
- **Base:** `v9/19-project-references-and-sync-tsconfig`
- **Goal:** Prepare monorepo self-hosting bootstrap before flipping `dist/` emit & `exports`, and ensure new consumer projects ignore `dist/` and `.trv/`.
- **Files:**
  - `module/llm-support/src/execute.ts`: Update `execProjectBootstrap` to generate `.gitignore` containing Section 11.2.2 entries (`dist/`, `.trv/`, etc.), plus unit test in `module/llm-support/test/execute.ts`.
  - `module/compiler/bin/trvc.js` & `module/cli/bin/trv.js`: Import compiled `../dist/...js` when present; inside the monorepo on a fresh clone (when `../dist/` does not exist), bootstrap using Node's native TS type-stripping (`node --experimental-strip-types` / `module.stripTypeScriptTypes`) to compile `@travetto/manifest`, `@travetto/transformer`, `@travetto/compiler`, and `@travetto/cli` into `dist/` before continuing.
  - Keep `module/compiler/bin/hook.js` fallback until PR-21 deletes it so bootstrap stays intact mid-stack.
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc clean && npx trvc build`
  - `npx trv test module/llm-support/test/execute.ts`
  - `npx trvc stop`

##### PR-21 — Switch compiler emit in-place to `<pkg>/dist/` and `<pkg>/.trv/test/`
- **Branch:** `v9/21-compiler-inplace-dist-emit`
- **Base:** `v9/20-bootstrap-gitignore-and-trvc-fallback`
- **Goal:** Stop writing `.trv/output/node_modules/` and `.trv/types/node_modules/`; emit workspace packages directly into `<pkg>/dist/` and dev/test/doc files into `<pkg>/.trv/test/`.
- **Files:**
  - `module/compiler/src/state.ts`, `module/compiler/src/emit.ts`, `module/compiler/src/util.ts`, `module/compiler/src/program.ts`:
    - Remove `.trv/output` and `.trv/types` output mirroring; emit `.js`, `.js.map` (`inlineSources: true`), and `.d.ts` into `<module.sourcePath>/dist/` (publishable folders) or `<module.sourcePath>/.trv/test/` (test/doc folders).
    - Do not copy external `node_modules/@travetto/*` files during build.
    - Delete `module/compiler/bin/hook.js`.
  - Update `module/compiler/test/state.ts`, `module/test/src/worker/standard.ts`, `module/runtime/src/context.ts` (`importFrom` resolving via `IndexedFile.outputFile`), `module/web-rpc/src/service.ts` (controller `dist/*.d.ts`), and `module/doc/src/util/file.ts`.
- **Verify:**
  - `rm -rf .trv/output .trv/types && npx trvc clean && npx trvc build`
  - Confirm `module/*/dist/index.js` exists and `.trv/output` / `.trv/types` do not exist.
  - `npm run format && npm run lint`
  - `npx trv test 'module/compiler/test/*.ts'` and `npx trv test 'module/runtime/test/*.ts'` and `npx trv test 'module/test/test/*.ts'`
  - `npx trvc stop`

##### PR-22 — Sweep `package.json` `exports` / `main` / `types` / `files` & delete `rewritePackageJSON`
- **Branch:** `v9/22-package-exports-and-files-sweep`
- **Base:** `v9/21-compiler-inplace-dist-emit`
- **Goal:** Switch all publishable packages to the flat 3-line `exports` contract (`./dist/*.js` + `./dist/*.d.ts`) and delete dev-time `CompilerUtil.rewritePackageJSON`.
- **Files:**
  - `module/*/package.json`: Apply Section 11.2.3 `exports`, `main`, `types`, and `files` (including the explicit overrides for `@travetto/doc`, `@travetto/transformer`, `@travetto/web-rpc`, `@travetto/cli`, `@travetto/compiler`).
  - `module/compiler/src/util.ts`: Delete `CompilerUtil.rewritePackageJSON`.
  - `module/compiler/src/state.ts`: Remove `'package-json'` rewrite handling.
  - `module/compiler/test/state.ts`: Delete `verifyPackageJsonExportsRewrite`.
- **Verify:**
  - `npx trvc clean && npx trvc build`
  - Verify `node -e "import('@travetto/runtime')"` resolves natively to `module/runtime/dist/index.js` with zero loader flags.
  - `npm run format && npm run lint`
  - `npx trv test 'module/compiler/test/*.ts'`
  - `npx trvc stop`

##### PR-23 — Daemon-less startup manifest sync in `@travetto/manifest` & CLI tools
- **Branch:** `v9/23-daemonless-manifest-sync-at-startup`
- **Base:** `v9/22-package-exports-and-files-sweep`
- **Goal:** Allow `trv`, `trv test`, and `trv pack` to sync `.trv/manifest.json` on demand in a few milliseconds without requiring a compiler daemon (useful when `tsc -b` ran directly or `trvc` is off).
- **Files:**
  - `module/manifest/src/util.ts`: Add fast structural freshness check comparing workspace directory listings + `package.json`/lockfile `mtime`s against `.trv/manifest.json` (plus cached external dep section keyed on root `package.json` + lockfile `mtime`s), running `DuplicatePackageError` check when rebuilding deps, and writing atomically.
  - `module/cli/support/entry.trv.ts`, `module/test/support/cli.test.ts`, `module/pack/support/bin/operation.ts`: Invoke startup manifest ensure check before execution.
- **Verify:**
  - Delete `.trv/manifest.json`, run `npx trv --help` cleanly without running `trvc start`, and confirm `.trv/manifest.json` regenerates automatically.
  - `npm run format && npm run lint`
  - `npx trv test 'module/manifest/test/*.ts'`
  - `npx trvc stop`

---

#### Phase 3 — Revive `@travetto/watch`, Retire Compiler HTTP Daemon & Decouple VS Code

##### PR-24 — Revive dev-only `@travetto/watch` module
- **Branch:** `v9/24-create-watch-module`
- **Base:** `v9/23-daemonless-manifest-sync-at-startup`
- **Goal:** Create `module/watch` (`production: false`) owning `@parcel/watcher`, `WorkspaceWatcher`, and debounced `OutputWatcher` per Section 11.2.5 (depending strictly on `@travetto/manifest` + `@parcel/watcher`).
- **Files:**
  - Create `module/watch/package.json`, `module/watch/index.ts`, `module/watch/tsconfig.json`, `module/watch/tsconfig.test.json`, `module/watch/src/types.ts`, `module/watch/src/watcher.ts`, `module/watch/test/watcher.ts`.
  - Update root `tsconfig.json` via `npx trv repo:sync-tsconfig`.
  - Unit tests in `module/watch/test/watcher.ts` verifying:
    1. Asset & resource create/delete updates `.trv/manifest.json` while ignoring `dist/`, `node_modules/`, and `.trv/`.
    2. Debounced `OutputWatcher` coalesces rapid `dist/**/*.js` and `.trv/test/**/*.js` writes with zero `.trv/build-status.json`.
    3. Zero `@travetto/runtime` dependency in `module/watch/package.json`.
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc build`
  - `npx trv test 'module/watch/test/*.ts'`
  - `npx trvc stop`

##### PR-25 — Migrate `trv test -w` and `trv run -w` to `@travetto/watch`
- **Branch:** `v9/25-migrate-test-and-cli-watch`
- **Base:** `v9/24-create-watch-module`
- **Goal:** Decouple test watch (`TestWatcher`) and CLI app restarts (`CliUtil.runWithRestartOnChange`) from `WatchUtil.watchCompilerEvents` / `pauseUntilWatchReady()`.
- **Files:**
  - `module/test/package.json` & `module/cli/package.json`: Add `@travetto/watch` as optional peer/dev dependency (lazy dynamic import in watch mode only).
  - `module/test/src/watch/watcher.ts` & `module/test/src/watch/impact.ts`: Subscribe to `WorkspaceWatcher` (for `test/fixtures/**`, `support/fixtures/**`, `resources/**`) + debounced `OutputWatcher` (for `dist/**/*.js` and `.trv/test/**/*.js`); update `TestImpactGraph` paths to read `.trv/test/` / `dist/`.
  - `module/cli/src/util.ts` (`runWithRestartOnChange`): Remove `WatchUtil.pauseUntilWatchReady` and `WatchUtil.watchCompilerLogs`; restart on `OutputWatcher` (`dist/**/*.js`) + `WorkspaceWatcher` (`resources/**`) changes.
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc build`
  - `npx trv test 'module/test/test/*.ts'` and `npx trv test 'module/cli/test/*.ts'`
  - `npx trvc stop`

##### PR-26 — Migrate `trv doc -w` and email template watch to `@travetto/watch`
- **Branch:** `v9/26-migrate-doc-and-email-watch`
- **Base:** `v9/25-migrate-test-and-cli-watch`
- **Goal:** Move `DocCommand` and `@travetto/email-compiler` watch modes off `trvc` IPC onto `@travetto/watch`.
- **Files:**
  - `module/doc/package.json` & `module/email-compiler/package.json`: Add `@travetto/watch` as optional peer/dev dependency.
  - `module/doc/support/cli.doc.ts` (`runWatch`): Watch `DOC.tsx`, `doc/**`, `support/**` directly via `WorkspaceWatcher` + `OutputWatcher`.
  - `module/email-compiler/support/cli.email_compile.ts` & `module/email-compiler/support/bin/editor.ts`: Watch `*.email.*` templates directly via `WorkspaceWatcher` filtered by `isTemplateFile`.
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc build`
  - `npx trv test 'module/email-compiler/test/*.ts'`
  - `npx trvc stop`

##### PR-27 — Retire `@travetto/compiler` HTTP daemon & decouple `@travetto/runtime/src/watch.ts`
- **Branch:** `v9/27-retire-compiler-http-daemon`
- **Base:** `v9/26-migrate-doc-and-email-watch`
- **Goal:** Delete the ~840-LOC compiler HTTP server/client/manager daemon, remove compiler coupling from `@travetto/runtime`, move `@parcel/watcher` out of `@travetto/compiler`, and leave a clean ~350-LOC `trvc` (`build`, `watch`, `clean`, `exec`).
- **Files:**
  - Delete `module/compiler/src/server/*` (`server.ts`, `client.ts`, `manager.ts`), `module/compiler/src/event.ts`, `module/compiler/bin/trvc-target.js`, `module/compiler/src/watch.ts`, `module/compiler/src/queue.ts`, and `module/compiler/test/server.ts`.
  - `module/compiler/package.json`: Remove `@parcel/watcher`, add `@travetto/watch` for `trvc watch`.
  - `module/compiler/src/compiler.ts`, `module/compiler/src/util.ts`, `module/compiler/support/invoke.ts`, `module/compiler/src/types.ts`: Implement standard foreground `trvc watch` + one-shot `trvc build` + `clean` + `exec` using Section 11.2.6 layout.
  - `module/runtime/src/watch.ts`: Delete `#getCompilerClient`, `watchCompilerEvents`, `watchCompilerLogs`, `pauseUntilWatchReady`, and all `@travetto/compiler` type imports (leaving pure process/retry helpers like `runWithRetry`, `computeRestartDelay`).
  - `module/runtime/package.json`: Ensure zero `@travetto/compiler` dependency.
- **Verify:**
  - `git grep -n "@travetto/compiler" module/runtime/` returns 0 matches.
  - `npx trvc build --clean` compiles all files with 0 errors.
  - `npm run format && npm run lint`
  - `npx trv test 'module/compiler/test/*.ts'` and `npx trv test 'module/runtime/test/*.ts'`

##### PR-28 — Simplify `related/vscode-plugin` (retire `CompilerWatchFeature` & status bar)
- **Branch:** `v9/28-vscode-plugin-retire-compiler-watch`
- **Base:** `v9/27-retire-compiler-http-daemon`
- **Goal:** Remove `CompilerWatchFeature`, the status bar item, and all `@travetto/compiler` IPC coupling from the VS Code extension while un-gating tests and the email editor.
- **Files:**
  - Delete `related/vscode-plugin/src/feature/compiler/watch/main.ts`.
  - `related/vscode-plugin/src/extension.ts`: Remove `CompilerWatchFeature` registration.
  - `related/vscode-plugin/src/core/workspace.ts`: Remove `compilerState`, `isCompilerWatching`, `onCompilerState`, and `@travetto/compiler` imports; load `.trv/manifest.json` directly and optionally open `entry.outputFile` (`<pkg>/dist/...js`).
  - `related/vscode-plugin/src/feature/test/test/main.ts` & `related/vscode-plugin/src/feature/email/editor/main.ts`: Remove `Workspace.compilerState !== 'watch-start'` and `onCompilerState` gates.
  - `related/vscode-plugin/package.json`: Remove obsolete compiler watch/status commands/configuration if declared; remove `@travetto/compiler` dependency if present.
- **Verify:**
  - Compile `related/vscode-plugin` (`cd related/vscode-plugin && npm run compile` or `npx tsc --noEmit`).
  - `npm run format && npm run lint`

---

#### Phase 4 — `@travetto/pack` Modernization, Publish Pipeline & First-Class `pnpm` Validation

##### PR-29 — Update `@travetto/pack` entry/output paths & in-process production manifest
- **Branch:** `v9/29-pack-dist-paths-and-inprocess-manifest`
- **Base:** `v9/28-vscode-plugin-retire-compiler-watch`
- **Goal:** Point `@travetto/pack` at `<pkg>/dist/` and `IndexedFile.import` / `IndexedFile.outputFile`, and generate production manifests in-process without spawning `trvc`.
- **Files:**
  - `module/pack/support/rollup/rollup-travetto-entry.ts`: Use `IndexedFile.import` (normalized to `.js`) and `/index.js` instead of `file.split('node_modules/').pop()!` and `/__index__.js`.
  - `module/pack/support/bin/operation.ts` & `module/pack/support/rollup/config.ts`: Run with `cwd = Runtime.mainSourcePath` / `Runtime.workspace.path`, resolve `entryPoint` and files via `IndexedFile.outputFile`, and call `ManifestUtil.createProductionManifest` in-process instead of spawning `trvc manifest:production`.
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc build`
  - `npx trv test 'module/pack/test/*.ts'` and `npx trv test 'global-test/pack_app/test/*.ts'`

##### PR-30 — Add `globalThis.__trv_imp` dynamic import hook & delete `rollup-travetto-import.ts`
- **Branch:** `v9/30-pack-trv-imp-hook`
- **Base:** `v9/29-pack-dist-paths-and-inprocess-manifest`
- **Goal:** Replace AST-walking dynamic import rewriting in `@travetto/pack` with a single `globalThis.__trv_imp?.(id) ?? import(id)` dispatch hook in `Runtime.importFrom`.
- **Files:**
  - `module/runtime/src/context.ts`: Route `Runtime.importFrom`'s final `import(location)` through `globalThis.__trv_imp` per Section 11.2.7.
  - `module/pack/support/rollup/rollup-travetto-entry.ts`: Register the generated bundle's dynamic specifier lookup table on `globalThis.__trv_imp`.
  - Delete `module/pack/support/rollup/rollup-travetto-import.ts` and remove its usage from `module/pack/support/rollup/config.ts`.
  - Clean `estree-walker` and `magic-string` from `module/pack/package.json` if no longer referenced.
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc build`
  - `npx trv test 'module/pack/test/*.ts'` and `npx trv test 'global-test/pack_app/test/*.ts'` and `npx trv test 'module/runtime/test/*.ts'`

##### PR-31 — Migrate `@travetto/pack` from Rollup to Rolldown
- **Branch:** `v9/31-pack-migrate-rollup-to-rolldown`
- **Base:** `v9/30-pack-trv-imp-hook`
- **Goal:** Align bundling with the Oxc stack (`rolldown`) and drop Rollup + `@rollup/plugin-*` + custom sourcemap composition.
- **Files:**
  - `module/pack/package.json` (and root `package-lock.json`): Replace `rollup`, `@rollup/plugin-commonjs`, `@rollup/plugin-json`, `@rollup/plugin-node-resolve`, `@rollup/plugin-terser` with `rolldown`.
  - Delete `module/pack/support/rollup/rollup-travetto-sourcemaps.ts`.
  - Update `module/pack/support/rollup/` (or rename cleanly to `support/bundle/` if references updated) to configure Rolldown's native resolution, CJS, JSON, minify, and sourcemap chaining.
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc build`
  - `npx trv test 'module/pack/test/*.ts'` and `npx trv test 'global-test/pack_app/test/*.ts'`

##### PR-32 — Add unbundled `pack:docker` mode
- **Branch:** `v9/32-pack-unbundled-docker`
- **Base:** `v9/31-pack-migrate-rollup-to-rolldown`
- **Goal:** Enable unbundled Node/Docker deploys from pre-compiled `dist/` + `exports` (using `node <main>/dist/...js` + pruned production `node_modules`).
- **Files:**
  - `module/pack/support/cli.pack_docker.ts` & `module/pack/support/bin/operation.ts`: Add unbundled staging mode assembling workspace `dist/` + pruned production dependencies (`pnpm deploy --prod` for pnpm) and updating generated `Dockerfile` `CMD` to run `node` directly.
  - `module/pack/test/`: Verify generated Docker staging directory structure and entrypoint command.
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc build`
  - `npx trv test 'module/pack/test/*.ts'`

##### PR-33 — Update `@travetto/repo` publish pipeline for `dist/` validation
- **Branch:** `v9/33-repo-publish-dist-validation`
- **Base:** `v9/32-pack-unbundled-docker`
- **Goal:** Ensure `trv repo:publish` builds `dist/`, validates packed tarballs (`npm pack --dry-run`) contain `dist/*.js` + `dist/*.d.ts` + `dist/*.js.map` (with `inlineSources`) and exclude raw `src/` / `test/` / `dist/**/*.d.ts.map`, and publishes directly from `module.sourcePath`.
- **Files:**
  - `module/repo/support/cli.repo_publish.ts`, `module/repo/support/bin/package-manager.ts`, `module/repo/test/`: Add clean build step + tarball assertion helper.
- **Verify:**
  - Run dry-run publish / tarball check (`npm pack --dry-run`) on `@travetto/manifest`, `@travetto/transformer`, `@travetto/web-rpc`, `@travetto/cli`.
  - `npm run format && npm run lint`
  - `npx trv test 'module/repo/test/*.ts'`

##### PR-34 — Ship first-class `pnpm` support (`active: true`) and validate across package managers
- **Branch:** `v9/34-multi-pm-and-pnpm-validation`
- **Base:** `v9/33-repo-publish-dist-validation`
- **Goal:** Complete and activate first-class `pnpm` support in Travetto 9.0—removing legacy hoisting workarounds (`resources/pnpm/.pnpmfile.cjs`) and verifying the full workflow matrix under strict `pnpm`, npm (hoisted & `--install-strategy=nested`), Yarn, and Bun.
- **Files:**
  - `module/manifest/src/types/package.ts`: Set `pnpm` `active: true` in `PACKAGE_MANAGERS`.
  - `module/manifest/src/context.ts`: Simplify any temporary hardcoded `pnpm-workspace.yaml` / `pnpm-lock.yaml` fallback now that `pnpm` is active in `PACKAGE_MANAGERS`.
  - Delete `resources/pnpm/.pnpmfile.cjs` (no longer needed once `dist/` and package-relative resolution remove root hoisting assumptions).
  - `module/repo/support/bin/package-manager.ts`: Fix `case 'pnpm':` commands (`version()`, `dryRunPackaging()`, `publish()`) — replacing npm-only flags such as `--no-workspaces-update` / `-w` with valid `pnpm` CLI arguments and testing them cleanly.
  - Smoke-test packing `@travetto/*` tarballs into fresh temp consumer fixtures installed via strict `pnpm install` (and `pnpm deploy --prod` for `pack:docker`) alongside `npm --install-strategy=nested`, Yarn, and Bun, verifying `trvc build`, `trv test`, `trv pack`, `pack:docker`, and `web-rpc` client generation.
- **Verify:**
  - Full test suite across monorepo (`npm test`), `pnpm` smoke tests, and lint (`npm run format && npm run lint`).
