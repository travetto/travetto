# Pre-Compiled Package Publishing (.js + .d.ts) & In-Place Workspace Output

> **Context:** Evaluates an architectural alternative to PR #597 (`feat/output-layout-symlink-hybrid` — `.trv/tsc-workspace` symlinks) and PR #599 (`docs/no-hoisting-proposal` — per-module `node_modules` dependency symlinks), addressing the root cause of `node_modules` hoisting requirements and `tsc` layout divergence.

---

## 1. Motivation & Root Cause

Today, published `@travetto/*` packages ship raw TypeScript (`"main": "__index__.ts"`), and Travetto compiles **every** package—both workspace modules and installed `node_modules/@travetto/*` dependencies—into a single detached shadow tree at `.trv/output/node_modules/<package-name>` (with external declarations mirrored into `.trv/types/node_modules/<package-name>`).

That detached shadow tree is in direct tension with modern Node.js tooling and package managers:

1. **Immutable `node_modules` under pnpm and Bun:** Store-based package managers hardlink `node_modules/@travetto/*` from a global content-addressable store. Compiling those packages in-place is unsafe, which forces Travetto to emit into a detached `.trv/output/node_modules/` directory.
2. **Broken upward `node_modules` resolution:** Once compiled `.js` lives in `.trv/output/node_modules/<pkg>/`, Node.js ESM/CJS resolution and Rollup (`@rollup/plugin-node-resolve`) walk up through `.trv/output/node_modules` and straight to `<workspace>/node_modules`. They never see `<pkg>/node_modules` (non-hoisted npm/yarn) or `.pnpm/<pkg>@<ver>/node_modules/` (pnpm).
3. **`tsc` rootDir / outDir mismatch:** Because `.trv/output/node_modules/<pkg>` is keyed by package name rather than workspace folder (`module/<pkg>`), `CompilerState` ([state.ts](../../../module/compiler/src/state.ts)) must intercept and remap `tsc` emit paths and maintain `.trv/types/node_modules/` separately.

PR #597 (`.trv/tsc-workspace` symlink tree) and PR #599 Part 1.1 (mirroring non-Travetto dependencies into `.trv/output/node_modules/<pkg>/node_modules/`) solve those symptoms by constructing a **two-way synthetic symlink filesystem** inside `.trv/`. Even with both layers, edge cases remain—for example, external `file:` packages outside `workspace.path` still require path redirection, and a non-Travetto package importing or peer-depending on `@travetto/*` can still walk up into raw `.ts` sources under `<workspace>/node_modules/@travetto/*`.

**Core thesis:** Publishing compiled `.js` + `.d.ts` (alongside `src/` and source maps) for `@travetto/*` packages and emitting workspace modules **in-place** (`<module>/dist/`) removes the detached `.trv/output/node_modules/` shadow tree altogether—eliminating the root cause rather than bridging it with symlinks.

---

## 2. Target Architecture (Before vs. After)

### Before (Current on `main`)

