# Removing Hoisting Dependencies & Detecting Duplicate Travetto Packages

> **Builds on:** PR #597 (`feat/output-layout-symlink-hybrid` — `.trv/tsc-workspace` & `WorkspaceLinkUtil`, see `notes/design/2026/output-layout-symlink-hybrid.md`)

## Motivation & Goal

When installing dependencies in a monorepo (or consumer workspace), npm/yarn can create nested `node_modules` folders underneath individual modules, and stricter package managers such as pnpm and Bun avoid root hoisting by design. Today, Travetto relies on root `node_modules` hoisting in several places, which causes module resolution failures whenever dependencies are not hoisted to `<workspace>/node_modules`.

At the same time, Travetto's runtime registry and metadata model cannot tolerate two versions of the same Travetto package being loaded in one application—a rare failure mode that can happen when hoisting is disabled or lockfiles drift.

This proposal outlines how to:

1. **Remove the framework's reliance on `node_modules` hoisting** so nested `node_modules`, pnpm, and Bun layouts work cleanly without noisy manual workarounds.
2. **Detect and fail fast on duplicate Travetto package installations** during manifest resolution (and guard at runtime).

---

## Why Hoisting Is Currently Required

There are **five** distinct places where the framework assumes dependencies live in `<workspace>/node_modules`:

1. **Compiled output isolation (the primary blocker):** All Travetto and workspace modules compile into `.trv/output/node_modules/<pkg>/...`. When Node.js (or Rollup during `trv pack`) resolves a third-party import from `.trv/output/node_modules/@travetto/foo/src/bar.js`, it walks up through `.trv/output/node_modules` and straight to `<workspace>/node_modules`. It never sees `<workspace>/module/foo/node_modules` (nested npm/yarn dependencies or pnpm workspace dependencies) or sibling dependencies inside pnpm's `.pnpm/<pkg>@<ver>/node_modules/`.
2. **Manifest dependency discovery resolves from CWD instead of the requiring package:** `PackageModuleVisitor.visit()` (`module/manifest/src/dependencies.ts`, lines 189–191) calls `PackageUtil.resolvePackagePath(name)` without passing the parent package's directory, so `PackageUtil.resolveImport()` (`module/manifest/src/package.ts`, lines 21–24) always resolves from `./node_modules`.
3. **Hardcoded root `node_modules/.bin` and `node_modules/` paths:**
   - `ManifestIndex.resolvePackageCommand` (`module/manifest/src/manifest-index.ts`, lines 352–354) hardcodes `<workspace>/node_modules/.bin/<command>`.
   - `LintCheckCommand` (`module/lint/support/cli.lint_check.ts`, line 39) and `LintFormatCommand` (`module/lint/support/cli.lint_format.ts`, line 40) hardcode `Runtime.workspaceRelative('node_modules', '.bin', 'oxlint' | 'oxfmt')`.
   - `getManifestContext` (`module/manifest/src/context.ts`, lines 62–67) resolves `TRV_MODULE` via `createRequire(<workspace>/node_modules)`.
   - `CompilerManager` (`module/compiler/src/server/manager.ts`, lines 32 and 66) spawns `node -e 'import("@travetto/compiler/bin/...")'` from the workspace root instead of relative paths.
   - `module/compiler/bin/trvc.js` (line 5) imports `@travetto/compiler/support/invoke.ts` by bare package name instead of `../support/invoke.ts`.
   - `TransformerManager.create` (`module/transformer/src/manager.ts`, line 28) loads transformers via `await import(entry.import)` from `@travetto/transformer`'s resolution scope instead of `entry.sourceFile`.
   - `ImportUtil.optionalResolve` (`module/transformer/src/util/import.ts`, lines 21–25) hardcodes `path.resolve('node_modules', file)` for `@`-scoped imports and omits `base`.
   - `TypeBuilder.foreign.build` (`module/transformer/src/resolver/builder.ts`, line 295) uses `source.fileName.split('node_modules/')[1]`, which breaks on nested `node_modules` or `.pnpm/.../node_modules/...` paths.
   - `module/email-inky/src/wrapper.ts` (line 15) and `DocFileUtil.readSource` (`module/doc/src/util/file.ts`, line 56) call `PackageUtil.resolveImport` without the owning module's `sourcePath`.
