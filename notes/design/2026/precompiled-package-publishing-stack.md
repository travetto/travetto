# Travetto 9.0 Execution Runbook: 34-PR Linear Stack

> **Companion to:** [`precompiled-package-publishing.md`](./precompiled-package-publishing.md)
> **Stack Root:** `feat/ts71-migration` (PR #591, linearly rebased onto `main`)
> **Target Audience:** Execution models (including lower-tier models such as Hydrogen). Every PR below is sized to one coherent change, specifies exact files and symbols, includes literal templates where needed, and defines exact verification gates.

---

## 1. Mandatory Execution Protocol (Every PR)

### 1.1 Git Workflow (Rebase-Only, Never Merge)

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
   gh pr create --base <base-branch> --head v9/<NN>-<slug> --title "<pr-title>"
   ```
5. **Progress & Handoff Tracking:**
   - Before pushing, mark this PR's row in [`Stack Overview Checklist`](#stack-overview-checklist) from `[ ]` to `[x]` and add any concise state/caveat note for downstream PRs under [`### Handoff Notes`](#handoff-notes).
   - Commit code + `[x]` checklist update, push, run `gh pr create ...`, then update the row's `PR` column with `#<num>`, amend (`git commit --amend --no-edit`), and `git push --force-with-lease`. That gives the next fresh subagent exact progress state directly from this file.

### 1.2 Coding Conventions

- **No abbreviated identifiers** unless already established by an external API (`idx` on existing signatures only when untouched; use `descriptor`, `manifestIndex`, `sourceDirectory`, `outputLocation`, `packageJson`, etc. for all new or edited identifiers).
- **Avoid `Boolean(...)`, `Number(...)`, `String(...)` for coercion:** use `!!value`, `+value`, or `${value}` / `value.toString()`.
- **Preserve unrelated comments and JSDoc.** Give every new public class or method a concise JSDoc comment.
- **Strict scope:** Never touch files outside the current PR's `Files` section unless an unexpected compiler error forces a direct caller fix.

### 1.3 Standard Verification Gate (Run Before Every Commit/Push)

Unless a PR overrides this gate:

```bash
npm run format        # Runs trv lint:format (do NOT run `npx trv lint --fix`)
npm run lint          # Runs trv lint:check (must report 0 warnings, 0 errors)
npx trvc clean && npx trvc build   # (After PR-27, use: npx trvc build --clean)
npx trv test <targeted-test-files>
npx trvc stop         # (Omit after PR-27 once daemon is retired)
```

> **Note:** Bare `npx trv lint --fix` fails in this monorepo because the registered CLI commands are `trv lint:format` and `trv lint:check` (exposed via `npm run format` and `npm run lint`).

### 1.4 Sequencing & Workspace Guardrails

1. **Self-hosting order:** Do **not** switch `module/*/package.json` `exports` / `main` from `__index__.ts` / `index.ts` to `./dist/index.js` until **PR-20** (missing-`dist/` bootstrap fallback in `bin/trvc.js`) and **PR-21** (`dist/` emit) are already landed.
2. **All workspace packages count:** Always include `module/*`, `global-test/*`, `doc-exec/*`, and `related/todo-app` in workspace sweeps unless a PR explicitly scopes to publishable `module/*` packages only.
3. **`@travetto/watch` DAG rule:** Dev-only `@travetto/watch` may depend **only** on `@travetto/manifest` and `@parcel/watcher`. Never add `@travetto/runtime` as a dependency of `@travetto/watch`.

---

## 2. Copy-Pasteable Contracts, Schemas & Templates

### 2.1 Updated `@travetto/manifest` Types (`module/manifest/src/types/`)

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
//     outputFile = <module.sourcePath>/.trv/test/<relFileWithOutputExt>
```

- **`context.ts`:** `build` drops `compilerUrl`, `outputFolder`, `typesFolder` in PR-18/PR-27, leaving `toolFolder` (`'.trv/tool'`) and manifest location (`'.trv/manifest.json'`).

### 2.2 Exact `tsconfig` & `.gitignore` Templates

#### `module/transformer/tsconfig.trv.json` (Created in PR-07, updated in PR-11 & PR-19)

```json
{
  "compilerOptions": {
    "target": "ESNext",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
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

#### Publishable Module `<module>/tsconfig.json` (PR-19)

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

#### Test & Doc Leaf `<module>/tsconfig.test.json` (PR-19)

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

#### Root Solution `<workspace>/tsconfig.json` (PR-19)

```json
{
  "files": [],
  "references": [
    { "path": "module/manifest" },
    { "path": "module/manifest/tsconfig.test.json" }
  ]
}
```

#### Generated App `.gitignore` in `module/llm-support` (`project-bootstrap`, PR-20)

```gitignore
node_modules/
dist/
.trv/
*.tsbuildinfo
*.log
.DS_STORE
local.yml
```

### 2.3 Standard `package.json` `exports` / `files` & Exception Table (PR-22)

Default publishable shape (`module/*` except overrides below):

```json
{
  "type": "module",
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": {
    ".": "./dist/index.js",
    "./package.json": "./package.json",
    "./*.ts": {
      "types": "./dist/*.d.ts",
      "default": "./dist/*.js"
    }
  },
  "files": ["dist", "bin", "resources", "!dist/**/*.d.ts.map"]
}
```

| Package | Extra `"exports"` Keys (Must Appear Above `"./*.ts"`) | Extra `"files"` Entries | Notes |
| :--- | :--- | :--- | :--- |
| **`@travetto/doc`** | `"./support/jsx-runtime": "./dist/support/jsx-runtime.js"` | *(standard)* | Keeps extensionless `jsxImportSource: "@travetto/doc"` working |
| **`@travetto/transformer`** | `"./tsconfig.trv.json": "./tsconfig.trv.json"` | Add `"tsconfig.trv.json"` | Consumer `"extends": "@travetto/transformer/tsconfig.trv.json"` |
| **`@travetto/web-rpc`** | *(standard)* | Add `"support/client/rpc.ts"`, `"support/client/rpc-fetch.ts"`, etc. (exact client template paths in `module/web-rpc/support/client/`) | Runtime template files read raw `.ts` |
| **`@travetto/cli`** | *(standard)* | Keep `"bin"` | `"bin": { "trv": "./bin/trv.js" }` |
| **`@travetto/compiler`** | *(standard)* | Keep `"bin"` | `"bin": { "trvc": "./bin/trvc.js" }`; temporary in 9.0 |

### 2.4 Exact `oxlint` Rules (`module/lint/support/oxlint.ts`)

- **PR-09 (Dropped under 100% `.ts` strategy):** No bare `.ts` import ban is needed when keeping 100% `.ts` imports across relative and bare package subpaths (resolved via `exports["./*.ts"]`).
- **PR-15 (Forbid relative `**/index.ts` / `**/index.js` barrel imports):** Extend `rules` with `no-restricted-imports` (avoiding look-arounds since `oxlint` uses Rust's `regex` engine):

```ts
'no-restricted-imports': [
  'error',
  {
    patterns: [
      {
        regex: '^\\..*/index\\.(ts|tsx|js|mjs)$',
        message: 'Do not import internal directory barrels directly; import concrete module files instead.'
      }
    ]
  }
]
```

### 2.5 `@travetto/watch` Package & Public API Contract (PR-24)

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

### 2.6 `@travetto/compiler` File Disposition Table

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

### 2.7 `@travetto/pack` Rolldown & `globalThis.__trv_imp` Contract (PR-29–PR-32)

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

## 3. 34-PR Linear Stack (`PR-01` to `PR-34`)

### Stack Overview Checklist

| PR | Status | PR # | Branch | Base | Phase | One-Line Summary |
| :-- | :-- | :-- | :--- | :--- | :--- | :--- |
| `PR-01` | `[x]` | `#603` | `v9/01-manifest-package-resolution` | `feat/ts71-migration` | Phase 0 | Fix `PackageUtil.resolveImport`/`resolvePackagePath` parent-root lookup |
| `PR-02` | `[x]` | `#604` | `v9/02-manifest-duplicate-detection` | `v9/01-...` | Phase 0 | Canonicalize package paths and add `DuplicatePackageError` |
| `PR-03` | `[x]` | `#605` | `v9/03-manifest-pnpm-and-bin-lookup` | `v9/02-...` | Phase 0 | Multi-root `resolvePackageCommand` and pnpm workspace root detection |
| `PR-04` | `[x]` | `#606` | `v9/04-transformer-misc-resolution-fixes` | `v9/03-...` | Phase 0 | Fix hardcoded `node_modules` lookups in compiler, transformer, lint, pack, doc, email-inky |
| `PR-05` | `[x]` | `#607` | `v9/05-runtime-singleton-guard` | `v9/04-...` | Phase 0 | Add `globalThis[Symbol.for('@travetto/runtime:instance')]` duplicate guard |
| `PR-06` | `[x]` | `#608` | `v9/06-declare-workspace-dependencies` | `v9/05-...` | Phase 0 | Declare all 146 missing `@travetto/*` `src/` and `support/` dependencies |
| `PR-07` | `[x]` | `#611` | `v9/07-move-tsconfig-to-transformer` | `v9/06-...` | Phase 1 | Move `tsconfig.trv.json` from `@travetto/compiler` to `@travetto/transformer` |
| `PR-08` | `[x]` | `#612` | `v9/08-move-ast-patcher-to-transformer` | `v9/07-...` | Phase 1 | Move `AstPatcher` (`patcher.ts`) into `@travetto/transformer` with direct `.ts -> .js` tests |
| `PR-09` | `[—]` | `#613` | `v9/09-bare-deep-imports-to-js-and-lint` | `v9/08-...` | Phase 1 | *(Dropped)* Keeping 100% `.ts` imports everywhere via `exports["./*.ts"]` |
| `PR-10` | `[—]` | `—` | `v9/10-update-retained-transformer-specifiers` | `v9/09-...` | Phase 1 | *(Dropped)* Built-in transformers keep emitting `.ts` bare specifiers |
| `PR-11` | `[x]` | `#614` | `v9/11-enable-isolated-modules-and-inline-sources` | `v9/08-...` | Phase 1 | Enable `isolatedModules` and `inlineSources` (plus `AstPatcher` `sourcesContent`) |
| `PR-12` | `[ ]` | `—` | `v9/12-remove-dynamic-import-transformer` | Post-PR-22 | Phase 1 | Remove `DynamicImportTransformer` (covered by `rewriteRelativeImportExtensions` + `exports["./*.ts"]`) |
| `PR-13` | `[ ]` | `—` | `v9/13-drop-import-manager-rewriting-and-elision` | `v9/12-...` | Phase 1 | Drop `finalizeImportExportExtension` and `ImportManager` type-elision IPC pass (post-PR-22) |
| `PR-14` | `[x]` | `#615` | `v9/14-transformer-relative-and-dts-resolution` | `v9/13-...` | Phase 1 | Emit relative same-package imports and map compiled `.d.ts` back to package `.js` exports |
| `PR-15` | `[x]` | `#616` | `v9/15-rename-index-entrypoints` | `v9/14-...` | Phase 2 | Rename `__index__.ts` -> `index.ts` across workspace + add `oxlint` relative-barrel ban |
| `PR-16` | `[x]` | `#617` | `v9/16-structural-manifest-drop-mtime` | `v9/15-...` | Phase 2 | Drop per-file `mtime` from `manifest.json`, move to `.trv/manifest.json`, delete `ManifestDeltaUtil` |
| `PR-17` | `[x]` | `#618` | `v9/17-manifest-external-dist-scan-and-sourceonly` | `v9/16-...` | Phase 2 | Scan `<sourcePath>/dist/` for external packages and allow `'js'` in `sourceOnly` |
| `PR-18` | `[x]` | `#619` | `v9/18-manifest-inplace-output-paths` | `v9/17-...` | Phase 2 | Point `IndexedModule`/`IndexedFile` outputs to `<pkg>/dist/` and `<pkg>/.trv/test/` |
| `PR-19` | `[x]` | `#620` | `v9/19-project-references-and-sync-tsconfig` | `v9/18-...` | Phase 2 | Add `${configDir}` tsconfig presets and standalone `sync-tsconfig` script wired into `postinstall` |
| `PR-20` | `[x]` | `#621` | `v9/20-bootstrap-gitignore-and-trvc-fallback` | `v9/19-...` | Phase 2 | Generate `.gitignore` (`dist/`, `.trv/`) in `project-bootstrap` and add monorepo `support/bootstrap.js` |
| `PR-21` | `[x]` | `#622` | `v9/21-inplace-dist-and-package-exports` | `v9/20-...` | Phase 2 | Switch compiler emit to `<pkg>/dist/` + `<pkg>/.trv/test/`, sweep `module/*/package.json` `exports`/`files`, and drop `hook.js` |
| `PR-22` | `[—]` | `—` | `v9/22-package-exports-and-files-sweep` | `v9/21-...` | Phase 2 | *(Combined into PR-21)* Kept atomic with `dist/` emit so package resolution stays green |
| `PR-23` | `[x]` | `#623` | `v9/23-daemonless-manifest-sync-at-startup` | `v9/22-...` | Phase 2 | Add fast daemon-less startup manifest sync + duplicate validation to `trv`/`trv test`/`trv pack` |
| `PR-24` | `[x]` | `#624` | `v9/24-create-watch-module` | `v9/23-...` | Phase 3 | Revive dev-only `@travetto/watch` (`WorkspaceWatcher` + debounced `OutputWatcher`) |
| `PR-25` | `[x]` | `#626` | `v9/25-migrate-test-and-cli-watch` | `v9/24-...` | Phase 3 | Migrate `TestWatcher` (`test -w`) and `CliUtil.runWithRestartOnChange` (`run -w`) to `@travetto/watch` |
| `PR-26` | `[x]` | `#627` | `v9/26-migrate-doc-and-email-watch` | `v9/25-...` | Phase 3 | Migrate `DocCommand`, `EmailCompileCommand`, and live email editor to `@travetto/watch` |
| `PR-27` | `[x]` | `#628` | `v9/27-retire-compiler-http-daemon` | `v9/26-...` | Phase 3 | Remove `compiler/src/server/*`, `event.ts`, `watch.ts`, `runtime/src/watch.ts` compiler coupling; slim `trvc` |
| `PR-28` | `[x]` | `#629` | `v9/28-vscode-plugin-retire-compiler-watch` | `v9/27-...` | Phase 3 | Remove `CompilerWatchFeature`/status bar from `vscode-plugin`; un-gate test and email features |
| `PR-29` | `[x]` | `#630` | `v9/29-pack-dist-paths-and-inprocess-manifest` | `v9/28-...` | Phase 4 | Update `@travetto/pack` entry/output paths to `IndexedFile` and write production manifest in-process |
| `PR-30` | `[x]` | `#631` | `v9/30-pack-trv-imp-hook` | `v9/29-...` | Phase 4 | Add `globalThis.__trv_imp` in `Runtime.importFrom` and delete `rollup-travetto-import.ts` |
| `PR-31` | `[x]` | `#632` | `v9/31-pack-migrate-rollup-to-rolldown` | `v9/30-...` | Phase 4 | Replace Rollup + plugins + custom sourcemap code with Rolldown |
| `PR-32` | `[-]` | `#633 (closed)` | `v9/32-pack-unbundled-docker` | `v9/31-...` | Phase 4 | Add first-class unbundled `pack:docker` deploy mode (skipped for now) |
| `PR-33` | `[x]` | `#634` | `v9/33-repo-publish-dist-validation` | `feat/ts71-migration` | Phase 4 | Update `@travetto/repo` publish pipeline to build `dist/` and validate packed tarballs |
| `PR-34` | `[x]` | `#635` | `v9/34-multi-pm-and-pnpm-validation` | `v9/33-...` | Phase 4 | Flip pnpm `active: true` and validate npm nested, Yarn, pnpm, and Bun end-to-end |

### Handoff Notes

- **PR-01:** Quote multi-file test globs (e.g. `npx trv test 'module/manifest/test/*.ts'`) so zsh/bash does not expand multiple files into `<testFile> <suite>` arguments.
- **PR-02:** `PackageModuleVisitor` (exported from `@travetto/manifest` via `module/manifest/__index__.ts`) matches workspace membership by exact path (`this.#workspaceModules[pkg.name] === sourcePath`) and throws a plain `Error` in `visit()` if duplicate package names appear in `seen`. When writing tests that mutate `node_modules` resolution, use a fresh temp directory rather than reusing a path already resolved by `createRequire` in the same Node process.
- **PR-03:** `ManifestIndex.resolvePackageCommand(packageName, command?, ownerModule?)` resolves `packageName` via manifest modules or `PackageUtil.resolvePackagePath(packageName, searchRoot)` and reads `package.json#bin` (supporting both string and map entries) rather than scanning `node_modules/.bin`. `PackageUtil.resolvePackagePath` locates the last `/node_modules/<name>/` boundary so `.pnpm` store paths split cleanly. `getManifestContext` exposes full `pnpm` support (`active: true` in `module/manifest/src/types/package.ts`, removing hardcoded `pnpm-*` fallbacks), detects `pnpm-workspace.yaml` (`mono: true`, `manager: 'pnpm'`), and shares workspace resolution via `PackageUtil.resolveWorkspacesSync` (backing async `PackageUtil.resolveWorkspaces` cleanly with `.trv/output/workspaces.json` caching). `PackageUtil.#queryWorkspaces` normalizes paths and filters out the workspace root from `pnpm ls -r --depth -1 --json` output.
- **PR-04:** `module/compiler/src/server/manager.ts` spawns `../../bin/trvc-target.js` and `../../bin/trvc.js` directly via `fileURLToPath(new URL(..., import.meta.url))` (so `trvc.js` receives `'server'` at `argv[2]`). `module/transformer/test/` and `module/doc/test/` do not exist in this repo; transformer/compiler/email-inky/pack verification ran against `global-test/transformer-test/test/transform.ts`, `module/compiler/test/*.ts`, `module/email-inky/test/*.tsx`, and `global-test/pack_app/test/*.ts`.
- **PR-05:** Enforced singleton check inside `$RuntimeIndex` ([`module/runtime/src/manifest-index.ts`](../../../module/runtime/src/manifest-index.ts)) using `globalThis[Symbol.for('@travetto/runtime:index')]` storing the module URL and throwing a path-only duplicate error if another physical copy is loaded.
- **PR-06:** Updated 47 `module/*/package.json` manifests (plus `package-lock.json`) to declare 116 `@travetto/*` workspace edges (107 `dependencies`, 9 optional `peerDependencies`) and 7 missing external dependencies (`typescript` on `compiler`; `yaml` on `email-compiler`; `@aws-sdk/types` and `@smithy/node-http-handler` on `model-s3`; `generic-pool` on `model-sqlite`; `estree-walker` and `magic-string` on `pack`). Broke two latent cycles for a 0-cycle DAG: (1) dropped the cyclic type-only `@travetto/model-query` import from `module/model/src/registry/model-id.ts` (`ModelIdSource.where` now returns `Record<string, Any>`, and `module/model-sql/src/service.ts#executeUpdatePartial` accepts `Partial<T> | PartialWithId<T>` matching `ModelCrudUtil.prePartialUpdate`), and (2) removed the unused `@travetto/cli` `peerDependencies` entry from `module/compiler/package.json`. Watch-only `@travetto/compiler` imports in `@travetto/runtime` and `@travetto/test` and optional `support/` integrations (`cli`, `test`, `doc`, `email-nodemailer`) use optional `peerDependencies` so production dependency propagation stays clean; `@travetto/cli` temporarily depends on `@travetto/compiler` (`bin/trv.js`) until PR-20/PR-27.
- **PR-07:** Moved [`module/compiler/tsconfig.trv.json`](../../../module/transformer/tsconfig.trv.json) byte-for-byte to `module/transformer/tsconfig.trv.json`, shifted `"tsconfig.trv.json"` in `"files"` from `module/compiler/package.json` to `module/transformer/package.json`, and updated all active `extends` / lookup references (`module/compiler/src/program.ts`, `module/compiler/test/state.ts`, root `tsconfig.json`, and `related/vscode-plugin/tsconfig.json`). `archived/scaffold/resources/templates/todo/tsconfig.json.txt` remains untouched as archived.
- **PR-08:** Moved [`module/compiler/src/patcher.ts`](../../../module/transformer/src/patcher.ts) (`AstPatcher`), `SourceMapMetadata`, and `AstPatcher.formatSourceMap` into `@travetto/transformer` (re-exported via `module/transformer/__index__.ts`), shifting `@jridgewell/gen-mapping`, `@jridgewell/trace-mapping`, and `magic-string` dependencies from `@travetto/compiler` to `@travetto/transformer`, and added `module/transformer/test/patcher.ts`. Note: `AstPatcher.#composeSourceMaps` does not yet call `setSourceContent` on the composed map (will be needed when `inlineSources: true` is enabled in PR-11).
- **PR-09 / PR-10:** Dropped in favor of keeping **100% `.ts` imports** across both relative (`./foo.ts`) and bare package subpath (`@travetto/foo/support/bar.ts`) imports, resolved post-Phase 2 via `package.json` `"exports": { "./*.ts": { "types": "./dist/*.d.ts", "default": "./dist/*.js" } }`. Closed PR `#613`; `oxlint` uses Rust's `regex` engine (no look-arounds), which PR-15's relative-barrel pattern must avoid.
- **PR-11:** Enabled `isolatedModules: true` and `inlineSources: true` in [`tsconfig.trv.json`](../../../module/transformer/tsconfig.trv.json), fixed `TS1205` type-only re-exports in `module/doc/__index__.ts` and `module/test/__index__.ts`, and added `setSourceContent` support in `AstPatcher.#composeSourceMaps` ([`patcher.ts`](../../../module/transformer/src/patcher.ts)). Note on sequencing under 100% `.ts`: enabling `rewriteRelativeImportExtensions: true` + `module: "NodeNext"` + `moduleResolution: "NodeNext"` and dropping `DynamicImportTransformer` (`PR-12`) / `ImportManager` extension rewriting (`PR-13`) run after `PR-22` flips `dist/` + `exports["./*.ts"]` (otherwise `TS2877` fires on symlinked workspace bare `.ts` imports and `.trv/output` hits `ERR_MODULE_NOT_FOUND`).
- **PR-14:** Exposed `getFileImport` on `TransformResolver`, updated `SimpleResolver.getFileImport` ([`service.ts`](../../../module/transformer/src/resolver/service.ts)) to map compiled `.d.ts` files under `outputPath/`, `<sourcePath>/dist/`, and `node_modules/.../dist/` (via `ManifestIndex.getModuleList('all')` since `ManifestIndex` has no `getModules()`) back to canonical `IndexedFile` entries while skipping `@types/*` and `typescript/lib/*`, and updated `ImportManager.importFile` ([`importer.ts`](../../../module/transformer/src/importer.ts)) to compute relative paths from `IndexedFile.outputFile` for same-package synthesized imports.
- **PR-15:** Renamed all active `__index__.ts` entrypoints (`module/*/index.ts`, `doc-exec/cli/index.ts`) to `index.ts` (moved `doc-exec/web-http/__index__.ts` to [`doc-exec/web-http/src/config.ts`](../../../doc-exec/web-http/src/config.ts)), restricted `$index` in `ManifestModuleUtil` ([`module.ts`](../../../module/manifest/src/module.ts)) to `index.{ts,tsx,js}`, and enabled `no-restricted-imports` (`^\\..*/index\\.(ts|tsx|js|mjs)$`) in [`oxlint.ts`](../../../module/lint/support/oxlint.ts) with unit tests in `module/lint/test/oxlint.ts`.
- **PR-16:** Dropped `updated` timestamp from `ManifestModuleFile` ([`manifest.ts`](../../../module/manifest/src/types/manifest.ts)), deleted `ManifestDeltaUtil` (`module/manifest/src/delta.ts`), relocated manifests via `ManifestUtil.getManifestLocation` ([`util.ts`](../../../module/manifest/src/util.ts)) to `.trv/manifest.json` (root/single-repo) and `.trv/manifests/<module>.json` (monorepo dependent modules), replaced compiler startup delta checking with `CompilerUtil.computeStartupDelta()` ([`util.ts`](../../../module/compiler/src/util.ts)), and updated `module/pack/support/rollup/config.ts` tuple role destructuring.
- **PR-17:** Taught `ManifestModuleUtil.describeModule` ([`module.ts`](../../../module/manifest/src/module.ts)) to index external non-workspace packages from `<sourcePath>/dist/` (excluding `.map`, `.d.ts`, and `.d.ts.map`) plus root assets (`package.json`, `bin/`, `resources/`, `support/fixtures/`, `support/resources/`), rejecting external `"travetto"` packages that ship raw `.ts` without `dist/`, and updated `ManifestIndex.find` (`sourceOnly`) in [`manifest-index.ts`](../../../module/manifest/src/manifest-index.ts) to match `'ts' | 'js'`.
- **PR-18:** Added `isInPlaceBuild` ([`context.ts`](../../../module/manifest/src/context.ts)), `ManifestModuleUtil.resolveInPlaceOutputFile` / `PUBLISHABLE_OUTPUT_FOLDERS` / `DEV_OUTPUT_FOLDERS` ([`module.ts`](../../../module/manifest/src/module.ts)), and in-place routing in `PackageModuleVisitor` and `ManifestIndex` (mapping `IndexedModule.outputPath` to `<pkg>/dist` and `IndexedFile.outputFile` to `dist/` or `.trv/test/`, gated on `isInPlaceBuild` so `.trv/output` stays active until PR-21 switches compiler emit).
- **PR-19:** Added `${configDir}` base presets (`tsconfig.trv-package.json`, `tsconfig.trv-test.json`, `tsconfig.trv-leaf.json`) in `@travetto/transformer` and created a standalone, zero-dependency Node TS script [`sync-tsconfig.ts`](../../../module/repo/bin/sync-tsconfig.ts) (`bin`: `trv-sync-tsconfig`) generating 123 gitignored `tsconfig*.json` files (55 slim `module/*/tsconfig.json`, 55 slim `module/*/tsconfig.test.json`, 12 slim leaf `tsconfig.json` for `global-test/*`, `doc-exec/*`, `related/todo-app`, and root `tsconfig.solution.json`, leaving checked-in root `tsconfig.json` untouched). Wired `npm run sync-tsconfig` into root `package.json` `postinstall` (`node module/repo/bin/sync-tsconfig.ts`). Validated 0 cycles / 0 config errors via `tsc -b tsconfig.solution.json --dry` (note: `--noEmit` cannot be passed to `tsc -b` on composite projects due to `TS6310`). Noted for PR-21: `tsc -b` does not copy hand-written `src/global.d.ts` / `src/trv.d.ts` into `dist/` (causing downstream `Ⲑid`/`TRV_*` errors unless converted to `.ts` or copied) and `node_modules` `.d.ts` checks need `skipLibCheck: true`.
- **PR-20:** Added `.gitignore` generation ([`project-bootstrap.gitignore.tpl`](../../../module/llm-support/resources/snippets/code/project-bootstrap.gitignore.tpl)) to `execProjectBootstrap` ([`execute.ts`](../../../module/llm-support/src/execute.ts)) with coverage in [`module/llm-support/test/execute.ts`](../../../module/llm-support/test/execute.ts). Added a monorepo-only bootstrap script ([`support/bootstrap.js`](../../../support/bootstrap.js), `npm run bootstrap`) that registers TS strip-types and `@travetto/*` source-resolution hooks to run `Compiler.main()` directly in-process when `dist/` has not been built yet, keeping published `module/compiler/bin/*` and `module/cli/bin/trv.js` single-mode (ready to flip cleanly to pure `dist/` in PR-21/PR-22 and delete `hook.js`).
- **PR-21 (combined PR-21 + PR-22):** Switched workspace emits cleanly to in-place `<pkg>/dist/` and `<pkg>/.trv/test/`, removing `build.outputFolder`, `build.typesFolder`, `isInPlaceBuild`, `ManifestIndex.outputRoot`, `.trv/output`, `.trv/types`, and `CompilerUtil.rewritePackageJSON` (moving production manifest portability `'$$PRODUCTION$$'` to `manifest.workspace.path`). Swept all 55 publishable `module/*/package.json` manifests to `./dist/*` `main`/`types`/`exports`/`files`, updated [`Runtime.importFrom`](../../../module/runtime/src/context.ts), [`WebRpcClientGeneratorService`](../../../module/web-rpc/src/service.ts), [`ImportManager`](../../../module/transformer/src/importer.ts), and [`NodeVisitor`](../../../module/transformer/src/visitor.ts) for in-place relative output paths, flipped `bin/trvc.js`, `bin/trvc-target.js`, and `bin/trv.js` to pure `dist/`, and deleted `module/compiler/bin/hook.js`.
- *(Add short bullets here during stack execution for any non-obvious adjustments, path updates, or caveats discovered in earlier PRs.)*

---

### Phase 0 — Prerequisite Resolution & Duplicate Hygiene

#### PR-01 — Fix parent-root package resolution in `@travetto/manifest`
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
  - `npx trv test module/manifest/test/*.ts`
  - `npx trvc stop`

#### PR-02 — Canonicalize package paths and add `DuplicatePackageError`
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
  - `npx trv test module/manifest/test/*.ts`
  - `npx trvc stop`

#### PR-03 — Multi-root `resolvePackageCommand` and pnpm workspace root detection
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
  - `npx trv test module/manifest/test/*.ts`
  - `npx trvc stop`

#### PR-04 — Fix remaining module-relative resolution call sites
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
  - `npx trv test module/transformer/test/*.ts module/compiler/test/state.ts module/doc/test/*.ts`
  - `npx trvc stop`

#### PR-05 — Add `@travetto/runtime` process singleton guard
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
  - `npx trv test module/runtime/test/*.ts`
  - `npx trvc stop`

#### PR-06 — Declare all 146 missing `@travetto/*` workspace dependencies
- **Branch:** `v9/06-declare-workspace-dependencies`
- **Base:** `v9/05-runtime-singleton-guard`
- **Goal:** Fix all undeclared `@travetto/*` imports across `module/*/src/` (93 edges) and `module/*/support/` (53 edges) in `module/*/package.json` so strict non-hoisted resolution and Project References succeed with 0 cycles.
- **Files:**
  - `module/*/package.json`: Add missing `@travetto/*` entries in `dependencies` (for `src/`) or `peerDependencies`/`devDependencies` as appropriate (e.g., `typescript` if still needed in `compiler`, `@travetto/compiler` on `module/cli/package.json` temporarily, etc.).
  - `package-lock.json` (if workspace lockfile links update).
- **Do NOT touch:** Do not declare `test/` or `DOC.tsx` dependencies inside `dependencies` (that would introduce cycles into `module/test` and `module/doc`).
- **Verify:**
  - Write a quick node verification check confirming 0 undeclared `@travetto/*` imports in `module/*/src` and `module/*/support`, and 0 dependency cycles across `module/*/package.json`.
  - `npm run format && npm run lint`
  - `npx trvc clean && npx trvc build`
  - `npx trvc stop`

---

### Phase 1 — `tsc` Contract & Transformer Specifier Alignment

#### PR-07 — Move `tsconfig.trv.json` into `@travetto/transformer`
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

#### PR-08 — Move `AstPatcher` (`patcher.ts`) into `@travetto/transformer`
- **Branch:** `v9/08-move-ast-patcher-to-transformer`
- **Base:** `v9/07-move-tsconfig-to-transformer`
- **Goal:** Consolidate JS-AST emit patching with `@travetto/transformer` and enable direct `.ts -> .js + .js.map` unit testing inside `module/transformer/test/`.
- **Files:**
  - Move `module/compiler/src/patcher.ts` -> `module/transformer/src/patcher.ts`.
  - `module/transformer/package.json`: Add `@jridgewell/gen-mapping`, `@jridgewell/trace-mapping`, and `magic-string` to `dependencies`.
  - `module/transformer/__index__.ts`: Export `AstPatcher` (and its source-map metadata types).
  - `module/compiler/src/emit.ts` & `module/compiler/package.json`: Import `AstPatcher` from `@travetto/transformer` and remove the three bundler/map dependencies from `module/compiler/package.json` if unused there.
  - `module/transformer/test/`: Add a focused test invoking `AstPatcher.patchAndTranspile` on a sample `.ts` file and asserting emitted `.js` + `.js.map` (with `inlineSources`).
- **Do NOT touch:** `AstPatcher` behavior or transform logic.
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc clean && npx trvc build`
  - `npx trv test module/transformer/test/*.ts module/compiler/test/state.ts`
  - `npx trvc stop`

#### PR-09 — Migrate bare deep `@travetto/*/*.ts` imports to `.js` and add `oxlint` rule
- **Branch:** `v9/09-bare-deep-imports-to-js-and-lint`
- **Base:** `v9/08-move-ast-patcher-to-transformer`
- **Goal:** Standardize all bare package subpath imports across the repo onto `.js` and enforce with `oxlint`.
- **Files:**
  - Update the ~40 bare deep imports matching `@travetto/<pkg>/<subpath>.ts` (or `.tsx`) across `module/`, `global-test/`, `doc-exec/`, `related/`, `notes/` examples if applicable -> replace trailing `.ts` with `.js` (primarily `@travetto/*/support/test/*.ts` and `RuntimeIndex.resolveFileImport('@travetto/cli/support/entry.trv.ts')` -> check runtime `Runtime.importFrom` handling before touching string arguments passed to `resolveFileImport`!). Specifically target ESM `import` / `export` specifiers in this PR, and convert `resolveFileImport` string literals only if `ManifestIndex.getFromImport` accepts `.js` or handles both cleanly—verify via tests!
  - `module/lint/support/oxlint.ts`: Add the Section 2.4 `no-restricted-imports` pattern forbidding `.ts`/`.tsx` extensions on bare package imports.
- **Do NOT touch:** Relative imports (`./foo.ts`, `../bar.ts` stay `.ts`!).
- **Verify:**
  - `npm run format && npm run lint` (0 errors under the new rule!)
  - `npx trvc clean && npx trvc build`
  - `npx trv test module/lint/test/*.ts`
  - `npx trvc stop`

#### PR-10 — Update retained built-in transformer runtime specifiers to `.js`
- **Branch:** `v9/10-update-retained-transformer-specifiers`
- **Base:** `v9/09-bare-deep-imports-to-js-and-lint`
- **Goal:** Emit `.js` bare package specifiers directly from built-in transformers instead of relying on secondary specifier extension rewriting.
- **Files:**
  - `module/runtime/support/transformer.rewrite-path-import.ts`: Update `PATH_IMPORT` to `@travetto/manifest/src/path.js`.
  - `module/runtime/support/transformer.console-log.ts`: Update `CONSOLE_IMPORT` to `@travetto/runtime/src/console.js`.
  - `module/runtime/support/transformer.debug-method.ts`: Update `@travetto/runtime/src/debug.ts` to `@travetto/runtime/src/debug.js`.
  - Update any transformer snapshot/assertion tests in `module/runtime/test/` or `module/transformer/test/`.
- **Do NOT touch:** `transformer.dynamic-import.ts` (PR-12).
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc clean && npx trvc build`
  - `npx trv test module/runtime/test/*.ts module/transformer/test/*.ts`
  - `npx trvc stop`

#### PR-11 — Enable `rewriteRelativeImportExtensions` and `isolatedModules`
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

#### PR-12 — Remove `DynamicImportTransformer`
- **Branch:** `v9/12-remove-dynamic-import-transformer`
- **Base:** `v9/11-enable-rewrite-ext-and-isolated-modules`
- **Goal:** Eliminate `DynamicImportTransformer` now that `tsc` (`rewriteRelativeImportExtensions: true`) rewrites relative `import('./foo.ts')` natively and bare imports already use `.js`.
- **Files:**
  - Delete `module/runtime/support/transformer.dynamic-import.ts`.
  - Remove any references or tests in `module/runtime/test/` or `module/transformer/test/` tied exclusively to `DynamicImportTransformer`.
  - Migrate any remaining relative/bare `import('...*.ts')` call sites that must resolve dynamically if needed.
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc clean && npx trvc build`
  - `npx trv test module/runtime/test/*.ts module/transformer/test/*.ts`
  - `npx trvc stop`

#### PR-13 — Drop `ImportManager` extension rewriting and type-elision IPC pass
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
  - `npx trv test module/transformer/test/*.ts module/compiler/test/state.ts`
  - `npx trvc stop`

#### PR-14 — Emit relative same-package imports and map compiled `.d.ts` back to canonical `.js`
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
  - `npx trv test module/transformer/test/*.ts`
  - `npx trvc stop`

---

### Phase 2 — In-Place `dist/`, Project References, `exports` & Structural Manifest

#### PR-15 — Rename `__index__.ts` -> `index.ts` across workspace and ban relative barrel imports
- **Branch:** `v9/15-rename-index-entrypoints`
- **Base:** `v9/14-transformer-relative-and-dts-resolution`
- **Goal:** Standardize all module entrypoints on `index.ts` and block internal relative `**/index.ts` barrel imports via `oxlint`.
- **Files:**
  - `git mv` all `**/__index__.ts` across `module/*`, `global-test/*`, `doc-exec/*`, `related/*` to `index.ts`.
  - Temporarily update `"main": "index.ts"` in `module/*/package.json` (and `"files": ["index.ts", ...]` during transition until PR-22 flips to `dist/`).
  - Remove hardcoded `__index__` fallbacks/checks in `module/manifest/src/module.ts` (`index.ts`), `module/compiler/src/state.ts`, `module/transformer/`, `module/test/src/watch/impact.ts`, and `module/pack/`.
  - `module/lint/support/oxlint.ts`: Add the Section 2.4 relative `**/index.(ts|tsx|js|mjs)` ban rule.
- **Verify:**
  - `git grep -n "__index__"` returns 0 code references (excluding historical `notes/design/` docs).
  - `npm run format && npm run lint`
  - `npx trvc clean && npx trvc build`
  - `npx trv test module/manifest/test/*.ts module/test/test/impact.ts`
  - `npx trvc stop`

#### PR-16 — Pure structural `.trv/manifest.json` (drop per-file `mtime` & `ManifestDeltaUtil`)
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
  - `npx trv test module/manifest/test/*.ts module/compiler/test/state.ts`
  - `npx trvc stop`

#### PR-17 — External `<sourcePath>/dist/` scanning & `sourceOnly` `'js'` support
- **Branch:** `v9/17-manifest-external-dist-scan-and-sourceonly`
- **Base:** `v9/16-structural-manifest-drop-mtime`
- **Goal:** Teach `@travetto/manifest` to index pre-compiled external packages from `<sourcePath>/dist/` cleanly (skipping `.map` and `.d.ts`) and allow `ManifestIndex.find({ sourceOnly: true })` to return `'js'` files.
- **Files:**
  - `module/manifest/src/module.ts`: Update `describeModule` so when `!workspace && !dist-free`, it scans `<sourcePath>/dist/` (`index.js`, `src/`, `bin/`, `support/`, excluding `.map` and `.d.ts` and `.d.ts.map`) plus top-level `package.json`, `bin/`, and `resources/`; also emit an actionable diagnostic if an external `"travetto"` package ships raw `.ts` without `dist/`.
  - `module/manifest/src/manifest-index.ts`: Update `FindConfig` `sourceOnly` matching to accept `'ts' | 'js'`.
  - `module/manifest/test/`: Add tests for external `dist/`-only package scanning (no `src/`) and `sourceOnly: true` returning `.js` entries.
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc clean && npx trvc build`
  - `npx trv test module/manifest/test/*.ts`
  - `npx trvc stop`

#### PR-18 — In-place `<pkg>/dist/` and `<pkg>/.trv/test/` manifest path mapping
- **Branch:** `v9/18-manifest-inplace-output-paths`
- **Base:** `v9/17-manifest-external-dist-scan-and-sourceonly`
- **Goal:** Map `IndexedModule.outputPath` to `<pkg>/dist` and `IndexedFile.outputFile` for `test`/`doc`/`DOC.tsx` to `<pkg>/.trv/test/...js` in `@travetto/manifest`.
- **Files:**
  - `module/manifest/src/types/manifest.ts`, `module/manifest/src/manifest-index.ts`, `module/manifest/src/module.ts`:
    - Publishable folders (`$index`, `src`, `bin`, `support`, `$transformer`) resolve `outputFile` under `<module.sourcePath>/dist/`.
    - Dev folders (`test`, `doc`, root `DOC.tsx`) resolve `outputFile` under `<module.sourcePath>/.trv/test/`.
  - Keep existing test assertions green (updating manifest path expectations in `module/manifest/test/`).
- **Do NOT touch:** `CompilerState` emit destination yet if doing so breaks bootstrap before PR-20/PR-21 (keep `CompilerState` reading its configured paths until PR-21 switches emit + manifest together, or keep backward flag until PR-21). Specifically: keep `CompilerState` working cleanly on `.trv/output` until PR-21 flips it!
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc clean && npx trvc build`
  - `npx trv test module/manifest/test/*.ts`
  - `npx trvc stop`

#### PR-19 — Per-module Project References & `trv repo:sync-tsconfig`
- **Branch:** `v9/19-project-references-and-sync-tsconfig`
- **Base:** `v9/18-manifest-inplace-output-paths`
- **Goal:** Add `<module>/tsconfig.json` (`composite: true`, `outDir: ./dist`), `<module>/tsconfig.test.json` (leaf, `outDir: ./.trv/test`), root solution `tsconfig.json`, and an automated `repo:sync-tsconfig` command.
- **Files:**
  - Create `module/repo/support/cli.repo_sync-tsconfig.ts` (derives `tsconfig.json`, `tsconfig.test.json`, and root `tsconfig.json` `references` directly from `package.json` using Section 2.2 templates).
  - Run `npx trv repo:sync-tsconfig` to generate `tsconfig.json` + `tsconfig.test.json` across `module/*` and root `tsconfig.json` (and leaf `tsconfig.json` for `global-test/*`, `doc-exec/*`, `related/todo-app`).
- **Verify:**
  - Run `npx tsc -b --noEmit` (or `npx tsgo -b --noEmit`) to validate the Project Reference graph is 100% cycle-free.
  - `npm run format && npm run lint`
  - `npx trvc clean && npx trvc build`
  - `npx trvc stop`

#### PR-20 — Add `.gitignore` generation in `project-bootstrap` and plain-Node CLI bootstrap
- **Branch:** `v9/20-bootstrap-gitignore-and-trvc-fallback`
- **Base:** `v9/19-project-references-and-sync-tsconfig`
- **Goal:** Prepare monorepo self-hosting bootstrap before flipping `dist/` emit & `exports`, and ensure new consumer projects ignore `dist/` and `.trv/`.
- **Files:**
  - `module/llm-support/src/execute.ts`: Update `execProjectBootstrap` to generate `.gitignore` containing Section 2.2 entries (`dist/`, `.trv/`, etc.), plus unit test in `module/llm-support/test/execute.ts`.
  - `module/compiler/bin/trvc.js` & `module/cli/bin/trv.js`: Import compiled `../dist/...js` when present; inside the monorepo on a fresh clone (when `../dist/` does not exist), bootstrap using Node's native TS type-stripping (`node --experimental-strip-types` / `module.stripTypeScriptTypes`) to compile `@travetto/manifest`, `@travetto/transformer`, `@travetto/compiler`, and `@travetto/cli` into `dist/` before continuing.
  - Delete `module/compiler/bin/hook.js` once `trvc.js`/`trv.js` no longer use it (or keep until PR-21 flips emit). Keeping `hook.js` fallback until PR-21 deletes it prevents breakage mid-PR.
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc clean && npx trvc build`
  - `npx trv test module/llm-support/test/execute.ts`
  - `npx trvc stop`

#### PR-21 — Switch compiler emit in-place to `<pkg>/dist/` and `<pkg>/.trv/test/`
- **Branch:** `v9/21-compiler-inplace-dist-emit`
- **Base:** `v9/20-bootstrap-gitignore-and-trvc-fallback`
- **Goal:** Stop writing `.trv/output/node_modules/` and `.trv/types/node_modules/`; emit workspace packages directly into `<pkg>/dist/` and dev/test/doc files into `<pkg>/.trv/test/`.
- **Files:**
  - `module/compiler/src/state.ts`, `module/compiler/src/emit.ts`, `module/compiler/src/util.ts`, `module/compiler/src/program.ts`:
    - Remove `.trv/output` and `.trv/types` output mirroring; emit `.js`, `.js.map` (`inlineSources: true`), and `.d.ts` into `<module.sourcePath>/dist/` (publishable folders) or `<module.sourcePath>/.trv/test/` (test/doc folders).
    - Do not copy external `node_modules/@travetto/*` files during build.
    - Delete `module/compiler/bin/hook.js` if still present.
  - Update `module/compiler/test/state.ts`, `module/test/src/worker/standard.ts`, `module/runtime/src/context.ts` (`importFrom` resolving via `IndexedFile.outputFile`), `module/web-rpc/src/service.ts` (controller `dist/*.d.ts`), and `module/doc/src/util/file.ts`.
- **Verify:**
  - `rm -rf .trv/output .trv/types && npx trvc clean && npx trvc build`
  - Confirm `module/*/dist/index.js` exists and `.trv/output` / `.trv/types` do not exist.
  - `npm run format && npm run lint`
  - `npx trv test module/compiler/test/state.ts module/runtime/test/*.ts module/test/test/*.ts`
  - `npx trvc stop`

#### PR-22 — Sweep `package.json` `exports` / `main` / `types` / `files` & delete `rewritePackageJSON`
- **Branch:** `v9/22-package-exports-and-files-sweep`
- **Base:** `v9/21-compiler-inplace-dist-emit`
- **Goal:** Switch all publishable packages to the flat 3-line `exports` contract (`./dist/*.js` + `./dist/*.d.ts`) and delete dev-time `CompilerUtil.rewritePackageJSON`.
- **Files:**
  - `module/*/package.json`: Apply Section 2.3 `exports`, `main`, `types`, and `files` (including the explicit overrides for `@travetto/doc`, `@travetto/transformer`, `@travetto/web-rpc`, `@travetto/cli`, `@travetto/compiler`).
  - `module/compiler/src/util.ts`: Delete `CompilerUtil.rewritePackageJSON`.
  - `module/compiler/src/state.ts`: Remove `'package-json'` rewrite handling.
  - `module/compiler/test/state.ts`: Delete `verifyPackageJsonExportsRewrite`.
- **Verify:**
  - `npx trvc clean && npx trvc build`
  - Verify `node -e "import('@travetto/runtime')"` resolves natively to `module/runtime/dist/index.js` with zero loader flags.
  - `npm run format && npm run lint`
  - `npx trv test module/compiler/test/state.ts`
  - `npx trvc stop`

#### PR-23 — Daemon-less startup manifest sync in `@travetto/manifest` & CLI tools
- **Branch:** `v9/23-daemonless-manifest-sync-at-startup`
- **Base:** `v9/22-package-exports-and-files-sweep`
- **Goal:** Allow `trv`, `trv test`, and `trv pack` to sync `.trv/manifest.json` on demand in a few milliseconds without requiring a compiler daemon (useful when `tsc -b` ran directly or `trvc` is off).
- **Files:**
  - `module/manifest/src/util.ts`: Add fast structural freshness check comparing workspace directory listings + `package.json`/lockfile `mtime`s against `.trv/manifest.json` (plus cached external dep section keyed on root `package.json` + lockfile `mtime`s), running `DuplicatePackageError` check when rebuilding deps, and writing atomically.
  - `module/cli/support/entry.trv.ts`, `module/test/support/cli.test.ts`, `module/pack/support/bin/operation.ts`: Invoke startup manifest ensure check before execution.
- **Verify:**
  - Delete `.trv/manifest.json`, run `npx trv --help` cleanly without running `trvc start`, and confirm `.trv/manifest.json` regenerates automatically.
  - `npm run format && npm run lint`
  - `npx trv test module/manifest/test/*.ts`
  - `npx trvc stop`

---

### Phase 3 — Revive `@travetto/watch`, Retire Compiler HTTP Daemon & Decouple VS Code

#### PR-24 — Revive dev-only `@travetto/watch` module
- **Branch:** `v9/24-create-watch-module`
- **Base:** `v9/23-daemonless-manifest-sync-at-startup`
- **Goal:** Create `module/watch` (`production: false`) owning `@parcel/watcher`, `WorkspaceWatcher`, and debounced `OutputWatcher` per Section 2.5 (depending strictly on `@travetto/manifest` + `@parcel/watcher`).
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
  - `npx trv test module/watch/test/*.ts`
  - `npx trvc stop`

#### PR-25 — Migrate `trv test -w` and `trv run -w` to `@travetto/watch`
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
  - `npx trv test module/test/test/*.ts module/cli/test/*.ts`
  - `npx trvc stop`

#### PR-26 — Migrate `trv doc -w` and email template watch to `@travetto/watch`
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
  - `npx trv test module/doc/test/*.ts module/email-compiler/test/*.ts`
  - `npx trvc stop`

#### PR-27 — Retire `@travetto/compiler` HTTP daemon & decouple `@travetto/runtime/src/watch.ts`
- **Branch:** `v9/27-retire-compiler-http-daemon`
- **Base:** `v9/26-migrate-doc-and-email-watch`
- **Goal:** Delete the ~840-LOC compiler HTTP server/client/manager daemon, remove compiler coupling from `@travetto/runtime`, move `@parcel/watcher` out of `@travetto/compiler`, and leave a clean ~350-LOC `trvc` (`build`, `watch`, `clean`, `exec`).
- **Files:**
  - Delete `module/compiler/src/server/*` (`server.ts`, `client.ts`, `manager.ts`), `module/compiler/src/event.ts`, `module/compiler/bin/trvc-target.js`, `module/compiler/src/watch.ts`, `module/compiler/src/queue.ts`, and `module/compiler/test/server.ts`.
  - `module/compiler/package.json`: Remove `@parcel/watcher`, add `@travetto/watch` for `trvc watch`.
  - `module/compiler/src/compiler.ts`, `module/compiler/src/util.ts`, `module/compiler/support/invoke.ts`, `module/compiler/src/types.ts`: Implement standard foreground `trvc watch` + one-shot `trvc build` + `clean` + `exec` using Section 2.6 layout.
  - `module/runtime/src/watch.ts`: Delete `#getCompilerClient`, `watchCompilerEvents`, `watchCompilerLogs`, `pauseUntilWatchReady`, and all `@travetto/compiler` type imports (leaving pure process/retry helpers like `runWithRetry`, `computeRestartDelay`).
  - `module/runtime/package.json`: Ensure zero `@travetto/compiler` dependency.
- **Verify:**
  - `git grep -n "@travetto/compiler" module/runtime/` returns 0 matches.
  - `npx trvc build --clean` compiles all files with 0 errors.
  - `npm run format && npm run lint`
  - `npx trv test module/compiler/test/*.ts module/runtime/test/*.ts`

#### PR-28 — Simplify `related/vscode-plugin` (retire `CompilerWatchFeature` & status bar)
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

### Phase 4 — `@travetto/pack` Modernization, Publish Pipeline & Multi-PM Validation

#### PR-29 — Update `@travetto/pack` entry/output paths & in-process production manifest
- **Branch:** `v9/29-pack-dist-paths-and-inprocess-manifest`
- **Base:** `v9/28-vscode-plugin-retire-compiler-watch`
- **Goal:** Point `@travetto/pack` at `<pkg>/dist/` and `IndexedFile.import` / `IndexedFile.outputFile`, and generate production manifests in-process without spawning `trvc`.
- **Files:**
  - `module/pack/support/rollup/rollup-travetto-entry.ts`: Use `IndexedFile.import` (normalized to `.js`) and `/index.js` instead of `file.split('node_modules/').pop()!` and `/__index__.js`.
  - `module/pack/support/bin/operation.ts` & `module/pack/support/rollup/config.ts`: Run with `cwd = Runtime.mainSourcePath` / `Runtime.workspace.path`, resolve `entryPoint` and files via `IndexedFile.outputFile`, and call `ManifestUtil.createProductionManifest` in-process instead of spawning `trvc manifest:production`.
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc build`
  - `npx trv test module/pack/test/*.ts global-test/pack_app/test/*.ts`

#### PR-30 — Add `globalThis.__trv_imp` dynamic import hook & delete `rollup-travetto-import.ts`
- **Branch:** `v9/30-pack-trv-imp-hook`
- **Base:** `v9/29-pack-dist-paths-and-inprocess-manifest`
- **Goal:** Replace AST-walking dynamic import rewriting in `@travetto/pack` with a single `globalThis.__trv_imp?.(id) ?? import(id)` dispatch hook in `Runtime.importFrom`.
- **Files:**
  - `module/runtime/src/context.ts`: Route `Runtime.importFrom`'s final `import(location)` through `globalThis.__trv_imp` per Section 2.7.
  - `module/pack/support/rollup/rollup-travetto-entry.ts`: Register the generated bundle's dynamic specifier lookup table on `globalThis.__trv_imp`.
  - Delete `module/pack/support/rollup/rollup-travetto-import.ts` and remove its usage from `module/pack/support/rollup/config.ts`.
  - Clean `estree-walker` and `magic-string` from `module/pack/package.json` if no longer referenced.
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc build`
  - `npx trv test module/pack/test/*.ts global-test/pack_app/test/*.ts module/runtime/test/*.ts`

#### PR-31 — Migrate `@travetto/pack` from Rollup to Rolldown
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
  - `npx trv test module/pack/test/*.ts global-test/pack_app/test/*.ts`

#### PR-32 — Add unbundled `pack:docker` mode
- **Branch:** `v9/32-pack-unbundled-docker`
- **Base:** `v9/31-pack-migrate-rollup-to-rolldown`
- **Goal:** Enable unbundled Node/Docker deploys from pre-compiled `dist/` + `exports` (using `node <main>/dist/...js` + pruned production `node_modules`).
- **Files:**
  - `module/pack/support/cli.pack_docker.ts` & `module/pack/support/bin/operation.ts`: Add unbundled staging mode assembling workspace `dist/` + pruned production dependencies and updating generated `Dockerfile` `CMD` to run `node` directly.
  - `module/pack/test/`: Verify generated Docker staging directory structure and entrypoint command.
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc build`
  - `npx trv test module/pack/test/*.ts`

#### PR-33 — Update `@travetto/repo` publish pipeline for `dist/` validation
- **Branch:** `v9/33-repo-publish-dist-validation`
- **Base:** `v9/32-pack-unbundled-docker`
- **Goal:** Ensure `trv repo:publish` builds `dist/`, validates packed tarballs (`npm pack --dry-run`) contain `dist/*.js` + `dist/*.d.ts` + `dist/*.js.map` (with `inlineSources`) and exclude raw `src/` / `test/` / `dist/**/*.d.ts.map`, and publishes directly from `module.sourcePath`.
- **Files:**
  - `module/repo/support/cli.repo_publish.ts`, `module/repo/support/bin/package-manager.ts`, `module/repo/test/`: Add clean build step + tarball assertion helper.
- **Verify:**
  - Run dry-run publish / tarball check (`npm pack --dry-run`) on `@travetto/manifest`, `@travetto/transformer`, `@travetto/web-rpc`, `@travetto/cli`.
  - `npm run format && npm run lint`
  - `npx trv test module/repo/test/*.ts`

#### PR-34 — Enable pnpm (`active: true`) and validate across package managers
- **Branch:** `v9/34-multi-pm-and-pnpm-validation`
- **Base:** `v9/33-repo-publish-dist-validation`
- **Goal:** Activate pnpm support in `@travetto/manifest` and verify full end-to-end smoke matrix across npm (hoisted & `--install-strategy=nested`), Yarn, pnpm, and Bun.
- **Files:**
  - `module/manifest/src/types/package.ts`: Set `pnpm` `active: true`.
  - `module/repo/support/bin/package-manager.ts`: Verify/fix pnpm install/publish flags if needed.
  - Run an automated smoke test packing `@travetto/*` tarballs into temp consumer fixtures installed via `npm --install-strategy=nested` and `pnpm`, verifying `trvc build`, `trv test`, `trv pack`, and `web-rpc` client generation.
- **Verify:**
  - Full test suite across monorepo (`npm test`) and lint (`npm run format && npm run lint`).