- Published `@travetto/*` packages declare `"main": "__index__.ts"` and ship uncompiled TypeScript.
- Consumer workspaces scan, parse, type-check, transform, and compile all installed `@travetto/*` packages plus workspace code into `.trv/output/node_modules/<pkg>` and `.trv/types/node_modules/<pkg>`.
- [`CompilerUtil.rewritePackageJSON`](../../../module/compiler/src/util.ts#L84-L112) rewrites every package's `package.json` (`main`, `exports`, `files`, pinned versions) into `.trv/output` and `.trv/types`.
- CLI entry points ([trvc.js](../../../module/compiler/bin/trvc.js), [trv.js](../../../module/cli/bin/trv.js), [trvc-target.js](../../../module/compiler/bin/trvc-target.js)) require a `module.registerHooks` TypeScript-stripping loader ([hook.js](../../../module/compiler/bin/hook.js)) just to boot.

### After (Proposed)

1. **Published `@travetto/*` packages ship pre-compiled output (`dist/`):**
   - `dist/` contains transformed ESNext `.js`, `.js.map`, `.d.ts`, `.d.ts.map`, plus any JSON/package resources required at runtime.
   - `package.json` exposes standard Node `exports` pointing to `./dist/*.js` and `./dist/*.d.ts` (with a custom `"travetto-source"` condition pointing to `./*.ts` for monorepo source development).
   - A compact static `trv-manifest.json` (generated during `trv repo:publish`) describes the package's files, roles, and Travetto metadata so consumer apps never have to walk `node_modules/@travetto/*` directories at startup.
   - Original `src/` and `support/` folders can still be shipped in the tarball (see Open Questions) so `declarationMap` Go-to-Definition, `sourceMap` stack traces, and raw-source utilities (`@travetto/web-rpc`, `@travetto/doc`) continue to resolve exact `.ts` files.
2. **Workspace modules compile in-place (`<module>/dist/`):**
   - Each workspace module emits `.js`, `.js.map`, `.d.ts`, and `.d.ts.map` directly into `<module.sourcePath>/dist/` (already listed in [`.gitignore`](../../../.gitignore#L24-L25)).
   - Node.js resolves runtime imports natively from `<module>/dist/...` -> `<module>/node_modules/...` -> `.pnpm/` / `<workspace>/node_modules/...`.
3. **Root `.trv/` holds workspace state only:**
   - Workspace manifest(s), compiler server socket/PID/info, incremental `.tsbuildinfo`, and `.trv/tool/`.
   - No `.trv/output/node_modules/`, no `.trv/types/node_modules/`, and no `.trv/tsc-workspace/`.

### Disk Layout Comparison

#### Monorepo (`@travetto/mono-repo`)

```text
<workspace>/
├── .trv/
│   ├── manifest.json                 # Combined workspace manifest
│   ├── manifests/<pkg>.json          # Dependent workspace module manifests (when needed)
│   ├── compiler.tsbuildinfo          # Standard TypeScript incremental cache
│   └── tool/                         # Tooling artifacts (test cache, logs, etc.)
└── module/
    ├── manifest/
    │   ├── __index__.ts
    │   ├── package.json              # exports: travetto-source -> ./*.ts, types -> ./dist/*.d.ts, default -> ./dist/*.js
    │   ├── src/
    │   └── dist/                     # Compiled in-place (gitignored)
    │       ├── __index__.js (+ .js.map, .d.ts, .d.ts.map)
    │       └── src/
    └── web/
        ├── package.json
        ├── src/
        └── dist/                     # Node resolves module/web/node_modules/* natively
```

#### Consumer Application (`my-app`)

```text
my-app/
├── .trv/
│   ├── manifest.json                 # App manifest (composed from app scan + static dep trv-manifest.json)
│   ├── compiler.tsbuildinfo
│   └── tool/
├── node_modules/
│   └── @travetto/
│       └── web/                      # Immutable store/hardlink under pnpm or nested under npm
│           ├── package.json          # Already points to ./dist/*.js & ./dist/*.d.ts
│           ├── trv-manifest.json     # Pre-built package file/role index
│           ├── dist/                 # Ready to run with zero compilation
│           └── src/                  # Preserved for sourcemaps & declarationMap Go-to-Definition
├── src/
└── dist/                             # Compiled output of my-app (only my-app is compiled)
```

### End-to-End Flow

```mermaid
flowchart LR
    subgraph Compile["Compilation (Workspace Only)"]
        WS["Workspace .ts Sources"] --> TSC["trvc + @travetto/transformer (reads external @travetto/* .d.ts)"]
        TSC -->|"Emits .js, .js.map, .d.ts, .d.ts.map"| DIST["<workspace-module>/dist/"]
        META["Dep trv-manifest.json + Workspace Scan"] --> MAN[".trv/manifest.json"]
    end

    subgraph Runtime["Execution (Zero Hooks, Native Resolution)"]
        NODE["node dist/support/entry.trv.js (or fork / Rollup)"] -->|"package.json exports"| WSDIST["Workspace <pkg>/dist/*.js"]
        NODE -->|"Native node_modules walk"| DEPDIST["node_modules/@travetto/*/dist/*.js"]
        WSDIST -->|"Native upward walk"| THIRDPARTY["<pkg>/node_modules or .pnpm/ store"]
    end
```

---

## 3. What This Simplifies & Eliminates

| Current Complexity / Risk                                 | Source on `main` / Open PRs                                                                                                                                              | Impact of Pre-Compiled Publishing + In-Place `dist/`                                                                                |
| :-------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------- |
| **`.trv/tsc-workspace` symlink tree & Windows junctions** | PR #597 (`WorkspaceLinkUtil`, `tscWorkspace` config)                                                                                                                     | **Eliminated.** No OS symlinks, no junction fallback, no pruning races, no `rootDir` suppression hacks.                             |
| **Non-Travetto dependency symlink mirroring**             | PR #599 Part 1.1 (`no-hoisting-proposal.md`)                                                                                                                             | **Eliminated.** Compiled JS sits inside each package directory, so Node and Rollup walk `<pkg>/node_modules` and `.pnpm/` natively. |
| **Detached `.trv/output/node_modules/` tree**             | [`CompilerState`](../../../module/compiler/src/state.ts#L28-L100), [`ManifestIndex`](../../../module/manifest/src/manifest-index.ts#L59-L86)                             | **Eliminated.** Modules execute from their real package root; no synthetic `node_modules` mirror required.                          |
| **Separate `.trv/types/node_modules/` shadow tree**       | [`CompilerUtil.resolveEmittedFilePath`](../../../module/compiler/src/util.ts#L52-L76), [`WebRpcClientGeneratorService`](../../../module/web-rpc/src/service.ts#L31-L36)  | **Eliminated.** `.d.ts` and `.d.ts.map` live alongside `.js` in `dist/` and resolve through standard `exports["types"]`.            |
| **Dev-time `package.json` rewriting & dual-writing**      | [`CompilerUtil.rewritePackageJSON`](../../../module/compiler/src/util.ts#L84-L112), [`CompilerState.compileSourceFile`](../../../module/compiler/src/state.ts#L296-L310) | **Eliminated.** Authoritative `package.json` `exports` work both at dev time and when published.                                    |
| **Cold-start compilation of all `@travetto/*` packages**  | [`CompilerState.init`](../../../module/compiler/src/state.ts#L112-L130)                                                                                                  | **Eliminated.** Consumers only compile their own workspace files; `tsc` reads pre-built `.d.ts` for `@travetto/*` dependencies.     |
| **Runtime TS-stripping hook in CLI entry points**         | [`hook.js`](../../../module/compiler/bin/hook.js), [`trvc.js`](../../../module/compiler/bin/trvc.js), [`trv.js`](../../../module/cli/bin/trv.js)                         | **Eliminated for consumers.** Published `@travetto/compiler`, `@travetto/manifest`, and `@travetto/cli` execute as plain `.js`.     |
| **Recursive `node_modules` file scanning & delta checks** | [`ManifestModuleUtil.describeModule`](../../../module/manifest/src/module.ts#L251-L267), [`ManifestDeltaUtil`](../../../module/manifest/src/delta.ts#L39-L112)           | **Simplified.** Third-party Travetto packages supply a static `trv-manifest.json`; delta scanning only inspects workspace modules.  |
| **Rollup bundling CWD & sourcemap path stripping**        | [`PackOperation.bundle`](../../../module/pack/support/bin/operation.ts#L52-L102), [`config.ts`](../../../module/pack/support/rollup/config.ts#L11-L35)                   | **Simplified.** Rollup runs from workspace/module root with native resolution and accurate relative sourcemaps (`../src/...`).      |
| **Incremental `tsc` (`BuilderProgram` / `.tsbuildinfo`)** | `notes/design/2026/compiler-overhaul.md`                                                                                                                                 | **Simplified.** Workspace projects can lean directly on standard TypeScript incremental compilation without output-tree mismatch.   |

---

## 4. Package Contract (`package.json` `exports`, `files`, and Deep Imports)

Travetto relies heavily on deep subpath imports emitted by transformers and tooling—for example:

- `@travetto/manifest/src/path.js` (rewritten from `node:path` in [`transformer.rewrite-path-import.ts`](../../../module/runtime/support/transformer.rewrite-path-import.ts#L5))
- `@travetto/runtime/src/console.js` (emitted by [`transformer.console-log.ts`](../../../module/runtime/support/transformer.console-log.ts#L5))
- `@travetto/runtime/src/debug.js` (emitted by [`transformer.debug-method.ts`](../../../module/runtime/support/transformer.debug-method.ts#L24))
- `@travetto/cli/support/entry.trv.js` (forked by [`buildStandardTestManager`](../../../module/test/src/worker/standard.ts#L23) and [`trv.js`](../../../module/cli/bin/trv.js#L6))
- `@travetto/doc/support/jsx-runtime` (explicitly mapped in [`module/doc/package.json`](../../../module/doc/package.json#L27-L31))
- `Runtime.importFrom(...)` ([`context.ts`](../../../module/runtime/src/context.ts#L112-L138)), which normalizes extensionless or `.ts` imports to `.js`.

### Unified `exports` Shape

Every `@travetto/*` package can use a single consistent `exports` map that works both **inside the monorepo** (during development and `tsc` type-checking) and **when published**:

```json
{
  "name": "@travetto/web",
  "type": "module",
  "main": "./dist/__index__.js",
  "types": "./dist/__index__.d.ts",
  "exports": {
    ".": {
      "travetto-source": "./__index__.ts",
      "types": "./dist/__index__.d.ts",
      "default": "./dist/__index__.js"
    },
    "./package.json": "./package.json",
    "./trv-manifest.json": "./trv-manifest.json",
    "./*.ts": {
      "travetto-source": "./*.ts",
      "types": "./dist/*.d.ts",
      "default": "./dist/*.js"
    },
    "./*.js": {
      "travetto-source": "./*.ts",
      "types": "./dist/*.d.ts",
      "default": "./dist/*.js"
    },
    "./*": {
      "travetto-source": "./*.ts",
      "types": "./dist/*.d.ts",
      "default": "./dist/*.js"
    }
  },
  "files": ["dist", "bin", "resources", "src", "support", "trv-manifest.json"]
}
```

#### How Resolution Works Across Modes

1. **Plain `node` / Rollup / external consumers:** Node ignores `"travetto-source"` and resolves `"default"` -> `./dist/*.js`. Both `@travetto/web` and deep imports like `@travetto/runtime/src/console.js` (or `.ts` from transformer/runtime helpers) resolve directly to `./dist/...js`.
2. **External consumer TypeScript (`moduleResolution: "bundler"` or `"nodenext"`):** TypeScript resolves `"types"` -> `./dist/*.d.ts`, and `"declarationMap": true` maps Go-to-Definition to `./src/*.ts` (when shipped).
3. **Monorepo TypeScript (`tsconfig.json`):** Enabling `"customConditions": ["travetto-source"]` lets IDE language services and `tsc` type-check across workspace packages directly against live `.ts` sources without waiting for a rebuild of `dist/*.d.ts`.
4. **Package-specific overrides:** Modules with special exports (such as `@travetto/doc` exporting `./support/jsx-runtime` or `@travetto/compiler` exporting `./tsconfig.trv.json`) keep those explicit subpaths above the wildcard entries, and `bin` entries (`trv`, `trvc`) point to plain `.js` wrappers importing `./dist/...` (or `../dist/...`).

> **Note on `bin` and `"travetto-source"`:** When publishing, we can either keep `"travetto-source"` harmlessly in `exports` (Node and standard TS ignore unknown conditions unless explicitly enabled) or strip `"travetto-source"` cleanly in the publish staging step if we want strictly minimal published `package.json` files.

---

## 5. Subsystem-by-Subsystem Migration Blueprint

### 5.1 `@travetto/transformer`

An audit of all eight AST transformers in `module/*/support/transformer.*.ts` (`concrete-type`, `console-log`, `debug-method`, `dynamic-import`, `function-metadata`, `rewrite-path-import`, `schema`, `assert`) shows that **none require consumer-specific whole-program context to transform library code**. Each operates solely on the current file plus `ts.TypeChecker` metadata from imported types.

Required changes:

1. **Map `.d.ts` paths back to package imports ([`SimpleResolver.getFileImport`](../../../module/transformer/src/resolver/service.ts#L39-L54)):**
   - Currently `getFileImport` strips `/^.*node_modules\//` and expects `.ts`/`.js` paths matching `ManifestIndex`.
   - When `ts.TypeChecker` resolves an external symbol to `.../node_modules/@travetto/schema/dist/src/decorator.d.ts` (or `.../module/schema/dist/src/decorator.d.ts`), `SimpleResolver` must map `<module.outputPath>/<rel>.d.ts` back to `@travetto/schema/src/decorator.ts` (and `.js` for runtime emission).
2. **Allow runtime imports from external `.d.ts` symbols ([`ImportManager.importFile`](../../../module/transformer/src/importer.ts#L116-L142)):**
   - `importFile` currently guards with `!D_OR_D_TS_EXT_REGEX.test(file)` to avoid emitting runtime imports to pure ambient `.d.ts` files (like `@types/node`).
   - Once `getFileImportName` translates compiled `@travetto/*` `.d.ts` paths back to canonical `@travetto/<pkg>/<file>.js` runtime specifiers, non-ambient Travetto module types will import cleanly while true `@types/*` ambient declarations remain skipped.
3. **Verify `@concrete` JSDoc resolution across `.d.ts` ([`TypeBuilder.concrete`](../../../module/transformer/src/resolver/builder.ts#L474-L510)):**
   - [`tsconfig.trv.json`](../../../module/compiler/tsconfig.trv.json#L20) sets `"removeComments": false`, so `/** @concrete */` JSDoc comments survive into emitted `.d.ts` files.
   - Verify that `TypeBuilder.concrete.build` resolves `rawSourceFile` (the `.d.ts` file) through `resolver.getFileImportName` to the matching `.js` module exporting `<Name>$Concrete`.
4. **Load compiled transformers ([`TransformerManager.create`](../../../module/transformer/src/manager.ts#L20-L44)):**
   - Import transformers via `pathToFileURL(entry.outputFile).href` (the compiled `.js` file under `<pkg>/dist/`) rather than relying on bare `import(entry.import)` through `.trv/output` or TS-stripping hooks.

### 5.2 `@travetto/manifest`

1. **Keep PR #599's resolution hygiene & duplicate protection:**
   - Adopt module-relative resolution in `PackageUtil` ([package.ts](../../../module/manifest/src/package.ts#L21-L62)) and [`PackageModuleVisitor`](../../../module/manifest/src/dependencies.ts#L189-L194), `fs.realpathSync` canonicalization, `DuplicatePackageError` for conflicting Travetto package installations, `pnpm-workspace.yaml` detection, and multi-root `.bin` resolution (`resolvePackageCommand` in [manifest-index.ts](../../../module/manifest/src/manifest-index.ts#L352-L354)).
2. **Per-package `outputFolder` semantics ([manifest.ts](../../../module/manifest/src/types/manifest.ts#L24-L63), [manifest-index.ts](../../../module/manifest/src/manifest-index.ts#L58-L134)):**
   - Replace `.trv/output/node_modules/<pkg>` assumptions with each module's own resolved package root + `dist/` (for example, `outputPath = path.resolve(module.sourcePath, 'dist')`, or configurable `distFolder`).
   - [`ManifestModuleUtil.#scanFolder`](../../../module/manifest/src/module.ts#L85-L140) excludes `dist` (and `.trv`) so compiled outputs are never scanned as inputs.
3. **Static `trv-manifest.json` for installed Travetto packages:**
   - In [`ManifestModuleUtil.describeModule`](../../../module/manifest/src/module.ts#L251-L267), if `!module.workspace` and `<sourcePath>/trv-manifest.json` exists, read the pre-computed `files` and `roles` directly instead of recursively walking `node_modules/@travetto/*`.
   - For external/production `manifest.json`, record relative paths or package names cleanly so [`ManifestUtil.createProductionManifest`](../../../module/manifest/src/util.ts#L38-L59) remains portable.
4. **Workspace-only delta checks ([`ManifestDeltaUtil`](../../../module/manifest/src/delta.ts#L39-L112)):**
   - Skip `!module.workspace` modules in `produceDelta`—installed `.js`/`.d.ts` dependencies are already built.
   - Check workspace module `.ts`/`.js` files directly against `<sourcePath>/dist/<file>.js` and `<sourcePath>/dist/<file>.d.ts`.
5. **Relocate generated `manifest.json`:**
   - Store the workspace manifest at `<workspace>/.trv/manifest.json` (and per-module manifests for monorepo commands at `<workspace>/.trv/manifests/<pkg>.json` or `<module>/.trv/manifest.json`), updating `ManifestUtil.getManifestLocation` and `ManifestIndex` fallback lookup.

### 5.3 `@travetto/compiler` & `@travetto/cli`

1. **Compile workspace modules only ([`CompilerState.init`](../../../module/compiler/src/state.ts#L102-L131)):**
   - Register inputs only when `module.workspace` is true. External `@travetto/*` packages are resolved through TypeScript's standard `moduleResolution: "bundler"` reading `dist/*.d.ts`.
   - Drop `typesFolder` (`.trv/types`) and `outputFolder` (`.trv/output`) dual-tree routing ([`CompilerUtil.resolveEmittedFilePath`](../../../module/compiler/src/util.ts#L52-L76), `CompilerUtil.rewritePackageJSON`).
2. **In-place per-module emit ([`CompilerState`](../../../module/compiler/src/state.ts)):**
   - Emit `.js`, `.js.map`, `.d.ts`, and `.d.ts.map` for a file in module `M` directly to `<M.sourcePath>/dist/<relativeModuleFile>.{js,js.map,d.ts,d.ts.map}` (using a per-module `outDir` / `declarationDir` or a simple workspace-to-module-`dist` path transform in `writeFile`).
   - Because each file writes to `<M.sourcePath>/dist/` with `sourceRoot` omitted (or relative), relative `sources` in `.js.map` and `.d.ts.map` point accurately back to `../src/...`.
3. **Align cleanly with incremental `BuilderProgram` (`notes/design/2026/compiler-overhaul.md`):**
   - With `node_modules/@travetto/*` excluded from `rootNames` and each workspace module emitting deterministically to `<M.sourcePath>/dist/`, migrating `CompilerState` to `ts.createEmitAndSemanticDiagnosticsBuilderProgram` with `.tsbuildinfo` becomes straightforward.
4. **Plain Node CLI bootstrap (`bin/trvc.js`, `bin/trv.js`, `bin/trvc-target.js`):**
   - Published `@travetto/compiler` and `@travetto/cli` bin scripts import `../dist/...js` directly under plain Node—zero [`hook.js`](../../../module/compiler/bin/hook.js) loader hooks in consumer projects.
   - Inside the Travetto monorepo itself (where `dist/` may not exist on a fresh clone before the first `trvc build`), `bin/trvc.js` can check if `../dist/support/invoke.js` exists and only fall back to a dev TS-strip loader when bootstrapping the monorepo from raw source.

### 5.4 `@travetto/repo` (Build & Publish Pipeline)

1. **Build before publish ([`RepoPublishCommand`](../../../module/repo/support/cli.repo_publish.ts), [`PackageManager`](../../../module/repo/support/bin/package-manager.ts)):**
   - Ensure `trvc build` runs cleanly across all workspace modules before packaging/publishing so every `module/*/dist/` is up to date.
2. **Generate `trv-manifest.json` per package:**
   - Emit `<module.sourcePath>/trv-manifest.json` (containing the module's scanned `files` index and Travetto metadata, excluding `test/` and dev-only entries) during the build/prepublish step.
3. **Validate tarball contents:**
   - `PackageManager.dryRunPackaging` (`npm pack --dry-run`) verifies that `dist/*.js`, `dist/*.d.ts`, `dist/*.map`, `trv-manifest.json`, `bin/`, and `resources/` are included while `test/`, `.trv/`, and `*.tsbuildinfo` are excluded.
   - Optionally stage or strip `"travetto-source"` from `exports` if publishing strictly runtime/types conditions.

### 5.5 Downstream Modules (`@travetto/runtime`, `@travetto/pack`, `@travetto/web-rpc`, `@travetto/doc`, `@travetto/test`)

- **`@travetto/runtime`:**
  - Update [`Runtime.importFrom`](../../../module/runtime/src/context.ts#L112-L138) to import via package specifier (`@pkg/subpath.js`) or `pathToFileURL(entry.outputFile).href` instead of assuming `.trv/output/node_modules`.
  - Include the `globalThis[Symbol.for('@travetto/runtime:instance')]` singleton guard proposed in PR #599 Part 2.2.
- **`@travetto/pack`:**
  - In [`PackOperation.bundle`](../../../module/pack/support/bin/operation.ts#L52-L102) and [`config.ts`](../../../module/pack/support/rollup/config.ts#L11-L47), invoke Rollup with `cwd = Runtime.mainSourcePath` (or `Runtime.workspace.path`) and resolve `entryPoint` and `files` via `IndexedFile.outputFile` (`<module.outputPath>/<file>.js`) rather than relative `.trv/output/node_modules/` paths.
  - Because `outputPath` is inside each real package (both workspace `<pkg>/dist` and installed `node_modules/@travetto/*`), `@rollup/plugin-node-resolve` resolves nested and pnpm dependencies automatically.
- **`@travetto/web-rpc`:**
  - In [`WebRpcClientGeneratorService.#getClasses`](../../../module/web-rpc/src/service.ts#L23-L38), point generated `import type { ... }` statements to the controller's `dist/*.d.ts` (or package subpath export like `@my/api/src/controller.js`) instead of `${typesFolder}/node_modules/...`.
- **`@travetto/doc`:**
  - [`DocFileUtil.readSource`](../../../module/doc/src/util/file.ts#L42-L88) already reads from `RuntimeIndex.getSourceFile(...)` / `Runtime.getSourceFile(...)`; as long as `src/` is included in published tarballs (or `sourceFile` resolves cleanly relative to the package root), doc generation and snippet extraction continue working unchanged.
- **`@travetto/test`:**
  - [`buildStandardTestManager`](../../../module/test/src/worker/standard.ts#L22-L30) forks `RuntimeIndex.resolveFileImport('@travetto/cli/support/entry.trv.ts')` directly—under in-place `dist/`, that resolves straight to `@travetto/cli/dist/support/entry.trv.js`, which plain `node` executes natively with zero flags or symlinks.

---

## 6. Trade-Offs, Risks & Mitigations

| Risk / Trade-Off                                            | Detail                                                                                                                                                                                                                                                                     | Mitigation                                                                                                                                                                                                                                                                                                               |
| :---------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Transformer / Runtime ABI coupling**                      | Today, consumers compile `@travetto/*` with their local `@travetto/transformer`, guaranteeing identical emitted metadata. With pre-compiled packages, `@travetto/schema@8.x` emitted code must remain compatible with `@travetto/runtime@8.x` across patch/minor versions. | Treat emitted AST metadata formats (`FunctionMetadataTag`, `$Concrete`, `@Schema` registration calls) as a strict semver-stable ABI within a major version, backed by transformer-to-runtime contract tests.                                                                                                             |
| **Consumer hackability & debugging ("removing the magic")** | Developers cannot edit a `.ts` file inside `node_modules/@travetto/*` and have `trvc` automatically re-transform `@Schema` or `@concrete` definitions.                                                                                                                     | Keep `src/` + `sourceMap` + `declarationMap` in published tarballs so IDE Go-to-Definition and stack traces land on exact `.ts` lines. Note that for quick `console.log` / breakpoint tweaks in `node_modules/@travetto/*`, editing `dist/*.js` is actually faster (effective immediately without `trvc clean`/restart). |
| **Tarball size**                                            | Shipping both `dist/` (JS + maps + `.d.ts` + `.d.ts.map`) and `src/` increases npm package size.                                                                                                                                                                           | Travetto packages are small and modular; benchmark unpacked size across `module/*` first. If needed, `inlineSources: true` in sourcemaps allows dropping `src/` later (except raw template files such as `module/web-rpc/support/client/rpc*.ts`).                                                                       |
| **Monorepo self-hosting bootstrap**                         | On a fresh `git clone` of `travetto`, `module/*/dist/` is gitignored and does not exist yet, so `trvc` cannot boot solely from `dist/`.                                                                                                                                    | Provide a small bootstrap entry (or fallback in `bin/trvc.js` when `../dist/` is missing) using Node's native `module.stripTypeScriptTypes` to compile workspace `dist/` on first run, then hand off to compiled `dist/`.                                                                                                |
| **Third-party Travetto ecosystem packages**                 | Community `@travetto`-tagged packages (`pkg.travetto`) would need to follow the new compiled publishing layout.                                                                                                                                                            | Provide a `trv pack:lib` / `trv build --package` command and emit a clear diagnostic at manifest build time if a `"travetto"` dependency declares a `.ts` `main` without compiled `dist/`.                                                                                                                               |
| **Pollution of consumer app root with `dist/`**             | Single-package consumer apps might prefer not to see a top-level `dist/` folder next to `src/` during dev watch.                                                                                                                                                           | Either standardize on `<app>/dist/` (matching standard TypeScript / npm projects) or keep single-package workspace output configurable via `build.distFolder` (e.g., `dist` vs `.trv/dist`).                                                                                                                             |

---

## 7. Suggested Implementation Phases

1. **Phase 0 — Prerequisite Resolution & Duplicate Hygiene (from PR #599 Part 1.2 + Part 2):**
   - Fix module-relative resolution in `PackageUtil` and `PackageModuleVisitor`, resolve phantom `package.json` dependencies, add multi-root `resolvePackageCommand`, add `DuplicatePackageError`, and add the `@travetto/runtime` singleton guard. These are safe, high-value improvements regardless of output layout.
2. **Phase 1 — Transformer `.d.ts` Readiness (`@travetto/transformer`):**
   - Teach `SimpleResolver` and `ImportManager` to map compiled `.d.ts` symbols under `<pkg>/dist/` back to canonical `<pkg>/<subpath>.js` runtime imports.
   - Add unit tests verifying `@Schema`, `@concrete`, and `FunctionMetadata` transform accurately when referencing external `.d.ts` declarations rather than raw `.ts` sources.
3. **Phase 2 — In-Place `dist/` Emit & Package `exports` (`@travetto/manifest`, `@travetto/compiler`, `@travetto/pack`, `@travetto/web-rpc`):**
   - Add standard `exports` (with `"travetto-source"` condition for monorepo `tsconfig.json`) across `module/*/package.json`.
   - Switch `CompilerState` to emit `.js`, `.js.map`, `.d.ts`, and `.d.ts.map` into `<module.sourcePath>/dist/`, remove `.trv/types/` dual-writing, and update `@travetto/pack`, `@travetto/web-rpc`, `@travetto/runtime`, and `@travetto/test` to consume per-package `dist/`.
   - Add monorepo bootstrap fallback for fresh clones without `dist/`.
4. **Phase 3 — Workspace-Only Compilation, Static Package Manifests & `@travetto/repo`:**
   - Generate `trv-manifest.json` during build/publish; update `ManifestModuleUtil.describeModule`, `ManifestDeltaUtil`, and `CompilerState.init` to compile workspace modules only.
   - Update `RepoPublishCommand` / `PackageManager` to build, verify tarballs, and publish compiled packages.
   - Validate end-to-end consumer workflows (dev watch, `trv test`, `trv pack`, `web-rpc` client generation) under npm (hoisted and `--install-strategy=nested`), Yarn, pnpm, and Bun.
5. **Phase 4 — Cleanup & Supersede Symlink Proposals:**
   - Remove dev-time `CompilerUtil.rewritePackageJSON` and `.trv/output/node_modules/` scaffolding, drop consumer `hook.js`, flip `pnpm` to `active: true` in [`package.ts`](../../../module/manifest/src/types/package.ts#L9), and close/supersede PR #597 and PR #599 Part 1.1.

---

## 8. Open Design Questions

1. **Per-package output folder (`dist/` vs. `.trv/dist/`):** Should compiled module output live at `<pkg>/dist/` (standard TypeScript/npm convention, already in `.gitignore`) or `<pkg>/.trv/dist/` (avoids colliding with any user-owned `dist/` folder, though npm ignores dotfiles unless explicitly listed in `"files"`)?
2. **Shipping `src/` in published tarballs:** Should `@travetto/*` packages include `src/` + `support/` alongside `dist/` for `declarationMap` Go-to-Definition and `@travetto/doc`, or rely on `inlineSources: true` in sourcemaps and only ship raw `.ts` where explicitly required (such as `module/web-rpc/support/client/rpc*.ts`)?
3. **`package.json` `exports` handling at publish time:** Keep `"travetto-source"` in published `package.json` `exports` (ignored by Node/standard TS), or strip dev-only conditions in a staging directory during `trv repo:publish`?
4. **Static package manifest format:** Store pre-built package file/role metadata in a standalone `trv-manifest.json` file, or embed it under `package.json#travetto` during publish?
5. **Consumer app output location:** Should a single-package consumer app also compile into `<app>/dist/` for complete uniformity, or keep `<app>/.trv/dist/` so the consumer's project root stays clean?
