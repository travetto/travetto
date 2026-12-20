# Travetto `tsc` Facade Execution Runbook: 6-PR Linear Stack

> **Companion to:** [`tsc-facade.md`](./tsc-facade.md), [`ts71-migration.md`](./ts71-migration.md), and [`precompiled-package-publishing-stack.md`](./precompiled-package-publishing-stack.md)
> **Stack Root:** `feat/ts71-migration`
> **Target Audience:** Execution models. Every PR below is sized to one coherent change, specifies exact files and symbols, includes literal templates where needed, and defines exact verification gates.

---

## Key Decisions & Revisions from Review

- **Unified `outputFolder` via `ManifestContext.build.outputFolder`:** Default `'dist'`, dropping dead `compilerUrl`. `@travetto/manifest` never parses `tsconfig.json`; `@travetto/compiler` parses `tsconfig.json` `outDir` and passes it into `ManifestUtil.buildManifest(context)` and `CompilerUtil.clearCaches(context, true)` via `context.build.outputFolder`.
- **Native Node strip-types self-hosting:** `module/compiler/bin/trvc.js` includes a ~15-line fallback when `../dist/support/invoke.js` is absent, registering a `resolve` hook for sibling `@travetto/*` `.ts` sources (zero `load` hook needed — verified under Node `v26.15.0` that `invoke.ts` and all 9 transformers load natively with zero warnings). `module/cli/bin/trv.js` checks `TRV_AUTO_BUILD` *before* dynamically importing `@travetto/manifest`. Delete `support/bootstrap.js`. Zero monorepo vs. consumer special-casing is needed anywhere.
- **Authentic `tsc` output:** Diagnostics use TypeScript 7.1's `tss.formatDiagnostics` / `tss.formatDiagnosticsWithColorAndContext` (`Program` already implements `FormatDiagnosticsHost`). Watch boundaries print unprefixed `[time] Starting compilation in watch mode...`, `[time] File change detected. Starting incremental compilation...`, and `[time] Found N error(s). Watching for file changes.` directly so VS Code's `$tsc` and `$tsc-watch` problem matchers work natively.
- **Keep `computeStartupDelta()` for emit builds; bypass for `--noEmit`:** Incremental emit builds keep `computeStartupDelta()` (`0.81s` no-op, orphan output cleanup, transformer invalidation). When `--noEmit` is passed, bypass the delta and run bulk Go diagnostics across the whole `Program` with zero file/manifest writes.
- **No auto-created `tsconfig.json`:** Neither `trvc` (surfaces `error TS5057`) nor `trv.js` writes a stub `tsconfig.json`. Scaffolding lives in `@travetto/llm-support` (`project-bootstrap`).
- **`watchOptions` caveat:** TypeScript 7.1's `api.parseConfigFile()` returns `parsed.watchOptions === undefined`; `parsed.raw?.watchOptions` contains only the leaf `tsconfig.json`'s settings. Inheriting `watchOptions` across `extends` is intentionally **not** implemented.
- **Simplified VS Code plugin:** Revive lightweight `CompilerWatchFeature` (`command: 'watch'`, `autoWatch: true`, status bar, `Travetto Compiler` output channel, `restart`/`stop`), fix manifest-free bin lookup + `PACKAGE_COMMAND_MAP` in `Workspace`, and drop `ready()` gates entirely (other features rely on `trvc -w` running).

---

## 1. Mandatory Execution Protocol (Every PR)

### 1.1 Git Workflow (Rebase-Only, Never Merge)

1. Always branch from the previous PR's head branch (starting from `feat/ts71-migration` for `PR-01`):
   ```bash
   git checkout -b tsc/<NN>-<slug> <base-branch>
   ```
2. Keep commits small and strictly scoped to the current PR's **Files** list. Do not bundle refactors from later PRs.
3. Never create merge commits (`git merge`). If an upstream branch in the stack moves, replay linearly:
   ```bash
   git rebase <updated-base-branch>
   # or if using gh stack:
   gh stack sync
   ```
4. Push and open each PR targeting its immediate stack predecessor:
   ```bash
   git push --force-with-lease origin tsc/<NN>-<slug>
   gh pr create --base <base-branch> --head tsc/<NN>-<slug> --title "<pr-title>"
   ```
5. **Progress & Handoff Tracking:**
   - Before pushing, mark this PR's row in [`Stack Overview Checklist`](#stack-overview-checklist) from `[ ]` to `[x]` and add any concise caveat under [`### Handoff Notes`](#handoff-notes).
   - Commit code + `[x]` checklist update, push, open PR, then update the row's `PR` column with `#<num>`, amend (`git commit --amend --no-edit`), and `git push --force-with-lease`.

### 1.2 Coding Conventions

- **No abbreviated identifiers** on new or edited identifiers (`descriptor`, `manifestIndex`, `outputFolder`, `sourceDirectory`, `packageJson`, etc.).
- **Avoid `Boolean(...)`, `Number(...)`, `String(...)` for coercion:** use `!!value`, `!value`, `+value`, `.toString()`, or `` `${value}` ``.
- **No TypeScript visibility modifiers (`private`, `protected`, `public`) or `override` keyword:** use ECMAScript public by default and `#private` fields/methods.
- **JSDoc on new public classes and methods.** Preserve unrelated comments and JSDoc.
- **Strict scope:** Never touch files outside the current PR's `Files` section unless a direct compiler error forces a caller fix.

### 1.3 Standard Verification Gate (Run Before Every Commit/Push)

Unless a PR overrides this gate:

```bash
npm run format                     # Runs trv lint:format (do NOT run bare `npx trv lint --fix`)
npm run lint                       # Runs trv lint:check (must report 0 warnings, 0 errors)
npx trvc build                     # (Use `npx trvc -b` starting at PR-04)
npx trv test '<targeted-glob>'     # Quote globs so zsh does not expand multiple files
```

> **Note:** Bare `npx trv lint --fix` fails in this monorepo because the registered CLI commands are `trv lint:format` and `trv lint:check` (exposed via `npm run format` and `npm run lint`).

