# Standard `tsc`-Mirrored `.trv/tsc-workspace` Layout via Workspace Symlinks (Symlink Hybrid)

> **Branch:** `feat/output-layout-symlink-hybrid` (based on `main`)
> **Scope:** Architectural design and implementation for aligning `tsc --rootDir <workspace> --outDir .trv/tsc-workspace` emit with Travetto's `.trv/output/node_modules/<package>` runtime tree, using a dedicated `.trv/tsc-workspace` symlink tree plus a `tsconfig` `noEmit` guardrail so compiled code runs directly under plain `node` with zero loader hooks or flags.

---

## 1. Problem Statement & Why `.trv/tsc-workspace` Wins

Travetto writes compiled JavaScript, declarations, source maps, rewritten `package.json` files, and `manifest.json` files into `.trv/output/node_modules/<package-name>` (and external declarations into `.trv/types/node_modules/<package-name>`).

### Why `.trv/output/node_modules` Exists

This layout performs six jobs natively via Node.js's `node_modules` directory-walking algorithm:

1. **Shadowing raw `.ts` packages with compiled `.js`:** Published `@travetto/*` packages ship raw TypeScript (`"main": "__index__.ts"`), and monorepo dependencies under `<workspace>/node_modules/@travetto/*` symlink to source folders (`module/*`). Writing compiled output plus rewritten `package.json` (`"main": "__index__.js"`, `"type": "module"`) under `.trv/output/node_modules/<pkg>` lets Node's ESM resolver load compiled Travetto modules first and fall through to `<workspace>/node_modules` for third-party dependencies.
2. **Resolving bare package and self-package specifiers:** `@travetto/transformer` emits bare package specifiers and `Runtime.importFrom()` resolves package specifiers via `node_modules/`.
3. **Zero-flag child process execution:** `fork(RuntimeIndex.resolveFileImport('@travetto/cli/support/entry.trv.ts'), ...)` in [`module/test/src/worker/standard.ts`](../../../module/test/src/worker/standard.ts#L22-L30) spawns plain `node` children without loader hooks.
4. **Rollup bundling (`@travetto/pack`):** Rollup runs with `cwd = RuntimeIndex.outputRoot` so `@rollup/plugin-node-resolve` inherits the same `node_modules` resolution.
5. **External `.d.ts` resolution (`@travetto/web-rpc`):** `.trv/types/node_modules/<pkg>` resolves `@travetto/*` imports inside generated controller `.d.ts` files.
6. **Per-module `manifest.json` isolation:** Dependent manifests live at `.trv/output/node_modules/<pkg>/manifest.json`.

### Why a Separate `.trv/tsc-workspace` Symlink Tree Beats Modifying `.trv/output/`

Putting `tsc`-mirrored symlinks directly inside `.trv/output/` runs into two structural issues:

- Symlinking `.trv/output` (or `.trv/output/node_modules/<root>`) to `.trv/output` creates a circular directory loop (`node_modules/<root>/node_modules/<root>/...`).
- Depth-0 root files (`__index__.ts`, `DOC.tsx`) have no subdirectory to symlink and would emit into `.trv/output/` instead of `.trv/output/node_modules/<root>/`.

Using a separate `tscWorkspace` (`.trv/tsc-workspace`, added to `ManifestContext['build']`) solves both cleanly:

- **Zero runtime/tooling churn:** `.trv/output/node_modules/<pkg>` and `.trv/types/node_modules/<pkg>` remain the real compiled folders unchanged — `@travetto/manifest`, `@travetto/transformer`, `@travetto/runtime`, `@travetto/pack`, `@travetto/web-rpc`, `oxlint.config.ts`, and `oxfmt.config.ts` require no output-path changes.
- **Zero cycles:** `.trv/tsc-workspace` symlinks directly to `.trv/output/node_modules/<root-pkg>`, and every child symlink inside it (`module/*`, `related/*`, `node_modules/@travetto/*`) points to a _sibling_ package directory under `.trv/output/node_modules/`.
- **Root depth-0 files handled natively:** `__index__.ts`, `DOC.tsx`, `src/*`, `test/*`, etc. in the root module emit directly through `.trv/tsc-workspace` into `.trv/output/node_modules/<root-pkg>/`.

---

## 2. Target Directory Layout & Resolution Rules

### Core `tscWorkspace` & Symlink Rules

1. **Manifest context (`ManifestContext['build'].tscWorkspace`):**
   - Defaults to `.trv/tsc-workspace` in [`module/manifest/src/context.ts`](../../../module/manifest/src/context.ts#L78-L84) and typed in [`module/manifest/src/types/context.ts`](../../../module/manifest/src/types/context.ts#L19-L25).
   - Excluded from `ManifestModuleUtil.#scanFolder` ([`module/manifest/src/module.ts`](../../../module/manifest/src/module.ts#L92-L98)), cleared in `CompilerUtil.clearCaches` ([`module/compiler/src/util.ts`](../../../module/compiler/src/util.ts#L57-L75)), and ignored/watched in `CompilerWatcher` ([`module/compiler/src/watch.ts`](../../../module/compiler/src/watch.ts#L63-L190)).
   - `ManifestDeltaUtil.#deltaModules` checks `typesFolder` for `type === 'typings'` entries so hand-written `.d.ts` files written only to `.trv/types/` match on restart.
2. **Single `.trv/tsc-workspace` root with `js` and `types` symlinks (`.trv/tsc-workspace/js`, `.trv/tsc-workspace/types`):**
   - `.trv/tsc-workspace` is a real directory acting as the single `tsc` root for both `outDir` (`.trv/tsc-workspace/js`) and `declarationDir` (`.trv/tsc-workspace/types`).
   - `.trv/tsc-workspace/js` points to `.trv/output/node_modules/<root-pkg>` and `.trv/tsc-workspace/types` points to `.trv/types/node_modules/<root-pkg>` (`../output/node_modules/@travetto/mono-repo` and `../types/node_modules/@travetto/mono-repo` in monorepo, `../output/node_modules/my-app` and `../types/node_modules/my-app` in single-package apps).
   - If a manifest has no root module, `.trv/tsc-workspace/js` and `.trv/tsc-workspace/types` are created as regular directories.
3. **Child module symlinks (computed against the physical `linkBaseDirectory`):**
   - Each non-root module with a relative `sourceFolder` receives a symlink at `<linkBaseDirectory>/<module.sourceFolder>` pointing to `<targetRootDirectory>/<module.outputFolder>` (skipped if `linkPath === targetDirectory` or `sourceFolder` is absolute).
   - Because child symlinks live physically inside `<outputDirectory>/<root-pkg>/` (or `<typesDirectory>/<root-pkg>/`), relative symlink targets on POSIX are computed from `path.dirname(linkPath)` to `targetDirectory` so the OS kernel resolves `.trv/tsc-workspace/js/<sourceFolder>` cleanly to `.trv/output/node_modules/<pkg>` (and `.trv/tsc-workspace/types/<sourceFolder>` to `.trv/types/node_modules/<pkg>`).
   - On Windows (`process.platform === 'win32'`), `'junction'` symlinks with native absolute targets (`path.toNative(...)`) are created.
4. **Stale symlink pruning:**
   - `WorkspaceLinkUtil.pruneStaleSymlinks` removes only unreferenced symlinks and empty parent directories that had a stale symlink pruned inside them — never real files or non-empty directories (such as real root module outputs or external dependencies).

### Disk Layout

#### Monorepo (`@travetto/mono-repo`)

```text
.trv/
├── output/
│   └── node_modules/
│       └── @travetto/
│           ├── mono-repo/                   # REAL folder (manifest.json, package.json, DOC.js, ...)
│           │   ├── module/
│           │   │   ├── manifest -> ../../manifest
│           │   │   └── runtime  -> ../../runtime
│           │   └── related/
│           │       └── todo-app -> ../../todo-app
│           ├── manifest/                    # REAL folder (package.json, manifest.json, __index__.js, src/...)
│           ├── runtime/                     # REAL folder (package.json, manifest.json, __index__.js, src/...)
│           └── todo-app/                    # REAL folder
├── tsc-workspace/
│   ├── js    -> ../output/node_modules/@travetto/mono-repo   # tsc outDir
│   └── types -> ../types/node_modules/@travetto/mono-repo    # tsc declarationDir
└── types/
    └── node_modules/
        └── @travetto/...                    # External .d.ts files (web-rpc)
```

#### Single-Package Consumer Application (`my-app`)

```text
.trv/
├── output/
│   └── node_modules/
│       ├── my-app/                          # REAL folder (package.json, manifest.json, __index__.js, src/...)
│       │   └── node_modules/
│       │       └── @travetto/
│       │           ├── manifest -> ../../../@travetto/manifest
│       │           └── runtime  -> ../../../@travetto/runtime
│       └── @travetto/
│           ├── manifest/                    # REAL folder (external raw-.ts dep)
│           └── runtime/                     # REAL folder (external raw-.ts dep)
├── tsc-workspace/
│   ├── js    -> ../output/node_modules/my-app # tsc outDir
│   └── types -> ../types/node_modules/my-app  # tsc declarationDir
└── types/
    └── node_modules/...
```

### End-to-End Resolution Flow

```mermaid
flowchart LR
    subgraph Compile["Compilation (trvc / @travetto/compiler)"]
        CFG["tsconfig.json (noEmit: true) -> CompilerState overrides noEmit: false"] --> TSC["TypeScript Emit (rootDir: workspace, outDir: .trv/tsc-workspace/js, declarationDir: .trv/tsc-workspace/types)"]
        SYNC["WorkspaceLinkUtil.syncWorkspaceOutputs"] -->|"Links root & modules"| SYM[".trv/tsc-workspace/{js,types} -> ../{output,types}/node_modules/@root"]
        TSC -->|"Writes through symlinks"| OUT[".trv/{output,types}/node_modules/@pkg/..."]
    end

    subgraph Runtime["Execution (Plain node / fork / Rollup / oxlint)"]
        ENTRY["node .trv/tsc-workspace/js/module/cli/support/entry.trv.js --help"] -->|"Resolves realpath"| CANON[".trv/output/node_modules/@travetto/cli/..."]
        CANON -->|"ManifestIndex fallback via getManifestContext()"| MAN[".trv/output/node_modules/@travetto/mono-repo/manifest.json"]
        CANON -->|"import '@travetto/manifest'"| WALK["Node ESM upward node_modules walk -> .trv/output/node_modules/"]
    end
```

---

## 3. `tsconfig.json` `noEmit` Guardrail & Zero-Flag Execution

1. **Base config keeps `"noEmit": true`:** [`module/compiler/tsconfig.trv.json`](../../../module/compiler/tsconfig.trv.json#L23-L24) retains `"noEmit": true`, so accidental direct `npx tsc` performs type-checking only and emits zero files.
2. **Compiler explicitly overrides `noEmit: false`, `outDir`, and `declarationDir`:** [`CompilerState.#initCompilerOptions()`](../../../module/compiler/src/state.ts#L88-L112) overrides `noEmit: false`, `sourceRoot`, `rootDir`, `outDir: WorkspaceLinkUtil.getOutputDirectory(this.#tscWorkspacePath)`, and `declarationDir: WorkspaceLinkUtil.getTypesDirectory(this.#tscWorkspacePath)`.
3. **Direct `tscWorkspacePath` emit:** [`CompilerState.compileSourceFile()`](../../../module/compiler/src/state.ts#L305-L355) writes `tsc`-emitted `.js`/`.js.map` files directly to `fileName` under `.trv/tsc-workspace/js` and `.d.ts`/`.d.ts.map` files directly to `fileName` under `.trv/tsc-workspace/types`, eliminating custom typings routing and dual-writing.
4. **Zero-flag `ManifestIndex` resolution:** [`ManifestIndex`](../../../module/manifest/src/manifest-index.ts#L28-L45) falls back to `ManifestUtil.getManifestLocation(getManifestContext(), context.main.name)` when `TRV_MANIFEST` is unset and no adjacent `manifest.json` exists, and [`getManifestContext`](../../../module/manifest/src/context.ts#L95-L100) normalizes `main.folder` to `''` when `modulePkg.path === workspace.path`.

---

## 4. Implementation & Verification Summary

### Implemented Files

- [`module/manifest/src/types/context.ts`](../../../module/manifest/src/types/context.ts) — `tscWorkspace` field on `ManifestContext['build']`.
- [`module/manifest/src/context.ts`](../../../module/manifest/src/context.ts) — default `tscWorkspace: '.trv/tsc-workspace'` and `main.folder` root fix.
- [`module/manifest/src/module.ts`](../../../module/manifest/src/module.ts) & [`module/manifest/src/delta.ts`](../../../module/manifest/src/delta.ts) — exclude `tscWorkspace` in `ManifestModuleUtil.#scanFolder` and check `typesFolder` for `typings` entries in `ManifestDeltaUtil.#deltaModules`.
- [`module/manifest/src/manifest-index.ts`](../../../module/manifest/src/manifest-index.ts) — `getManifestContext()` fallback in `ManifestIndex` constructor.
- [`module/compiler/src/workspace-links.ts`](../../../module/compiler/src/workspace-links.ts) — standalone `WorkspaceLinkUtil` (exported from [`module/compiler/__index__.ts`](../../../module/compiler/__index__.ts)).
- [`module/compiler/src/state.ts`](../../../module/compiler/src/state.ts) & [`module/compiler/src/util.ts`](../../../module/compiler/src/util.ts) — `#tscWorkspacePath`, `outDir` (`.trv/tsc-workspace/js`) & `declarationDir` (`.trv/tsc-workspace/types`) overrides, direct emit, `syncWorkspaceOutputs()`, and removal of custom typings routing (`#getTypingsLocation`, `resolveEmittedFilePath`, `isExternalTypings`, `#outputToEntry`, `is not under 'rootDir'` suppression).
- [`module/compiler/src/compiler.ts`](../../../module/compiler/src/compiler.ts), [`module/compiler/src/types.ts`](../../../module/compiler/src/types.ts), [`module/compiler/src/util.ts`](../../../module/compiler/src/util.ts), [`module/compiler/src/watch.ts`](../../../module/compiler/src/watch.ts) — sync on startup, cache clearing, and watcher ignore/tool-folder tracking.
- [`module/compiler/test/workspace-links.ts`](../../../module/compiler/test/workspace-links.ts), [`module/compiler/test/state.ts`](../../../module/compiler/test/state.ts), [`module/compiler/test/server.ts`](../../../module/compiler/test/server.ts), [`module/test/test/duration.ts`](../../../module/test/test/duration.ts), [`module/test/test/impact.ts`](../../../module/test/test/impact.ts) — unit tests and `tscWorkspace` fixtures.