4. **Silent duplicate clobbering in manifest construction:** `PackageModuleVisitor.#create` (`module/manifest/src/dependencies.ts`, line 48) caches by `sourcePath` rather than `pkg.name`, and `ManifestModuleUtil.produceModules` (`module/manifest/src/module.ts`, line 273) builds `Object.fromEntries(modules.map(module => [module.name, module]))`—silently overwriting duplicates instead of raising an error.
5. **Phantom dependencies in internal `package.json` files** that rely on hoisting (for example, `@travetto/compiler` imports `typescript` in `module/compiler/src/ts-proxy.ts` line 6 without declaring it in `module/compiler/package.json`; `@travetto/cli` imports `@travetto/compiler` in `module/cli/bin/trv.js` lines 3–5 without declaring it in `module/cli/package.json`; and `@travetto/runtime` dynamically imports `@travetto/compiler` in `module/runtime/src/watch.ts` lines 87 and 132 without declaring it).

---

## Part 1: Removing the Need for Hoisting

### 1.1 Mirror Non-Travetto Module Dependencies via `WorkspaceLinkUtil` (Recommended Approach)

PR #597 introduces `WorkspaceLinkUtil` (`module/compiler/src/workspace-links.ts`), which synchronizes `.trv/tsc-workspace/{js,types}` symlinks into `.trv/{output,types}/node_modules/<pkg>` during startup, watch `package.json` updates, and manifest rebuilds. Extending `WorkspaceLinkUtil`—instead of adding a separate symlink synchronizer or requiring a Node.js runtime loader hook—lets us mirror each compiled module's **local non-Travetto dependencies** inside `.trv/output/node_modules/<module>/node_modules/` in the same pass:

1. For each module `M` in `manifest.modules` (excluding the workspace root where `sourceFolder === ''`):
   - Collect all visible **non-Travetto** package entries from:
     - `<M.sourcePath>/node_modules` (covers npm/yarn nested `node_modules` and pnpm workspace packages), and
     - any enclosing `node_modules/` directories between `M.sourcePath` and `<workspace>/node_modules` (exclusive of root `<workspace>/node_modules`, which Node already walks up to—this covers pnpm's `.pnpm/<pkg>@<ver>/node_modules/` sibling layout and nested external packages).
   - Skip dotfiles/folders (`.bin`, `.pnpm`, `.cache`) and **skip any package name present in `manifest.modules`** so imports of Travetto packages always fall through to `.trv/output/node_modules/<travetto-pkg>` (compiled JS, never uncompiled `.ts` source).
   - For each remaining package (handling scoped packages like `@scope/pkg` individually rather than symlinking an entire `@scope` folder), create or reconcile a directory symlink (`junction` on Windows via `WorkspaceLinkUtil.ensureDirectorySymlink`) at `.trv/output/node_modules/<M>/node_modules/<dep>` pointing to `fs.realpathSync(depPath)`.

#### Integration Details with PR #597 (`WorkspaceLinkUtil` & `.trv/tsc-workspace`)

1. **Unified sync & prune pass:** Combine PR #597's emit links (`.trv/tsc-workspace/{js,types}` and `<sourceFolder>` links) and PR #599's per-module non-Travetto runtime dependency links (`.trv/output/node_modules/<pkg>/node_modules/<dep>`) under a shared `expectedLinks` model. In a single-package app (`my-app`), PR #597 already places `@travetto/*` symlinks inside `.trv/output/node_modules/my-app/node_modules/`, so sharing `expectedLinks` prevents `WorkspaceLinkUtil.pruneStaleSymlinks` from deleting non-Travetto runtime symlinks (or vice versa) when `package.json` or lockfiles change (`CONFIGURATION_FILE_PATTERN` in `module/compiler/src/watch.ts`, lines 33–34).
2. **Shallowest-first `sourceFolder` ordering:** `WorkspaceLinkUtil.#syncDirectoryTree` currently iterates `Object.values(manifest.modules)` in module-name order. Sorting `sourceFolder` links shallowest-first ensures parent workspace module symlinks (e.g., `module/foo`) are created before any nested module paths (e.g., `module/foo/node_modules/@travetto/bar`), preventing `fs.rm` in `ensureDirectorySymlink` from wiping out previously created nested links.
3. **Explicit per-module `node_modules` pruning:** Because `WorkspaceLinkUtil.#pruneDirectory` uses `fs.lstat` and stops at directory symlinks, pruning only the root `linkBaseDirectory` will not traverse into symlinked child modules. `WorkspaceLinkUtil` should explicitly prune `<outputDirectory>/<module.outputFolder>/node_modules` for every compiled module against the combined `expectedLinks` set.
4. **External & pnpm path alignment:**
   - PR #597's `#resolveExternalOutputFile` and `isExternalSource` in `CompilerState` (`module/compiler/src/state.ts`) already redirect emit for modules whose `sourceFolder` lies outside `workspace.path`, which directly supports `realpathSync`-canonicalized external dependencies (e.g., `file:` dependencies or external store paths).
   - For in-workspace pnpm layouts (`node_modules/.pnpm/<pkg>@<ver>/node_modules/<pkg>`), PR #597's `<linkBaseDirectory>/<sourceFolder>` links naturally mirror `.trv/tsc-workspace/js/node_modules/.pnpm/...`, so `tsc` emits directly into `.trv/output/node_modules/<pkg>`.
   - If `.d.ts` re-exports (e.g., `@travetto/web-rpc`) need non-hoisted third-party types, the same `WorkspaceLinkUtil` pass can optionally mirror non-Travetto dependency symlinks into `.trv/types/node_modules/<pkg>/node_modules/` as well.

#### Why symlinks in `.trv/output` are preferable to a Node `module.registerHooks` runtime resolver

- **Zero runtime entry-point coupling:** Works automatically for `trv`, `trvc`, forked `trv test` workers (`module/test/src/worker/standard.ts`, line 23), direct `node .trv/output/...` and `node .trv/tsc-workspace/js/...` runs, and IDE debuggers without needing `NODE_OPTIONS` hook injection.
- **Rollup / `trv pack` works out of the box:** `@rollup/plugin-node-resolve` (`module/pack/support/rollup/build.ts`, line 25) does not run Node ESM hooks, but it follows standard `node_modules` resolution on disk—so bundling non-hoisted and pnpm packages works with zero Rollup changes.
- **Exact Node.js semantics:** Because Node keys ESM/CJS caches by `realpath`, two modules linking to the same third-party package share one instance, while two modules with legitimately different nested versions (for example, `debug@4.3` vs `debug@4.4`) each receive their declared version.
- **Already ignored by manifest scanning:** `ManifestModuleUtil.#scanFolder` (`module/manifest/src/module.ts`, line 117, `sub === 'node_modules'`) and `CompilerWatcher.#getWatchIgnores` (`module/compiler/src/watch.ts`, line 65, `'**/node_modules'`) already skip `node_modules`, so delta detection and file watching are unaffected.
- **Minimal cost:** Under npm/yarn when most dependencies are hoisted, almost no symlinks are created (only for modules that actually have nested `node_modules`). Under pnpm, only direct non-Travetto dependencies are linked and reconciled incrementally via `readlink`.

> **Scope note:** This covers npm (nested `node_modules`), Yarn Classic / Berry (`nodeLinker: node-modules`), pnpm (strict `.pnpm` store), and Bun. Yarn Berry PnP (`.pnp.cjs` with no `node_modules` on disk) is intentionally out of scope.

### 1.2 Fix Resolution Root & Hardcoded Paths Across Modules

| Area | File(s) | Change |
| :--- | :--- | :--- |
| **Manifest package resolution** | `module/manifest/src/package.ts` (lines 21–62) | Use `createRequire(path.resolve(root ?? '.', 'package.json'))` (file path, not `node_modules` directory); fix line 54 fallback to return `path.dirname(pkg)` instead of `pkg`; add `fs.realpathSync` canonicalization option. |
| **Manifest dependency walk** | `module/manifest/src/dependencies.ts` (line 190) | Pass `PackageUtil.getPackagePath(pkg)` as `root` to `PackageUtil.resolvePackagePath(name, root)`. |
| **Manifest context & pnpm workspaces** | `module/manifest/src/context.ts` (lines 50–76), `module/manifest/src/package.ts` (lines 100–134), `module/manifest/src/types/package.ts` (lines 6–14) | Detect `mono` from either `pkg.workspaces` or workspace files (`pnpm-workspace.yaml`); resolve `TRV_MODULE` via workspace entries rather than root `node_modules`; filter root out of `pnpm ls -r --depth -1 --json` output; enable `pnpm` (`active: true`) when ready. |
| **Package binary lookup (`.bin`)** | `module/manifest/src/manifest-index.ts` (lines 352–354), `module/lint/support/cli.lint_check.ts` (line 39), `module/lint/support/cli.lint_format.ts` (line 40), `module/pack/support/bin/operation.ts` (line 58) | Update `resolvePackageCommand(command, ownerModule?)` to: (1) check manifest modules' own `package.json#bin` directly (eliminates `.bin` lookup for `trv`/`trvc`), then (2) search `<root>/node_modules/.bin/<command>` across `[ownerModule.sourcePath, mainModule.sourcePath, workspace.path]`. Migrate `oxlint`/`oxfmt` (`@travetto/lint`) and `rollup` (`@travetto/pack`) to pass their owning module. |
| **Compiler self-invocation** | `module/compiler/src/server/manager.ts` (lines 32 and 66), `module/compiler/bin/trvc.js` (line 5) | Spawn `fileURLToPath(new URL('../../bin/trvc-target.js', import.meta.url))` and `../../bin/trvc.js` directly instead of `-e 'import("@travetto/compiler/...")'`; use `../support/invoke.ts` in `trvc.js`. |
| **Transformer loading & resolution** | `module/transformer/src/manager.ts` (line 28), `module/transformer/src/util/import.ts` (lines 21–25), `module/transformer/src/resolver/builder.ts` (line 295) | Load transformers via `pathToFileURL(entry.sourceFile).href`; pass `base` to `PackageUtil.resolveImport` and remove the hardcoded `path.resolve('node_modules', file)` branch; change `.split('node_modules/')[1]` to `.split('node_modules/').pop()!`. |
| **Misc. module-relative lookups** | `module/email-inky/src/wrapper.ts` (line 15), `module/doc/src/util/file.ts` (line 56), `module/doc/src/util/run.ts` (line 52) | Pass owning module `sourcePath` (or `Runtime.mainSourcePath` before `Runtime.workspace.path`) to `PackageUtil.resolveImport` / `resolvePackagePath`. |
| **Phantom dependencies** | `module/*/package.json` | Declare missing direct/peer dependencies (for example, `typescript` in `module/compiler/package.json`, `@travetto/compiler` as a peer/direct dependency of `module/cli/package.json` and optional peer of `module/runtime/package.json`). Run a one-time audit across all modules to catch any remaining undeclared imports. |

---

## Part 2: Preventing Duplicate Travetto Packages

Because `PackageModuleVisitor` walks the full Travetto dependency graph every time a manifest is built (`trvc start`, `trvc build`, `trvc manifest`, and every `package.json`/lockfile watch reset), it is the ideal enforcement point—completely package-manager-agnostic and aware of both `@travetto/*` and third-party packages with `"travetto"` metadata.

### 2.1 Graph-Time Validation in `PackageModuleVisitor` (`module/manifest/src/dependencies.ts`)

1. **Canonicalize paths:** Resolve every package path with `fs.realpathSync` so symlinks pointing to the same physical package (common in pnpm and workspaces) collapse cleanly to one entry.
2. **Track installations by package name:** Maintain a map `pkgName -> Map<canonicalPath, { version, workspace, requirers: { from, range }[] }>` as edges are walked.
   - **Important:** Do *not* short-circuit workspace dependencies via `#workspaceModules` during edge resolution. Always resolve from the requiring package's directory so that if a workspace package has a stale semver range causing npm/pnpm to install a registry copy into `module/a/node_modules/@travetto/foo`, both `module/foo` and `module/a/node_modules/@travetto/foo` are discovered and flagged as a conflict.
   - Also perform best-effort resolution of `peerDependencies` and `optionalDependencies` on Travetto nodes (ignoring missing optional/unmet peers) purely for conflict tracking, so peer-dependency splits are caught as well.
3. **Collect all conflicts and fail fast with an actionable error:**
   - Before `#complete()`, inspect every Travetto package (`workspace || pkg.travetto`) with `installations.size > 1`:
     - **Different versions** (e.g., `8.1.0` vs `8.0.5`) → **always error**.
     - **Workspace source + `node_modules` copy** (even if versions match) → **always error**.
     - **Same version at two different `.pnpm` peer-set paths** → recommend **erroring by default** (see Open Questions below).
   - Throw a structured `DuplicatePackageError` listing *every* conflicting package, all versions/paths, and the exact parent packages and version ranges that caused each installation:

     ```text
     Duplicate Travetto packages detected (only one version per package is supported):

     @travetto/runtime:
       - 8.1.0 (module/runtime)
         required by: @travetto/web (^8.1.0), @travetto/di (^8.1.0)
       - 8.0.5 (module/auth/node_modules/@travetto/runtime)
         required by: @travetto/auth (^8.0.0)
     ```

   - Because `Compiler.main()` (`module/compiler/src/compiler.ts`, lines 32–40) calls `ManifestUtil.buildManifest(ctx)` at startup, the compiler immediately enters `compile-failed` with this diagnostic and refuses to emit broken output.

### 2.2 Runtime Defense-in-Depth Guard

Add a lightweight singleton check in `@travetto/runtime` (e.g., in `module/runtime/src/context.ts` or `module/runtime/src/manifest-index.ts`):

- Store `{ version, url: import.meta.url }` on `globalThis[Symbol.for('@travetto/runtime:instance')]`.
- If a second copy of `@travetto/runtime` is ever loaded in the same process (for example, via a misconfigured `NODE_PATH` or an external script bypassing `trvc`), throw immediately with both paths and versions.

---

## Suggested Implementation Phases

1. **Phase 1 — Manifest resolution & duplicate detection (`@travetto/manifest`):**
   - Fix `PackageUtil.resolveImport` / `resolvePackagePath` and pass parent `root` in `PackageModuleVisitor`.
   - Canonicalize via `realpathSync` and add `DuplicatePackageError` with unit tests covering nested npm version mismatch, workspace vs installed copy, and pnpm-style symlinked same-target deduplication.
   - Add `resolvePackageCommand` multi-root lookup + manifest `bin` resolution.
2. **Phase 2 — Extend `WorkspaceLinkUtil` & compiler/transformer fixes (`@travetto/compiler`, `@travetto/transformer`, `@travetto/runtime`):**
   - Extend `WorkspaceLinkUtil` (`module/compiler/src/workspace-links.ts`) to sort `sourceFolder` links shallowest-first, mirror per-module non-Travetto dependency symlinks under `.trv/output/node_modules/<module>/node_modules/` with a unified `expectedLinks` set, and explicitly prune each module's `node_modules` directory (with unit tests in `module/compiler/test/workspace-links.ts` and `module/compiler/test/state.ts` verifying nested `node_modules` and pnpm-style sibling `.pnpm` layouts).
   - Fix compiler self-spawn (`manager.ts`, `trvc.js`), transformer loading (`manager.ts`, `import.ts`, `builder.ts`), and runtime singleton guard.
3. **Phase 3 — Remaining call sites, phantom dependencies & pnpm validation:**
   - Update `@travetto/lint`, `@travetto/pack`, `@travetto/email-inky`, and `@travetto/doc` call sites.
   - Audit and fix phantom dependencies across `module/*/package.json`.
   - Update `getManifestContext` / `resolveWorkspaces` for `pnpm-workspace.yaml`, flip `pnpm` to `active: true` if desired, and verify full build, tests, and `trv pack` under both non-hoisted npm and pnpm.

---

## Open Questions

1. **Same-version pnpm peer-dep splits:** If pnpm installs the exact same version of `@travetto/foo@8.1.0` twice under `.pnpm/` due to differing peer dependency sets, should the framework **fail strictly** (simplest, guarantees identical peer resolution) or **allow/dedupe** when versions match and neither is a workspace copy?
2. **Non-Travetto intermediate packages:** Is checking direct and transitive Travetto packages (plus their `peerDependencies`/`optionalDependencies`) in `PackageModuleVisitor` sufficient, or should there also be an optional deeper check (for example, scanning `**/node_modules/@travetto/*/package.json` or lockfiles) to catch a Travetto package pulled in underneath a non-Travetto third-party library?
3. **pnpm enablement:** Should flipping `pnpm` to `active: true` in `module/manifest/src/types/package.ts` (line 9) and fixing pnpm flags in `module/repo/support/bin/package-manager.ts` (lines 115–125) be part of this effort or a separate follow-up?