---

## 2. Copy-Pasteable Contracts, Schemas & Templates

### 2.1 `ManifestContext.build` Contract (`module/manifest/src/types/context.ts`)

```ts
  build: {
    /** Relative output folder for compiled workspace modules */
    outputFolder: string;
    /** Location of development-time tool output */
    toolFolder: string;
  };
```

- `compilerUrl` is removed from `ManifestContext.build`, `getManifestContext`, and test fixtures.
- `getManifestContext` (`module/manifest/src/context.ts`) populates:
  ```ts
  const buildContext: ManifestContext['build'] = {
    outputFolder: toPosix(build.outputFolder ?? 'dist'),
    toolFolder: toPosix(build.toolFolder ?? '.trv/tool')
  };
  ```
- External non-workspace packages (`node_modules/*`) continue using `'dist'` (published packages do not carry workspace `outputFolder` overrides).

### 2.2 `module/compiler/support/cli.ts` Parser Contract & Flag Table

| Input | Result |
|---|---|
| *(none)* / `-b` / `--build` | `{ mode: 'build', noEmit: false, warnings: [] }` |
| `-w` / `--watch` | `{ mode: 'watch', noEmit: false, warnings: [] }` |
| `--clean` *(alone or combined with `-b` / `--build`)* | `{ mode: 'clean', noEmit: false, warnings: [] }` (clean-only, exit `0`, no build) |
| `--noEmit` | Sets `noEmit: true` (typecheck all files, skip writes and manifest rebuild) |
| `-p` / `--project <value>` | Consume `<value>` (if present and not another flag) and append warning: `-p is ignored, the compiler always targets the workspace` |
| `-h` / `--help` | `{ mode: 'build', noEmit: false, help: true, warnings: [] }` (print help and exit `0`) |
| `-v` / `--version` | `{ mode: 'build', noEmit: false, version: true, warnings: [] }` (print `@travetto/compiler` version + TypeScript version and exit `0`) |
| Any other `-*` flag or unexpected positional | Append warning: `Unknown option '<arg>' ignored` and continue |

```ts
export type CompilerCliMode = 'build' | 'watch' | 'clean';

export type CompilerCliOptions = {
  mode: CompilerCliMode;
  noEmit: boolean;
  warnings: string[];
  help?: boolean;
  version?: boolean;
};

/**
 * Parse tsc-style command-line flags for trvc
 */
export function parseArgs(argv: string[]): CompilerCliOptions;
```

- Warnings are logged through `Log.warn(...)`.
- Flags are also tolerated after `--clean`, so `trvc -b --clean` and `trvc --clean` behave identically.

### 2.3 `trvc` Exit Code Table & Watch Protocol Format

| Outcome | Exit Code | Notes |
|---|---|---|
| Clean success | `0` | Also returned by `--clean`, `--help`, `--version` |
| Fatal error (`TS5057` missing `tsconfig.json`, init failure) or errors with emit skipped (`--noEmit` or `noEmitOnError: true`) | `1` | Emit was skipped / never completed |
| Compile errors, but output was emitted (`noEmitOnError: false`, `--noEmit` false) | `2` | Matches `tsc` exit code for errors-with-output |
| `SIGINT` in watch mode | `130` | `128 + 2` |
| `SIGTERM` in watch mode | `143` | `128 + 15` |

Watch boundary lines (printed directly via `console.log` — **no** ISO timestamp or `Log` level prefix, never suppressed by `TRV_BUILD=warn` / `TRV_QUIET`):

- Initial pass: `[<localTime>] Starting compilation in watch mode...`
- Rebuild pass: `[<localTime>] File change detected. Starting incremental compilation...`
- End of every pass (including initial pass with 0 changed files):
  - 0 errors: `[<localTime>] Found 0 errors. Watching for file changes.`
  - 1 error: `[<localTime>] Found 1 error. Watching for file changes.`
  - N errors: `[<localTime>] Found N errors. Watching for file changes.`
  *(Where `N` is the total active diagnostic count across all failing files, not just the current batch.)*

Diagnostic formatting:
- Format diagnostics via `tss.formatDiagnosticsWithColorAndContext(diagnostics, program)` when `process.stdout.isTTY`, or `tss.formatDiagnostics(diagnostics, program)` otherwise (`Program` implements `FormatDiagnosticsHost`).
- Keep `IGNORING_DIAGNOSTIC_PREFIXES` / `IGNORED_DIAGNOSTIC_SUBSTRINGS` filtering from `module/compiler/src/emit.ts` before formatting.
- Write formatted diagnostics directly to stdout/stderr without `Log`'s `<ISO> error ` prefix so VS Code's `$tsc` / `$tsc-watch` matchers anchor cleanly at line start.

### 2.4 `module/compiler/bin/trvc.js` Exact Template

```js
#!/usr/bin/env node
// @ts-check
import { existsSync } from 'node:fs';
import module from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const distInvoke = new URL('../dist/support/invoke.js', import.meta.url);
let target = distInvoke;

if (!existsSync(distInvoke)) {
  const modulesRoot = fileURLToPath(new URL('../..', import.meta.url));
  module.registerHooks({
    resolve: (specifier, context, nextResolve) => {
      try {
        return nextResolve(specifier, context);
      } catch (error) {
        if (specifier.startsWith('@travetto/')) {
          const [, packageName, ...subpathParts] = specifier.split('/');
          if (packageName) {
            const candidate = path.join(modulesRoot, packageName, subpathParts.length ? subpathParts.join('/') : 'index.ts');
            if (existsSync(candidate)) {
              return { url: pathToFileURL(candidate).href, shortCircuit: true };
            }
          }
        }
        throw error;
      }
    }
  });
  target = new URL('../support/invoke.ts', import.meta.url);
}

const { invoke } = await import(target.href);
await invoke(...process.argv.slice(2));
```

