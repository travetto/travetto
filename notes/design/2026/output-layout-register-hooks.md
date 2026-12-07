# Standard `tsc`-Mirrored `.trv/output` Layout via `module.registerHooks`

> **Branch:** `feat/ts71-migration`
> **Scope:** Architectural design for eliminating `.trv/output/node_modules` by aligning compiled output with a standard `tsc`-mirrored directory structure (`.trv/output/<sourceFolder>`) and resolving `@travetto/*` and workspace imports at runtime via Node.js's synchronous `module.registerHooks({ resolve })`.

---

## 1. Problem Statement & Current Architecture

Today, Travetto writes all compiled JavaScript, declarations, source maps, rewritten `package.json` files, and `manifest.json` files into a synthetic `node_modules` hierarchy under `.trv/output/node_modules/<package-name>` (and `.trv/types/node_modules/<package-name>`).

### Why `.trv/output/node_modules` Exists Today

This synthetic directory tree currently performs **six distinct jobs** by exploiting Node.js's native `node_modules` directory-walking algorithm:

1. **Shadowing raw `.ts` packages with compiled `.js`:** Published `@travetto/*` packages ship raw TypeScript (`"main": "__index__.ts"`), and monorepo workspace dependencies under `<workspace>/node_modules/@travetto/*` symlink directly to source folders (`module/*`). Writing compiled output plus a rewritten `package.json` (`"main": "__index__.js"`) to `.trv/output/node_modules/<pkg>` causes Node's ESM resolver to hit compiled Travetto modules first, then walk upward to `<workspace>/node_modules` for third-party packages (`chalk`, `debug`, `oxlint`, etc.).
2. **Resolving bare package and self-package specifiers:**
   - `@travetto/transformer` emits bare package specifiers even for files within the same module (e.g., `import * as Δfunction from "@travetto/runtime/src/function.js"` via [`ImportManager.importFile`](../../../module/transformer/src/importer.ts#L100-L125)).
   - `Runtime.importFrom()` dynamically evaluates `import(location)` using bare package specifiers ([`module/runtime/src/context.ts`](../../../module/runtime/src/context.ts#L112-L138)).
3. **Zero-flag child process execution:** `fork(RuntimeIndex.resolveFileImport('@travetto/cli/support/entry.trv.ts'), ...)` in [`module/test/src/worker/standard.ts`](../../../module/test/src/worker/standard.ts#L22-L30) launches plain `node` children without extra loader flags because entry points live inside `.trv/output/node_modules/`.
4. **Rollup bundling (`@travetto/pack`):** Rollup executes with `cwd = RuntimeIndex.outputRoot` ([`module/pack/support/bin/operation.ts`](../../../module/pack/support/bin/operation.ts#L53-L63)) so `@rollup/plugin-node-resolve` inherits the same `node_modules` shadowing.
5. **External `.d.ts` resolution (`@travetto/web-rpc`):** `.trv/types/node_modules/<pkg>` enables external frontend TypeScript projects to resolve `@travetto/*` imports inside generated controller `.d.ts` files ([`module/web-rpc/src/service.ts`](../../../module/web-rpc/src/service.ts#L31-L37)).
6. **Per-module `manifest.json` isolation:** Monorepo dependent manifests are stored at `.trv/output/node_modules/<pkg>/manifest.json` ([`module/manifest/src/util.ts`](../../../module/manifest/src/util.ts#L31-L33)).

### Why Naive Removal Fails

Notice that [`CompilerProgram`](../../../module/compiler/src/program.ts#L74-L78) already configures TypeScript 7.1 with `rootDir: workspace.path` and `outDir: outputPath`, and [`CompilerUtil.resolveEmittedFilePath`](../../../module/compiler/src/util.ts#L58-L82) discards TypeScript's emitted paths to remap them into `.trv/output/node_modules/<pkg>`.

Simply removing the `node_modules/` segment from `outputFolder` breaks Node.js ESM execution because:

- **`NODE_PATH` is ignored by ESM** (it only applies to CommonJS `require`).
- **`package.json` `exports` cannot point upward to the workspace root:** Node's ESM specification forbids `..` targets that escape a package directory (`ERR_INVALID_PACKAGE_TARGET`), so `module/runtime/package.json` cannot map `exports` to `../../.trv/output/...`.
- **Node's native TypeScript type-stripping** does not run Travetto's AST transformers (and refuses to strip `.ts` files under `node_modules/`).
- **`tsconfig.json` `paths`** are compile-time only; `tsc` does not rewrite bare package specifiers in emitted `.js`.

---

## 2. Target Architecture & Directory Layout

This design keeps **zero-build raw-`.ts` npm publishing** and a **single root `.trv/output` directory**, while replacing the synthetic `node_modules` layout with a standard `tsc`-mirrored tree plus an in-process Node.js ESM `resolve` hook backed by `ManifestIndex`.

### Directory Layout Comparison

#### Single-Package Consumer Application

```text
my-app/
├── package.json                       # "type": "module", raw-TS @travetto/* deps in node_modules/
├── src/
│   └── app.ts
└── .trv/
    ├── output/                        # Matches `tsc --rootDir . --outDir .trv/output`
    │   ├── manifest.json              # Main application manifest (no package.json copy needed)
    │   └── src/
    │       ├── app.js
    │       ├── app.js.map
    │       ├── app.d.ts
    │       └── app.d.ts.map
    └── deps/                          # Compiled external raw-.ts @travetto/* packages (outside output/)
        └── @travetto/
            ├── runtime/
            │   ├── __index__.js
            │   └── src/...
            └── ...
```

#### Monorepo (`@travetto/mono-repo`)

```text
travetto/
├── package.json                       # "type": "module", workspaces: ["module/*", ...]
├── module/
│   ├── manifest/src/...
│   └── runtime/src/...
└── .trv/
    └── output/                        # Matches `tsc --rootDir . --outDir .trv/output`
        ├── manifest.json              # Root workspace manifest
        └── module/
            ├── manifest/
            │   ├── manifest.json      # Per-module dependent manifest
            │   └── src/...
            └── runtime/
                ├── manifest.json      # Per-module dependent manifest
                ├── __index__.js
                └── src/...
```

> **Key simplification:** Rewritten `package.json` copies under `.trv/output` are eliminated entirely. Node.js determines `"type": "module"` by walking upward to the workspace root `package.json`, and `ManifestIndex` provides all module metadata directly.

### End-to-End Resolution Flow

```mermaid
flowchart LR
    subgraph Compile["Compilation (trvc / @travetto/compiler)"]
        TSC["TS 7.1 Program (rootDir: workspace, outDir: .trv/output)"] -->|"Workspace modules"| OUT[".trv/output/sourceFolder/..."]
        TSC -->|"External raw-.ts @travetto/* deps"| DEPS[".trv/deps/@travetto/..."]
        MAN["ManifestUtil"] -->|"Writes manifest.json"| OUT
    end

    subgraph Runtime["Execution (trv / trvc exec / child fork)"]
        BOOT["Preload Hook + NODE_OPTIONS (--import)"] --> REG["module.registerHooks({ resolve })"]
        REG -->|"Lookup specifier in ManifestIndex"| IDX["ManifestIndex.getFromImport(specifier)"]
        IDX -->|"Hit (workspace or .trv/deps)"| URL["file:///.../file.js (shortCircuit: true)"]
        IDX -->|"Miss (node:*, relative, 3rd-party)"| NEXT["nextResolve(specifier, context)"]
    end

    subgraph Bundle["Production Bundle (@travetto/pack)"]
        ROLLUP["Rollup (cwd: .trv/output)"] -->|"travettoImportPlugin.resolveId"| IDX
        ROLLUP -->|"node-resolve"| EXT["workspace/node_modules (3rd-party)"]
    end
```

---

## 3. Runtime Resolution Hook Design (`module.registerHooks`)

Node.js (v22.15+ / v26+, project minimum `>=26.12.1`) provides synchronous in-process module customization via `node:module`'s `module.registerHooks`. Unlike legacy async `module.register()`, `registerHooks` executes synchronously on the main thread with zero worker-thread serialization overhead—matching the pattern already established in [`module/compiler/bin/hook.js`](../../../module/compiler/bin/hook.js#L13-L27).

### Preload Module Behavior

A lightweight bootstrap script (for example `module/manifest/bin/resolve-hook.js` or `module/compiler/bin/resolve.js`) registers the synchronous `resolve` hook once per process and propagates itself to child processes via `NODE_OPTIONS`:

```js
// Illustrative design sketch — adheres to repo conventions (no abbreviations, node: prefix)
import { existsSync } from 'node:fs';
import module from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { ManifestIndex, ManifestModuleUtil } from '@travetto/manifest';

const RESOLVE_HOOK_FLAG = `--import ${import.meta.filename}`;

/** Ensure child processes spawned via node/fork inherit the ESM resolve hook */
export function propagateResolveHook(): void {
  const currentOptions = process.env.NODE_OPTIONS ?? '';
  if (!currentOptions.includes(RESOLVE_HOOK_FLAG)) {
    process.env.NODE_OPTIONS = `${currentOptions} ${RESOLVE_HOOK_FLAG}`.trim();
  }
}

let cachedIndex;

function getManifestIndex(): ManifestIndex | undefined {
  if (!cachedIndex && process.env.TRV_MANIFEST) {
    cachedIndex = new ManifestIndex(process.env.TRV_MANIFEST);
  }
  return cachedIndex;
}

function resolveManifestImport(specifier) {
  const index = getManifestIndex();
  if (!index) {
    return undefined;
  }

  let entry = index.getFromImport(specifier);

  // During watch mode, newly created files may not exist in an older in-memory manifest snapshot
  if (!entry && process.env.TRV_MANIFEST && !specifier.startsWith('.')) {
    const refreshed = new ManifestIndex(process.env.TRV_MANIFEST);
    const candidate = refreshed.getFromImport(specifier);
    if (candidate && existsSync(candidate.outputFile)) {
      cachedIndex = refreshed;
      entry = candidate;
    }
  }

  return entry;
}

module.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      !specifier.startsWith('.') &&
      !specifier.startsWith('/') &&
      !specifier.startsWith('node:') &&
      !specifier.startsWith('file:') &&
      !specifier.startsWith('data:')
    ) {
      const entry = resolveManifestImport(specifier);
      if (entry) {
        return {
          url: pathToFileURL(entry.outputFile).href,
          shortCircuit: true
        };
      }

      // Support package root imports (e.g., "@travetto/runtime" -> "@travetto/runtime/__index__.js")
      const indexEntry = resolveManifestImport(`${specifier}/__index__`);
      if (indexEntry) {
        return {
          url: pathToFileURL(indexEntry.outputFile).href,
          shortCircuit: true
        };
      }
    }

    return nextResolve(specifier, context);
  }
});
```

### Specifier Resolution Semantics

1. **Fast-path bypass:** Built-ins (`node:*`), relative imports (`./*`, `../*`), `file:`, `data:`, and absolute paths immediately delegate to `nextResolve(specifier, context)`.
2. **Exact subpath imports:** [`ManifestIndex.#index()`](../../../module/manifest/src/manifest-index.ts#L105-L108) already indexes every file under three keys: `entry.import` (`@pkg/src/foo.ts`), `withoutSourceExtension(entry.import)` (`@pkg/src/foo`), and `withOutputExtension(entry.import)` (`@pkg/src/foo.js`). Looking up `specifier` directly resolves `.js`, `.ts`, and imports without an extension in `O(1)`.
3. **Package root imports:** Checking `${specifier}/__index__` resolves bare package roots (`@travetto/runtime`) to their compiled entry point (`__index__.js`), or alternatively `ManifestIndex.#index()` can pre-populate `module.name` for the module's `$index` entry so only one map lookup is required.
4. **JSON / fixture imports:** If a module imports a JSON asset via package specifier, `resolve` maps it to the indexed file (note JSON files are not compiled to `.trv/output`, so `entry.sourceFile` vs `entry.outputFile` should be checked for `entry.type === 'json'`).
5. **Third-party packages:** Any specifier absent from `ManifestIndex` (`chalk`, `debug`, `rollup`, etc.) falls through to `nextResolve`, resolving normally from `<workspace>/node_modules`.
6. **Watch-mode file additions:** Long-running processes (such as `trv test:watch` or restarted services) only reload `TRV_MANIFEST` when an unknown non-relative specifier misses the cache, keeping hot-path overhead near zero.

### Bootstrap & `NODE_OPTIONS` Propagation

When [`module/compiler/bin/trvc.js`](../../../module/compiler/bin/trvc.js), [`module/cli/bin/trv.js`](../../../module/cli/bin/trv.js), or [`module/compiler/bin/trvc-target.js`](../../../module/compiler/bin/trvc-target.js) starts up:

1. [`module/compiler/bin/hook.js`](../../../module/compiler/bin/hook.js) handles `.ts` type-stripping and source maps (`--enable-source-maps` in `NODE_OPTIONS`).
2. Before `invoke('exec', ...)` imports the compiled target (`import(importTarget)`), it sets `process.env.TRV_MANIFEST` to the module's `manifest.json` location, registers the ESM `resolve` hook, and appends `--import <resolve-hook-path>` to `NODE_OPTIONS` (guarded against duplicate flags, and quoting the path or passing a `file://` URL if the workspace path contains spaces).
3. All spawned Node children automatically inherit both `TRV_MANIFEST` and `NODE_OPTIONS`:
   - `CompilerManager.#runTarget` ([`module/compiler/src/server/manager.ts`](../../../module/compiler/src/server/manager.ts#L32-L40))
   - `@travetto/test` workers (`fork(RuntimeIndex.resolveFileImport('@travetto/cli/support/entry.trv.ts'), ...)` in [`module/test/src/worker/standard.ts`](../../../module/test/src/worker/standard.ts#L22-L30))
   - `@travetto/cli` restart-on-change processes ([`module/cli/src/util.ts`](../../../module/cli/src/util.ts#L50))

> **Note on `TRV_MANIFEST` vs `hook.js` initialization order:** `trv` and `trvc` initially load TypeScript sources (e.g., `@travetto/compiler/support/invoke.ts`) before `TRV_MANIFEST` is computed. Lazily reading `process.env.TRV_MANIFEST` inside `resolve` ensures the hook stays dormant during raw-`.ts` CLI bootstrap and activates as soon as `TRV_MANIFEST` is populated prior to importing compiled `.js` output.

---

## 4. File-by-File Implementation Blueprint

### 4.1 `@travetto/manifest`

- **[`module/manifest/src/dependencies.ts`](../../../module/manifest/src/dependencies.ts#L46-L65):**
  Replace `outputFolder: \`node_modules/${pkg.name}\`` with:
  - Workspace modules (`workspace === true`): `sourceFolder || '.'` (so single-package apps emit directly into `.trv/output/` and monorepo modules emit into `.trv/output/module/<name>/`).
  - External raw-`.ts` Travetto dependencies (`workspace === false`): a dedicated non-`node_modules` directory such as `../deps/${pkg.name}` (resolving to `.trv/deps/${pkg.name}` when `outputFolder` is `.trv/output`) or `.deps/${pkg.name}` inside `outputFolder`. Keeping external dependencies under `.trv/deps/` keeps `.trv/output/` strictly mirrored to workspace `tsc` output.
- **[`module/manifest/src/util.ts`](../../../module/manifest/src/util.ts):**
  - Update `getManifestLocation(ctx, module)` (lines 31–33) and `writeManifest(manifest)` (lines 84–89) to resolve the manifest directory via `module.outputFolder` (from the built manifest or `ctx.main.folder` when matching workspace root) rather than `'node_modules', module`.
  - Update `createProductionManifest` / `readManifestSync` `$$PRODUCTION$$` handling (lines 38–78) so production bundles continue resolving relative to the bundle root (`path.resolve()`).
- **[`module/manifest/src/manifest-index.ts`](../../../module/manifest/src/manifest-index.ts):**
  - Update `reinitForModule(module)` (lines 53–55) to use `this.getModule(module)?.outputPath` (with fallback to `ManifestUtil.getManifestLocation`) instead of `${this.outputRoot}/node_modules/${module}`.
  - Ensure `#moduleFiles` (lines 65–79) resolves `outputFile` cleanly when `module.outputFolder` is `'.'` or `../deps/${pkg.name}`.
  - Consider indexing `module.name` directly to the module's `$index` entry in `#index()` for single-lookup package-root resolution.
- **[`module/manifest/src/delta.ts`](../../../module/manifest/src/delta.ts):**
  - Remove `'package-json'` from `VALID_SOURCE_TYPE` (line 23) and `VALID_OUTPUT_TYPE` (line 24) if `package.json` is no longer emitted to `.trv/output`, so `ManifestDeltaUtil.#deltaModules` does not report a missing `package.json` `'create'` event on every startup.
  - Verify `ManifestModuleUtil.scanFolder` on the monorepo root (`left.outputFolder === '.'`): `STD_TOP_FOLDERS` / `FULL_TOP_FOLDERS` already restrict depth-0 traversal to `src`, `bin`, `support`, `doc`, `test`, `resources`, preventing the root module scan from descending into `outputFolder/module/*` even without nested `package.json` markers.
- **New preload hook (`module/manifest/bin/resolve-hook.js` or `module/compiler/bin/resolve.js`):**
  - Implement `module.registerHooks({ resolve })` and `propagateResolveHook()`. Ensure the file is listed in `package.json` `"files"` and `"exports"` (if needed), and mark with `// @ts-check` without requiring compilation.

### 4.2 `@travetto/compiler`

- **[`module/compiler/src/state.ts`](../../../module/compiler/src/state.ts) & [`module/compiler/src/util.ts`](../../../module/compiler/src/util.ts):**
  - Drop `package.json` compilation/rewriting in `CompilerState.compileSourceFile` (lines 250–258) and `CompilerUtil.rewritePackageJSON` (lines 90–109), unless still needed by any downstream tool.
  - Align `CompilerState.resolveOutputFile` and `CompilerUtil.resolveEmittedFilePath` with mirrored `outputFolder` (note: TS 7.1 `program.getJavaScriptEmit` and `getDeclarationEmit` naturally mirror `rootDir: workspace.path` into `outDir: outputPath` for workspace modules, so `outputLocation` matches TS's natural path for workspace modules).
  - Update `CompilerUtil.clearCaches` (lines 114–129) to also remove `.trv/deps` if external dependencies are placed alongside `.trv/output` rather than inside it.
- **[`module/compiler/src/compiler.ts`](../../../module/compiler/src/compiler.ts#L151-L153):**
  - Replace the `'node_modules/'` substring heuristic in `Compiler.emit()` with `this.#state.getBySource(result.sourceFile)?.import ?? path.relative(this.#state.manifest.workspace.path, result.sourceFile)`.
- **[`module/compiler/support/invoke.ts`](../../../module/compiler/support/invoke.ts#L134-L142) & [`module/compiler/src/server/manager.ts`](../../../module/compiler/src/server/manager.ts#L32-L40):**
  - Set `TRV_MANIFEST` using `ManifestUtil.getManifestLocation(ctx, ctx.main.name)` instead of `CommonUtil.resolveWorkspace(ctx, ctx.build.outputFolder, 'node_modules', ctx.main.name)`.
  - Resolve `importTarget` via `new ManifestIndex(process.env.TRV_MANIFEST).resolveFileImport(args[0])` converted with `pathToFileURL(...)`.
  - Ensure `invoke.ts` (`exec`) and `CompilerManager.#runTarget` activate the resolve hook and propagate `NODE_OPTIONS` before dynamically importing compiled files.
- **Compiler tests ([`module/compiler/test/state.ts`](../../../module/compiler/test/state.ts), [`module/compiler/test/server.ts`](../../../module/compiler/test/server.ts)):**
  - Update fixture `outputFolder` values and path assertions from `.trv/output/node_modules/test-app/...` to mirrored paths.

### 4.3 `@travetto/runtime`

- **[`module/runtime/src/context.ts`](../../../module/runtime/src/context.ts#L112-L138):**
  - Update `Runtime.importFrom()` to resolve manifest-known imports via `pathToFileURL(this.#idx.resolveFileImport(location)).href` before calling `import(...)`, rather than relying on Node resolving bare package specifiers directly (note that [`module/test/src/consumer/registry-index.ts`](../../../module/test/src/consumer/registry-index.ts#L49) already imports `file.outputFile` directly).
  - Optionally revisit `Runtime.toolPath()` (lines 80–83), which replaces `'@'` with `['node_modules', main.name]` under `.trv/tool`; this is isolated to `.trv/tool` and can either stay or migrate separately.

### 4.4 `@travetto/transformer`

- **[`module/transformer/src/importer.ts`](../../../module/transformer/src/importer.ts#L100-L125) (recommended orthogonal cleanup):**
  - When `ImportManager.importFile(file)` targets a file belonging to the **same module** as `this.source.fileName`, emit a relative specifier (e.g., `./function.js`) instead of a bare package specifier (`@travetto/runtime/src/function.js`). This reduces unnecessary hook lookups and eliminates self-referencing requirements in single-package apps.
- **[`module/transformer/src/manager.ts`](../../../module/transformer/src/manager.ts#L22-L31):**
  - `TransformerManager.create` runs inside the compiler process (where `hook.js` strips `.ts` directly). Importing `pathToFileURL(entry.sourceFile).href` (or `entry.import`) avoids relying on `.trv/output` for transformer loading.
- **Audit remaining `node_modules/` references:**
  - [`module/transformer/src/resolver/service.ts`](../../../module/transformer/src/resolver/service.ts#L80-L83) (`sourceFile.replace(/^.*node_modules\//, '')`) and [`module/transformer/src/resolver/builder.ts`](../../../module/transformer/src/resolver/builder.ts#L292) operate on _input_ source paths from TypeScript's program (where installed npm packages reside under `<workspace>/node_modules/`), so they continue working unchanged.
  - [`module/transformer/src/util/import.ts`](../../../module/transformer/src/util/import.ts#L21-L23) (`path.resolve('node_modules', file)`) is only an internal map key fallback in `optionalResolve` and remains safe, though it can be normalized via `ManifestIndex` if desired.

### 4.5 `@travetto/pack`

- **[`module/pack/support/bin/operation.ts`](../../../module/pack/support/bin/operation.ts#L53-L82):**
  - Compute `entryPointFile` directly from `RuntimeIndex.getFromImport(config.entryPoint)!.outputFile` instead of splitting on `${out}/`.
  - Pass `TRV_MANIFEST` using `RuntimeIndex.getModule(config.module)!.outputPath`.
  - Set `cwd` to `Runtime.workspace.path` (or keep `RuntimeIndex.outputRoot`, since Rollup resolution will use `RuntimeIndex`).
- **[`module/pack/support/rollup/rollup-travetto-import.ts`](../../../module/pack/support/rollup/rollup-travetto-import.ts):**
  - Add a Rollup `resolveId(source)` hook that consults `RuntimeIndex.getFromImport(source)` (and `RuntimeIndex.getFromImport(\`${source}/**index**\`)`for bare package roots) and returns`entry.outputFile`(or`entry.sourceFile` for JSON assets).
  - Return `undefined` for third-party packages and relative imports so `@rollup/plugin-node-resolve` resolves them normally from `<workspace>/node_modules` or relative paths.
- **[`module/pack/support/rollup/rollup-travetto-entry.ts`](../../../module/pack/support/rollup/rollup-travetto-entry.ts#L10-L12):**
  - Replace `.map(file => file.split('node_modules/').pop()!)` with `RuntimeIndex.getEntry(file)!.import` (formatted with output extension via `ManifestModuleUtil.withOutputExtension`) so dynamic import lookup tables in bundled output remain exact without `node_modules/` in output paths.
- **[`module/pack/support/rollup/config.ts`](../../../module/pack/support/rollup/config.ts#L20):**
  - Build file lists using `path.resolve(RuntimeIndex.outputRoot, module.outputFolder, file)` (or `RuntimeIndex.getModule(module.name)!.files`) instead of assuming `module.outputFolder` is relative to `outputRoot` without resolution.

### 4.6 `@travetto/lint` (External Tool Edge Case)

Standalone external tools (`npx oxlint`, `npx oxfmt`, and editor LSP extensions for `oxlint`/`oxfmt`) load [`oxlint.config.ts`](../../../oxlint.config.ts) and [`oxfmt.config.ts`](../../../oxfmt.config.ts) directly via `oxlint` / `oxfmt` without running through `trv` or the `resolve` hook:

- Currently, [`oxlint.config.ts`](../../../oxlint.config.ts) and [`oxfmt.config.ts`](../../../oxfmt.config.ts) import `./.trv/output/node_modules/@travetto/lint/support/oxlint.js` and `oxfmt.js`.
- **Critical catch:** Inspecting the compiled `.trv/output/node_modules/@travetto/lint/support/oxlint.js` and `oxfmt.js` shows that the `function-metadata` transformer currently injects `import * as Δfunction from "@travetto/runtime/src/function.js";` at line 1 of both files. Today that only succeeds in standalone `npx oxlint` / `npx oxfmt` because `.trv/output/node_modules/@travetto/runtime` exists on disk.
- **Required fix:** Add `// @trv-no-transform` to [`module/lint/support/oxlint.ts`](../../../module/lint/support/oxlint.ts) and [`module/lint/support/oxfmt.ts`](../../../module/lint/support/oxfmt.ts) (matching [`module/compiler/support/invoke.ts`](../../../module/compiler/support/invoke.ts#L1) and [`module/cli/support/entry.trv.ts`](../../../module/cli/support/entry.trv.ts#L1)). With `// @trv-no-transform`, the compiled `.js` files only import `'oxlint'` / `'oxfmt'` from root `node_modules` and have zero `@travetto/*` runtime imports.
- Update [`module/lint/support/cli.lint_register.ts`](../../../module/lint/support/cli.lint_register.ts#L19-L36) so regenerated config files point to the new mirrored output path (using `Runtime.stripWorkspacePath(entry!.outputFile)` already handles this dynamically once `outputFile` updates).

### 4.7 `@travetto/web-rpc` & `.trv/types`

[`WebRpcClientGeneratorService.#getClasses`](../../../module/web-rpc/src/service.ts#L23-L38) generates TypeScript client files in an external frontend directory importing controller types from `.trv/types/node_modules/<module>/...`:

```ts
import type { DraftController } from '../.trv/types/node_modules/@travetto-doc/web-rpc/src/controller.js';
```

Because an external frontend app's `tsc` / IDE language server does **not** run Travetto's Node.js `resolve` hook, removing `node_modules/` from `.trv/types` means any `@travetto/*` type imports inside those emitted `.d.ts` files (for example `import type { User } from '@travetto/auth'`) would otherwise resolve to `node_modules/@travetto/*/*.ts` (or fail if `allowImportingTsExtensions` is off in the frontend project).

Three concrete paths exist for `.trv/types`:

1. **Decouple `.trv/types` initially (recommended for Phase 1–3):** Keep `.trv/types/node_modules/<pkg>` untouched during the `.trv/output` migration so `web-rpc` continues working out of the box.
2. **Rewrite bare `@travetto/*` specifiers in `.trv/types/**/*.d.ts`:** During external typings emit in `CompilerState` / `CompilerUtil`, rewrite bare `@travetto/*` specifiers inside `.d.ts` files to relative paths within `.trv/types/` (matching the emitted `.d.ts` graph).
3. **Frontend `tsconfig.json` `paths`:** Document or generate `"paths": { "@travetto/*": ["../.trv/types/@travetto/*"] }` for external TypeScript clients.

---

## 5. Trade-offs, Risks & Mitigations

| Risk / Constraint                               | Impact                                                                                                                                                                                                                               | Mitigation                                                                                                                                                                                                                                         |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Direct `node` execution without `trv`**       | Running `node .trv/output/src/main.js` directly fails on `@travetto/*` imports unless the hook is loaded.                                                                                                                            | Run via `trv` / `trvc exec`, or pass `NODE_OPTIONS="--import @travetto/manifest/bin/resolve-hook.js"` (or document a one-line `node --import ...` command). Production bundles from `@travetto/pack` are single-file/bundled and need **no** hook. |
| **`NODE_OPTIONS` sanitization in child spawns** | Code that constructs a clean `env` without `NODE_OPTIONS` (e.g., `PackageUtil.resolveWorkspaces` intentionally strips `env` for `npm query`) will not inherit the hook; conversely, `CliUtil.validEnv` must preserve `NODE_OPTIONS`. | Audit all `spawn`/`fork` sites (`module/runtime/src/exec.ts`, `module/cli/src/util.ts`, `module/test/src/worker/standard.ts`, `module/compiler/src/server/manager.ts`). Most inherit `process.env` directly.                                       |
| **External tools loading compiled `.js`**       | Tools like `npx oxlint` / `npx oxfmt` or IDE plugins run outside `trv` and won't have the hook active.                                                                                                                               | Add `// @trv-no-transform` to standalone config modules (`oxlint.ts`, `oxfmt.ts`) so they contain zero `@travetto/*` imports.                                                                                                                      |
| **Watch-mode manifest staleness**               | Long-lived worker processes cache `ManifestIndex` at startup; newly created files added during `trvc start` wouldn't be in the initial index.                                                                                        | On cache miss in the resolve hook for non-relative specifiers, re-read `TRV_MANIFEST` from disk if `entry.outputFile` exists on disk.                                                                                                              |
| **Cross-platform `file://` URLs**               | Returning raw filesystem paths from `resolve()` fails on Windows (`C:\...`).                                                                                                                                                         | Always convert resolved output paths using `pathToFileURL(entry.outputFile).href`.                                                                                                                                                                 |
| **Raw-`.ts` npm publishing preserved**          | Zero changes required to `repo:publish` or module `package.json` `main`/`files` fields.                                                                                                                                              | External `@travetto/*` packages in `node_modules` continue compiling into `.trv/deps/@travetto/<pkg>`.                                                                                                                                             |

---

## 6. Phased Implementation & Verification Plan

### Phased Rollout

1. **Phase 1 — Orthogonal Cleanups (Zero Layout Change):**
   - Add `// @trv-no-transform` to `module/lint/support/oxlint.ts` and `module/lint/support/oxfmt.ts`.
   - Update `Runtime.importFrom()` to resolve manifest-known targets via `pathToFileURL(this.#idx.resolveFileImport(location)).href`.
   - Update `ImportManager.importFile()` in `@travetto/transformer` to emit relative specifiers for same-package imports.
   - Update `@travetto/pack` Rollup plugins (`rollup-travetto-entry.ts` and `rollup-travetto-import.ts`) to resolve via `RuntimeIndex` instead of splitting on `'node_modules/'`.
2. **Phase 2 — Add Synchronous Resolve Hook & Propagation:**
   - Implement `module.registerHooks({ resolve })` + `propagateResolveHook()` in `@travetto/manifest`.
   - Wire into `trvc`, `trv`, `trvc exec`, and `CompilerManager.#runTarget`.
   - Verify all existing tests pass with the hook active alongside the current layout.
3. **Phase 3 — Switch Output Layout to Mirrored `.trv/output` + `.trv/deps`:**
   - Update `PackageModuleVisitor` (`outputFolder`), `ManifestUtil` (`getManifestLocation`, `writeManifest`), `ManifestIndex` (`reinitForModule`), and `ManifestDeltaUtil` (`VALID_SOURCE_TYPE`).
   - Remove `package.json` copying/rewriting to `.trv/output` in `CompilerState` / `CompilerUtil` and update `Compiler.emit()`.
   - Update `module/compiler/test/*`, `module/test/test/*`, and regenerate `oxlint.config.ts` / `oxfmt.config.ts` via `trv lint:register`.
4. **Phase 4 — Follow-ups (`.trv/types` & Docs):**
   - Decide whether to rewrite `.d.ts` specifiers in `.trv/types` to eliminate `.trv/types/node_modules` as well, then update `module/manifest/DOC.tsx`, `module/pack/DOC.tsx`, and `module/web-rpc/DOC.tsx`.

### Verification Checklist

- **Clean rebuild & daemon startup:** `npx trvc clean && npx trvc start` completes with `state: 'watch-start'` via `npx trvc info`, and `.trv/output` contains no `node_modules/` directory.
- **Core unit tests:** Run tests for `@travetto/manifest`, `@travetto/compiler`, `@travetto/runtime`, `@travetto/transformer`, `@travetto/pack`, and `@travetto/test` (covering `fork()` worker execution and watch-mode incremental updates).
- **Consumer / isolated workspace test:** Verify `related/todo-app` and `doc-exec` isolated workspaces compile into `.trv/output` + `.trv/deps` and execute `trv` commands cleanly.
- **Bundling test:** Run `@travetto/pack` build on `related/todo-app` and verify the generated bundle runs with plain `node` (zero `NODE_OPTIONS` or hooks).
- **Standalone lint/format check:** Run `npx oxlint` and `npx oxfmt --check` directly (outside `trv`) to confirm config imports require no resolve hook.