*(Note: verify in PR-04 whether Node emits any experimental strip-types warning; all 9 transformers and `invoke.ts` are pure erasable TS with zero decorators/enums/JSX.)*

### 2.5 `module/cli/bin/trv.js` Exact Template

```js
#!/usr/bin/env node
// @ts-check
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const IS_TRUE = /^(true|yes|on|1)$/i;

if (IS_TRUE.test(process.env.TRV_AUTO_BUILD ?? '')) {
  let compilerPackage;
  try {
    compilerPackage = createRequire(path.join(process.cwd(), 'package.json')).resolve('@travetto/compiler/package.json');
  } catch {
    compilerPackage = createRequire(import.meta.url).resolve('@travetto/compiler/package.json');
  }
  const trvc = path.resolve(path.dirname(compilerPackage), 'bin/trvc.js');
  const result = spawnSync(process.argv0, [trvc, '-b'], { stdio: 'inherit' });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
  delete process.env.TRV_AUTO_BUILD;
}

const { getManifestContext, ManifestIndex, ManifestUtil } = await import('@travetto/manifest');
const context = getManifestContext();
const manifestLocation = ManifestUtil.getManifestLocation(context, context.main.name);
const failNotBuilt = () => {
  console.error('Workspace is not built, run `trvc -b` (or set `TRV_AUTO_BUILD=true`)');
  process.exit(1);
};
if (!existsSync(manifestLocation)) {
  failNotBuilt();
}
process.env.TRV_MANIFEST = manifestLocation;
const entry = new ManifestIndex(manifestLocation).getFromImport('@travetto/cli/support/entry.trv.ts')?.outputFile;
if (!entry || !existsSync(entry)) {
  failNotBuilt();
}
process.argv = [process.argv0, entry, ...args];
await import(pathToFileURL(entry).href);
```

- Handles `TRV_AUTO_BUILD` **before** importing `@travetto/manifest`, so even right after `trvc --clean` in this monorepo (when `module/manifest/dist/` does not exist), `TRV_AUTO_BUILD=true trv ...` spawns `trvc -b` (which self-hosts via strip-types), builds everything, deletes `TRV_AUTO_BUILD` so child `trv` processes never rebuild, and then dynamically imports `@travetto/manifest` from freshly built `dist/`.
- Resolves `@travetto/compiler/package.json` from `process.cwd()` first (required under strict pnpm because `@travetto/compiler` is only a `devDependency` of `@travetto/cli`).
- Note: verify in PR-04 how `bin/trv.js` behaves in an unbuilt monorepo when `@travetto/manifest`'s `exports` points to `./dist/index.js` and `TRV_AUTO_BUILD` is **not** set — if `import('@travetto/manifest')` throws `ERR_MODULE_NOT_FOUND`, catch it and invoke `failNotBuilt()`.

### 2.6 `module/llm-support/resources/snippets/code/project-bootstrap.tsconfig.json.tpl`

```json
{
  "extends": "@travetto/transformer/tsconfig.trv.json"
}
```

---

## 3. 6-PR Linear Stack (`PR-01` to `PR-06`)

### Stack Overview Checklist

| PR | Status | PR # | Branch | Base | One-Line Summary |
| :-- | :-- | :-- | :--- | :--- | :--- |
| `PR-01` | `[x]` | `#636` | `tsc/01-manifest-output-folder` | `feat/ts71-migration` | Unify `outputFolder` in `ManifestContext.build` and drop dead `compilerUrl` |
| `PR-02` | `[x]` | `#637` | `tsc/02-compiler-tsc-core-alignment` | `feat/ts71-migration` | Align `@travetto/compiler` core with `tsc` (diagnostics, watch protocol, exit codes, `--noEmit`, tsconfig source-of-truth, `outDir`, `watchOptions`) |
| `PR-03` | `[x]` | `#638` | `tsc/03-runtime-env-and-pack-manifest` | `feat/ts71-migration` | Add `TRV_AUTO_BUILD` to `@travetto/runtime` and move `manifest:production` to `@travetto/pack` |
| `PR-04` | `[x]` | `#639` | `tsc/04-trvc-facade-and-trv-loader` | `feat/ts71-migration` | Switch `trvc` to tsc CLI facade with strip-types self-hosting, replace `trv.js` with fast loader, delete `support/bootstrap.js`, update root scripts & `repo:publish` |
| `PR-05` | `[x]` | `#640` | `tsc/05-vscode-plugin-watch-facade` | `feat/ts71-migration` | Fix manifest-free bin resolution in `vscode-plugin`, update tasks to `-b`/`-w`, revive lightweight `CompilerWatchFeature` |
| `PR-06` | `[x]` | `#641` | `tsc/06-llm-support-scaffolding-and-docs` | `feat/ts71-migration` | Scaffold `tsconfig.json` in `@travetto/llm-support`, update CI templates & `INSTRUCTIONS.md`, regenerate docs & run E2E verification |

### Handoff Notes

- **PR-01:** Exported `DEFAULT_OUTPUT_FOLDER = 'dist'` from `module/manifest/src/context.ts` so `'dist'` lives in one place in `@travetto/manifest`; `PackageModuleVisitor` uses `pkg.travetto?.build?.outputFolder ?? DEFAULT_OUTPUT_FOLDER` for external modules. Removed `ManifestModuleUtil.getRelativeOutputFolder` and changed `ManifestModuleUtil.resolveInPlaceOutputFile(sourcePath, outputPath, folder, relativeFile, fileType)` to take the resolved `outputPath` directly; `#scanExternalModule` scans `path.resolve(ctx.workspace.path, module.outputFolder)`. Updated stale `outputFolder: 'node_modules/...'` fixtures in `module/manifest/test/manifest-index.ts`, `module/compiler/test/state.ts`, and `module/test/test/duration.ts`. Note: `npm run format` reformats unrelated files under `related/vscode-plugin/`; restore any unrelated formatting churn before committing.
- **PR-02:** Added `CompilerProgram.readWorkspaceConfig(workspacePath, fallbackOutputFolder)` (throws `error TS5057` when `tsconfig.json` is missing, extracts relative `outDir` and leaf `watchOptions`), `CompilerEmitUtil.resolveExitCode` / `normalizeWatchIgnores` / `formatDiagnosticsForDisplay` / `collectProgramDiagnostics`, and `CompilerState.checkAllFiles` / `getFormatDiagnosticsHost` / `getTotalErrorCount` / `getOutputFolder` / `getNoEmitOnError` / `getWatchOptions`. `TRV_COMPILER_WATCH` fallback stays intact in `module/compiler/src/compiler.ts` for PR-04 to remove alongside `support/bootstrap.js`. Updated `verifyUntouchedSourceFilePreservesIdentity` fixture in `module/compiler/test/state.ts` from `NodeNext` to `ESNext`/`bundler`. In PR-04, `invoke.ts` `clean` can reuse `CompilerProgram.readWorkspaceConfig` (falling back to `ctx.build.outputFolder` if `tsconfig.json` is absent) before calling `CompilerUtil.clearCaches`.
- **PR-03:** Added `TRV_AUTO_BUILD: boolean` to `EnvData` in `module/runtime/src/trv.d.ts`, implemented `ManifestProductionCommand` in `module/pack/support/cli.manifest_production.ts` (`trv manifest:production [output]`), updated `PackOperation.writeManifest` eject script to emit `TRV_AUTO_BUILD=true` + `trv manifest:production`, and added unit tests in `module/pack/test/manifest.ts`. Old `trvc manifest:production` stays in `module/compiler/support/invoke.ts` until PR-04 removes it.
- **PR-04:** Implemented `parseArgs`/`formatHelp`/`formatVersion` in `module/compiler/support/flags.ts` (named `flags.ts` instead of `cli.ts` because `CliCommandRegistryIndex` matches `support/cli.*` as a `@CliCommand()` module), rewrote `module/compiler/support/invoke.ts` for `build`/`watch`/`clean` (with `tsconfig.json` fallback during clean), dropped `TRV_COMPILER_WATCH` from `compiler.ts`, added strip-types self-hosting fallback to `module/compiler/bin/trvc.js`, replaced `module/cli/bin/trv.js` with zero-compiler loader + `TRV_AUTO_BUILD` (catching `ERR_MODULE_NOT_FOUND` on unbuilt workspaces), deleted `support/bootstrap.js`, and updated `cli.repo_publish.ts` and root `package.json`. Added `"skipLibCheck": true` to `module/transformer/tsconfig.trv.json` so whole-program `trvc -b --noEmit` skips third-party `node_modules/*.d.ts` / `lib.esnext.temporal.d.ts` conflicts.
- **PR-05:** Added manifest-free `Workspace.resolvePackageCommand` + `PACKAGE_COMMAND_MAP` in `related/vscode-plugin/src/core/workspace.ts`, updated `CompilerTaskFeature` to `-w`/`-b` (with legacy `watch`/`build` mapping in `resolveTask`), added lightweight `CompilerWatchFeature` (`command: 'watch'`, `priority: 1`, `autoWatch: true`, status bar + `Travetto Compiler` output channel, `restart`/`stop`, zero `ready()` gates), and updated `related/vscode-plugin/package.json` scripts/config/commands. Bundling fix: switched `vscode:prepublish` to `TRV_AUTO_BUILD=true trv pack -sm -e travetto-plugin/support/entry.launch -b bundle` and `"main"` to `./bundle/travetto-plugin.js` (with `dist/` added to `related/vscode-plugin/.vscodeignore` and `related/vscode-plugin/bundle` added to `.gitignore`) so `PackOperation.clean` no longer deletes `trvc`'s in-place `related/vscode-plugin/dist/`.
- **PR-06:** Added `project-bootstrap.tsconfig.json.tpl` and wired `execProjectBootstrap` to emit `tsconfig.json` at workspace root (single-repo and monorepo), updated all 6 CI workflow templates and both `maintainer`/`consumer` `INSTRUCTIONS.md`, updated `module/compiler/DOC.tsx` for the `tsc` facade, and regenerated `module/compiler`, `module/manifest`, and `module/runtime` docs cleanly. Reverted `module/pack` docs (sandbox blocks `/var/run/docker.sock` for `pack:docker` doc sample), `module/cli`/`module/doc`/`module/web-http` docs (pre-existing `doc-exec` bug where `doc/` compiles to `.trv/test/doc/` instead of `dist/doc/`), and unrelated `pnpm` header diffs across untouched modules. Also restored source-map enablement in `module/cli/bin/trv.js` (matching `CommonUtil.enableSourceMaps()`) after `stackTraceToPartsRealTrace` caught it missing from the PR-04 loader rewrite. Defaulted `TRV_AUTO_BUILD` to `true` in `CI` and for `pack`, `pack:*`, `lint`, `lint:*`, and `test` (not `test:*`) in `module/cli/bin/trv.js` (setting `TRV_AUTO_BUILD=false` for child processes after building).

---

### PR-01 — Unify `outputFolder` in `ManifestContext.build` and drop dead `compilerUrl`
- **Branch:** `tsc/01-manifest-output-folder`
- **Base:** `feat/ts71-migration`
- **Goal:** Thread `outputFolder` cleanly through `ManifestContext.build` → `ManifestModule.outputFolder` → `ManifestIndex` / `resolveInPlaceOutputFile` without adding any `tsconfig.json` parsing to `@travetto/manifest`, and remove dead `compilerUrl` + stale `vscode-plugin` `outputFolder: "out"`.
- **Files:**
  - `module/manifest/src/types/context.ts`: Replace `compilerUrl: string` with `outputFolder: string` in `ManifestContext.build` (Section 2.1).
  - `module/manifest/src/context.ts`: Remove `toPort` helper and `compilerUrl`; set `outputFolder: toPosix(build.outputFolder ?? 'dist')`.
  - `module/manifest/src/dependencies.ts`: In `PackageModuleVisitor.#create` (line 49), compute `outputFolder = path.join(sourceFolder, (workspace ?? this.#workspaceModules[pkg.name] === sourcePath) ? this.#ctx.build.outputFolder : 'dist')`.
  - `module/manifest/src/module.ts`: Update `ManifestModuleUtil.resolveInPlaceOutputFile` (line 89) to accept an optional `outputFolder = 'dist'` parameter and replace hardcoded `'dist'` (line 102) with `outputFolder`. Keep external scan at line 264 hardcoded to `'dist'`.
  - `module/manifest/src/manifest-index.ts`: In `#moduleFiles` (line 77) and `#index` (line 99), derive the module's relative output folder from `module.outputFolder` (strip leading `module.sourceFolder` prefix if present, fallback `'dist'`), pass it to `resolveInPlaceOutputFile`, and compute `outputPath = path.resolve(this.#manifest.workspace.path, module.outputFolder)`.
  - `module/compiler/src/state.ts`: In `registerInput` (line 376), pass the module's relative output folder (matching `ManifestIndex`) to `resolveInPlaceOutputFile`.
  - `related/vscode-plugin/package.json`: Remove stale `"travetto": { "build": { "outputFolder": "out" } }` (line 54) left over from before PR-21.
  - Test fixtures replacing `compilerUrl` with `outputFolder: 'dist'`:
    - `module/manifest/test/manifest-index.ts` (lines 28, 281, 371, 509, 521, 551) + add a unit test verifying custom `build.outputFolder: 'build-out'` flows to `IndexedModule.outputPath` and `IndexedFile.outputFile` for workspace modules while external modules remain at `dist`.
    - `module/compiler/test/state.ts` (lines 22, 132, 221, 326, 384, 434, 499, 609, 683, 748, 820, 894)
    - `module/test/test/duration.ts` (line 15)
    - `module/test/test/impact.ts` (line 36)
    - `module/transformer/test/resolver.ts` (lines 19, 257)
    - `module/watch/test/watcher.ts` (lines 40, 103, 151)
- **Do NOT touch:** `tsconfig.json` parsing (PR-02), `support/invoke.ts` (PR-04), `module/manifest/README.md` / `DOC.html` (PR-06).
- **Verify:**
  - `git grep -n "compilerUrl" -- ':!notes/' ':!archived/' ':!related/travetto.github.io/' ':!module/manifest/README.md' ':!module/manifest/DOC.html'` returns 0 matches.
  - `npm run format && npm run lint`
  - `npx trvc build`
  - `npx trv test 'module/manifest/test/*.ts' 'module/compiler/test/*.ts' 'module/transformer/test/*.ts' 'module/watch/test/*.ts'`

---

### PR-02 — Align `@travetto/compiler` core with `tsc`
- **Branch:** `tsc/02-compiler-tsc-core-alignment`
- **Base:** `tsc/01-manifest-output-folder`
- **Goal:** Switch compiler diagnostics, watch protocol, exit codes, `--noEmit`, tsconfig source-of-truth (`TS5057` on missing tsconfig, `outDir` → `context.build.outputFolder`), `clearCaches`, and leaf `watchOptions` to match `tsc` — while keeping `support/invoke.ts` commands intact so nothing breaks yet.
- **Files:**
  - `module/transformer/tsconfig.trv.json`: Add `"module": "ESNext"` (`allowJs: true` and `moduleResolution: "bundler"` are already set; `"noEmit": true` stays as the accidental-`tsc` guard).
  - `module/compiler/src/types.ts`: Preserve `code?: number` and optional `raw?: tss.Diagnostic` on `CompilerDiagnosticItem` (so formatting can delegate directly to `tss.formatDiagnostics` / `tss.formatDiagnosticsWithColorAndContext`).
  - `module/compiler/src/program.ts`:
    - In `#initCompilerOptions`: **Stop auto-creating `tsconfig.json`**. If `!fs.existsSync(tsconfigFile)`, throw an error with message `error TS5057: Cannot find a tsconfig.json file at the specified directory: ${this.#manifest.workspace.path}`.
    - Remove hardcoded `allowJs`, `module`, and `moduleResolution` overrides (keep runtime overrides for `paths`, `rootDir`, `sourceRoot`, `noEmit: this.#noEmit`, and `outDir: options.outDir ?? path.resolve(this.#manifest.workspace.path, 'dist')`).
    - Expose `getWatchOptions()` reading leaf `parsed.raw?.watchOptions` (`excludeDirectories`, `excludeFiles`) — document the intentional caveat that inherited `watchOptions` across `extends` are not merged.
    - Expose `getOutputFolder()` returning `path.relative(this.#manifest.workspace.path, this.#compilerOptions.outDir) || 'dist'` (or `'dist'` when unset/external).
    - Expose `getNoEmitOnError()` returning `!!this.#compilerOptions.noEmitOnError`.
  - `module/compiler/src/emit.ts`:
    - Retain `raw: diagnostic` (or return filtered `tss.Diagnostic[]`) in `formatDiagnostics`.
    - Add `formatDiagnosticsForDisplay(diagnostics, host, useColor)` delegating to `tss.formatDiagnosticsWithColorAndContext` / `tss.formatDiagnostics`.
    - Add `checkOnly` path (for `--noEmit`): skip `getDeclarationEmit`, `getJavaScriptEmit`, and `AstPatcher`; support fetching bulk `program.getSyntacticDiagnostics()` + `program.getSemanticDiagnostics()` across the whole `Program`.
  - `module/compiler/src/state.ts`:
    - Pass `noEmit` option through to `CompilerProgram`.
    - Expose `getTotalErrorCount()` summing diagnostic counts across `#failures.values()` (so watch summary reports total active errors, not just batch errors).
    - Expose `formatDiagnostics(diagnostics)` using active `Program` as `FormatDiagnosticsHost`.
    - Propagate `context.build.outputFolder` from `CompilerProgram.getOutputFolder()` into `rebuildManifests()`.
  - `module/compiler/src/util.ts`:
    - In `clearCaches(context, deleteOutput)`: remove each root's `path.resolve(root, context.build.outputFolder)` and `path.resolve(root, '.trv/test')` instead of hardcoded `'dist'`. Keep the `TRV_ROLE !== 'test'` guard and manifest/workspaces cleanup.
    - In `computeStartupDelta(index)`: scan `indexedModule.outputPath` (already backed by `outputFolder` from PR-01) and `.trv/test`.
  - `module/compiler/src/compiler.ts`:
    - Add explicit `noEmit?: boolean` option to `Compiler.main(options)`.
    - Parse `tsconfig.json` before `ManifestUtil.buildManifest(context)` (and before constructing `WorkspaceWatcher` so `watchOptions` can be passed in) — derive `outputFolder` from `parsed.options.outDir` (relative to `context.workspace.path`, fallback `context.build.outputFolder`) and pass `{ ...context, build: { ...context.build, outputFolder } }`. Note: share a helper with `CompilerProgram` or initialize a lightweight `API` parse step for `build`, `watch`, and `clean`.
    - When `noEmit` is `true`: bypass `computeStartupDelta()`, run bulk Go diagnostics across the whole `Program`, skip deleting orphaned outputs, skip writing outputs, and skip `rebuildManifests()`.
    - Emit unprefixed tsc watch lines (`Starting compilation in watch mode...`, `File change detected. Starting incremental compilation...`, `Found N error(s). Watching for file changes.`) even when `changedFiles.length === 0` on initial watch startup, using `this.#state.getTotalErrorCount()` on every pass.
    - Exit codes per Section 2.3: `0` success, `1` fatal / `TS5057` / errors with emit skipped (`noEmit || noEmitOnError`), `2` errors with output emitted, `130` on `SIGINT`, `143` on `SIGTERM`.
    - Normalize `watchOptions.excludeDirectories` (e.g., `**/out` → both `**/out` and `**/out/**`) and append `excludeFiles` before passing `ignores` to `WorkspaceWatcher`.
    - Remove `process.env.TRV_COMPILER_WATCH` fallback (wait — keep `TRV_COMPILER_WATCH` removal in PR-04 alongside `support/bootstrap.js` deletion so `bootstrap.js` stays green in PR-02!).
  - `module/compiler/test/state.ts` + new `module/compiler/test/tsc-alignment.ts`:
    - Update the 7 inline scratch `tsconfig.json` fixtures in `module/compiler/test/state.ts` (lines 121, 191, 313, 479, 584, 674, 739) if any fail after removing hardcoded `allowJs`/`module`/`moduleResolution` overrides.
    - Add unit tests covering: exit-code mapping (`0`, `1`, `2`, `130`, `143`), `TS5057` on missing `tsconfig.json`, `--noEmit` checks all files even on an already-built workspace and writes nothing, custom `outDir` flows into `ManifestContext.build.outputFolder` and `clearCaches`, tsc-format diagnostics & watch summary lines, and `watchOptions.excludeDirectories` suppression.
- **Do NOT touch:** `support/invoke.ts`, `support/cli.ts`, `bin/trvc.js`, `bin/trv.js`, `support/bootstrap.js`, `TRV_COMPILER_WATCH` fallback (all PR-04).
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc build`
  - `npx trv test 'module/compiler/test/*.ts'`
  - Check `sync-tsconfig` is unaffected (`npm run sync-tsconfig` reports 0 drift or clean output).

---

### PR-03 — Add `TRV_AUTO_BUILD` env declaration & move `manifest:production` to `@travetto/pack`
- **Branch:** `tsc/03-runtime-env-and-pack-manifest`
- **Base:** `tsc/02-compiler-tsc-core-alignment`
- **Goal:** Declare `TRV_AUTO_BUILD` on `EnvData`, add `trv manifest:production [output]` in `@travetto/pack`, and switch `PackOperation.writeManifest`'s eject script from `trvc manifest:production` to `trv manifest:production` with `TRV_AUTO_BUILD=true`.
- **Files:**
  - Before editing, capture baseline output: `npx trvc manifest:production /tmp/trv-manifest-old.json`.
  - `module/runtime/src/trv.d.ts`: Add `TRV_AUTO_BUILD: boolean;` with concise JSDoc explaining that it triggers `trvc -b` before running `trv` and is cleared for child processes.
  - `module/pack/support/cli.manifest_production.ts` **[NEW]**: `@CliCommand()` class `ManifestProductionCommand` implementing `trv manifest:production [output]`: builds the manifest from `getManifestContext()`, applies `ManifestUtil.createProductionManifest(manifest)`, and either writes to `output` (`ManifestUtil.writeManifestToFile`) or writes formatted JSON (`JSON.stringify(manifest, undefined, 2)`) to stdout.
  - `module/pack/support/bin/operation.ts`: In `writeManifest` (`config.ejectFile` branch, lines 236–244), replace `resolvePackageCommand('@travetto/compiler', 'trvc', '@travetto/pack')` + `'manifest:production'` with `resolvePackageCommand('@travetto/cli', 'trv', '@travetto/pack')` + `'manifest:production'`, and set `const env = { ...Env.TRV_MODULE.export(config.module), ...Env.TRV_AUTO_BUILD.export(true) };`.
  - `module/pack/test/` (add or extend test): Verify `ManifestProductionCommand` matches `ManifestUtil.createProductionManifest` output and eject script emits `TRV_AUTO_BUILD=true` + `trv manifest:production`.
- **Do NOT touch:** `module/compiler/support/invoke.ts` (PR-04 removes the old `trvc manifest:production`).
- **Verify:**
  - `npx trvc build`
  - `npx trv manifest:production /tmp/trv-manifest-new.json && diff -u <(jq -S 'del(.generated)' /tmp/trv-manifest-old.json) <(jq -S 'del(.generated)' /tmp/trv-manifest-new.json)` (byte-identical ignoring `generated` timestamp).
  - `npm run format && npm run lint`
  - `npx trv test 'module/pack/test/*.ts' 'module/runtime/test/*.ts'`

---

### PR-04 — Switch `trvc` to `tsc` CLI facade, replace `trv.js` with fast loader, delete `support/bootstrap.js`
- **Branch:** `tsc/04-trvc-facade-and-trv-loader`
- **Base:** `tsc/03-runtime-env-and-pack-manifest`
- **Goal:** Ship the `tsc`-style `trvc` CLI with native strip-types self-hosting, replace `trv.js` with the inline zero-compiler loader + `TRV_AUTO_BUILD`, delete `support/bootstrap.js`, and update root scripts + `repo:publish`.
- **Files:**
  - `module/compiler/support/cli.ts` **[NEW]**: Implement `parseArgs`, `CompilerCliMode`, `CompilerCliOptions` per Section 2.2, plus concise `--help` and `--version` output helpers.
  - `module/compiler/support/invoke.ts`: Rewrite to call `parseArgs(input)`, log warnings via `Log.warn`, handle `help` / `version`, and switch on `mode`:
    - `clean`: resolve `outputFolder` from `tsconfig.json` (if present, else `ctx.build.outputFolder`), run `CompilerUtil.clearCaches({ ...ctx, build: { ...ctx.build, outputFolder } }, true)`, print `Clean triggered ${ctx.workspace.path}`, exit `0`.
    - `build`: `return Compiler.main({ watch: false, noEmit: options.noEmit });`
    - `watch`: `return Compiler.main({ watch: true, noEmit: options.noEmit });`
    - Remove `COMMANDS`, `showHelp`, `exec`, `manifest`, `manifest:production`, and unused imports (`ManifestIndex`, `ManifestUtil`, `pathToFileURL`, `CommonUtil.writeStdout`).
  - `module/compiler/src/compiler.ts`: Drop the `process.env.TRV_COMPILER_WATCH === 'true'` fallback so `options.watch` defaults to `false`.
  - `module/compiler/bin/trvc.js`: Replace with the Section 2.4 template (fast `dist` path + ~15-line native strip-types fallback for unbuilt monorepos).
  - `module/cli/bin/trv.js`: Replace with the Section 2.5 template (handles `TRV_AUTO_BUILD` before importing `@travetto/manifest`, pnpm-safe resolution from `process.cwd()`, strict `result.error`/`result.status !== 0` checks, catches `ERR_MODULE_NOT_FOUND` on unbuilt monorepo to print `notBuilt`).
  - `support/bootstrap.js` **[DELETE]**: No longer needed now that `bin/trvc.js` self-hosts via strip-types.
  - `module/repo/support/cli.repo_publish.ts` (line 69): Replace `['build', '--clean']` with `['--clean']` followed by `['-b']` (works identically in monorepo and external repos thanks to `trvc.js` self-hosting).
  - `package.json` (root):
    - Remove `"bootstrap"` script (or point it to `"trvc -b"`).
    - `"start": "trvc -w"`
    - `"restart": "npm ci && trvc --clean && trvc -w"`
    - Prefix `"pretest"`, `"test"`, `"lint"`, and `"format"` with `TRV_AUTO_BUILD=true ` (e.g., `"test": "TRV_AUTO_BUILD=true trv test -f tap-summary"`).
  - `module/compiler/test/cli.ts` **[NEW]**: Unit tests for `parseArgs` covering default, `-b`, `--build`, `-w`, `--watch`, `--clean`, `-b --clean`, `--noEmit`, `-p x` / `--project=x` warning & value consumption, `--help`, `--version`, and unknown flag warnings.
- **Do NOT touch:** `related/vscode-plugin/*` (PR-05), `module/llm-support/*` and docs (PR-06).
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc --clean && npx trvc -b` *(critical self-hosting check: must rebuild cleanly after deleting `module/compiler/dist` and `module/manifest/dist`!)*
  - `npx trvc -b -p foo --bogus` *(expect 2 warnings and exit 0)*
  - `npx trvc -b --noEmit` *(exit 0, no extra writes)*
  - Start `npx trvc -w`, confirm `[time] Starting compilation in watch mode...` and `Found 0 errors. Watching for file changes.`, send `SIGINT`, confirm exit code `130`.
  - Scratch consumer workspace (no `tsconfig.json`): `trvc -b` fails with `TS5057` and exit `1`; bare `trv` fails with not-built message and exit `1`. Add `tsconfig.json`: bare `trv` fails with not-built message; `TRV_AUTO_BUILD=true trv --help` builds once and prints help.
  - `npx trv test 'module/compiler/test/*.ts' 'module/cli/test/*.ts' 'module/repo/test/*.ts'`

---

### PR-05 — Fix manifest-free bin resolution & revive lightweight `CompilerWatchFeature` in `vscode-plugin`
- **Branch:** `tsc/05-vscode-plugin-watch-facade`
- **Base:** `tsc/04-trvc-facade-and-trv-loader`
- **Goal:** Keep `trvc -w` running automatically in VS Code without `ready()` gates, fix unbuilt-workspace bin resolution, and align task/scripts with `-b`/`-w`.
- **Files:**
  - `related/vscode-plugin/src/core/workspace.ts`:
    - Add `PACKAGE_COMMAND_MAP: Record<string, string> = { trv: '@travetto/cli', trvc: '@travetto/compiler' }` (matching `module/runtime/src/exec.ts`).
    - Add manifest-free `static resolvePackageCommand(cmd: string): string` using `PackageUtil.resolvePackagePath(packageName, this.path)` + reading `package.json#bin`, so `CompilerWatchFeature` and `spawnPackageCommand` work even when `.trv/manifest.json` does not exist yet.
    - Update `spawnPackageCommand` to call `this.resolvePackageCommand(cmd)` instead of `this.workspaceIndex.resolvePackageCommand(cmd)`.
  - `related/vscode-plugin/src/feature/compiler/task/main.ts`:
    - Use `Workspace.resolvePackageCommand('trvc')`.
    - Provide `-w` and `-b` tasks directly (`isWatch = definition.command === '-w' || definition.command === 'watch'`).
    - In `resolveTask`, map legacy `'watch'` → `'-w'` and `'build'` → `'-b'` for existing user `tasks.json` files.
  - `related/vscode-plugin/src/feature/compiler/watch/main.ts` **[NEW]**:
    - `CompilerWatchFeature extends BaseFeature` with `@ActivateOn({ module: '@travetto/compiler', command: 'watch', alwaysActivate: true, priority: 1 })` *(uses `command: 'watch'` to avoid colliding with `CompilerTaskFeature`'s `command: 'trvc'` in `ActivationManager.#commandRegistry`)*.
    - On `activate`, if `vscode.workspace.getConfiguration('travetto.compiler').get('autoWatch', true)` is `true` and no `travetto` watch task is already executing, spawn `trvc -w` via `Workspace.spawnPackageCommand('trvc', ['-w'], { cwd: Workspace.path, stdio: ['ignore', 'pipe', 'pipe'] })`.
    - Pipe stdout/stderr to a `Travetto Compiler` output channel.
    - Status bar item updated from tsc watch lines:
      - `Starting compilation` / `File change detected` → `$(sync~spin) building`
      - `Found 0 errors` → `$(check) ready`
      - `Found N errors` → `$(error) errors (N)`
    - Register `restart` and `stop` commands (`travetto.compiler.watch:restart`, `travetto.compiler.watch:stop`).
    - `deactivate()` sends `SIGTERM` to the child process.
    - **No `ready()` method or gating** in `TestRunnerFeature`, `CliRunUtil`, `EmailCompilerFeature`, or `RunUtil`.
  - `related/vscode-plugin/package.json`:
    - Update scripts: `"vscode:prepublish": "trvc -b && trv pack -sm -e travetto-plugin/support/entry.launch -b dist"`, `"start": "trvc -w"`.
    - Update `taskDefinitions` description for `command` to `(e.g., -w, -b)`.
    - Add `travetto.compiler.autoWatch` (boolean, default `true`) to `contributes.configuration.properties`.
    - Add `travetto.compiler.watch:restart` and `travetto.compiler.watch:stop` to `contributes.commands` and `commandPalette`.
- **Do NOT touch:** `test/test/main.ts`, `cli/run/util.ts`, `email/editor/main.ts`, `core/run.ts` (no `ready()` gating).
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc -b`
  - `cd related/vscode-plugin && npx trv pack -sm -e travetto-plugin/support/entry.launch -b dist` (confirm extension bundles cleanly).
  - Manual reload check: status bar transitions `building` → `ready`, editing a file triggers rebuild, `autoWatch: false` spawns nothing, closing window leaves no orphan `trvc` process.

---

### PR-06 — Scaffold `tsconfig.json` in `@travetto/llm-support`, update CI templates/instructions, regenerate docs
- **Branch:** `tsc/06-llm-support-scaffolding-and-docs`
- **Base:** `tsc/05-vscode-plugin-watch-facade`
- **Goal:** Ensure generated projects include `tsconfig.json`, align CI workflow templates and agent `INSTRUCTIONS.md` with the daemonless `tsc` facade, regenerate affected module docs, and run final monorepo verification.
- **Files:**
  - `module/llm-support/resources/snippets/code/project-bootstrap.tsconfig.json.tpl` **[NEW]**: Section 2.6 template.
  - `module/llm-support/src/execute.ts`: In `execProjectBootstrap`, write `tsconfig.json` into `appDir` (for single-repo and monorepo app) using `project-bootstrap.tsconfig.json.tpl`.
  - `module/llm-support/test/execute.ts`: Assert `execProjectBootstrap` writes `tsconfig.json` extending `@travetto/transformer/tsconfig.trv.json`.
  - `module/llm-support/resources/snippets/code/`:
    - `workflow-firebase-deploy.yml.tpl`: `npx trvc build` → `npx trvc -b`.
    - `aws-lambda-package-and-deploy.yml.tpl`, `openapi-client-generation.yml.tpl`, `openapi-spec-pipeline.yml.tpl`, `pack-docker-release.yml.tpl`, `repo-version-release.yml.tpl`: Add `- run: npx trvc -b` step right after `npm ci` (before `npx trv ...`).
  - `module/llm-support/resources/llm/maintainer/INSTRUCTIONS.md` (line 4): Replace retired `trvc info` / `start` / `restart` / `stop` / auto-start daemon guidance with `npx trvc -b`, `npx trvc -w`, `npx trvc --clean`, and `TRV_AUTO_BUILD=true` (keep the `npm run format` / `npm run lint` guidance aligned if desired — only update the `Compiler` bullet unless requested).
  - `module/llm-support/resources/llm/consumer/INSTRUCTIONS.md` (line 23): Update `trvc info` / auto-start daemon bullet to `npx trvc -b` / `npx trvc -w` / `TRV_AUTO_BUILD=true`.
  - `module/compiler/DOC.tsx`:
    - Write `tsconfig.json` extending `@travetto/transformer/tsconfig.trv.json` in `DocRunUtil.createTemporaryWorkspace` output (otherwise `trvc -b` hits `TS5057`).
    - Update `['build']` → `['-b']` and `[]` → `['--help']`; update `HELP_EXTRACT_PATTERN` and prose to match the new `tsc`-facade help text and remove references to the retired Compiler Server.
  - Regenerate docs via `npx trv repo:exec -- trv doc` (updates `README.md` / `DOC.html` for `manifest`, `compiler`, `cli`, `pack`, `runtime`, and website docs).
- **Verify:**
  - `npm run format && npm run lint`
  - `npx trvc --clean && npx trvc -b`
  - `npm test` (full monorepo suite)
  - `npx trv test 'module/llm-support/test/*.ts'`
  - Verify `trv pack -e /tmp/eject.sh` eject script runs end to end in a scratch workspace.
