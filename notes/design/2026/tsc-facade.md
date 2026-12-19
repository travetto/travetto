# tsc-style facade over the Travetto compiler (v2)

## Goal Description
Make `trvc` behave like `tsc`, and make it the only way the compiler is invoked. Builds become a separate step from running. `trv` only runs by default; setting `TRV_AUTO_BUILD=true` makes `trv` build first, through the same `trv.js` code path.

Decisions from review:
1. tsc semantics for `--clean`.
2. `-p` and any unknown flag are ignored with a warning.
3. `trv` does not build. `TRV_AUTO_BUILD=true` makes `trv` run `trvc -b` in a separate process first, then the command. The variable is deleted immediately after the build so child processes don't rebuild. No separate bin.
4. `manifest:production` becomes a `trv` CLI command.
5. Old commands (`build`, `watch`, `clean`, `exec`, `manifest`) are removed outright.

### Current state
`Compiler.main` has only four direct callers:
- [invoke.ts](file:///Users/arcsine/Code/travetto/module/compiler/support/invoke.ts): `watch`, `build` and `exec`.
- [bootstrap.js](file:///Users/arcsine/Code/travetto/support/bootstrap.js): runs before anything is compiled, using Node type-stripping hooks.

Everything else already shells out to `trvc` / `trv`. After this change only `trvc` and `bootstrap.js` call `Compiler.main`.

> [!NOTE]
> `trvc` stays on the TS 7.1 native API with our transformers. It matches tsc's CLI behavior only. It does not call the real `tsc`.

### Resolved in review
- The `trv` loader is inlined in `trv.js`.
- `trv` does only fast checks, with no per-source mtime scan. This matters because test runs spawn thousands of `trv` processes.
- `manifest:production` lives in `@travetto/pack`.
- No `trvb` bin. `TRV_AUTO_BUILD=true` is set where needed (pack eject, scripts). Name detection doesn't work (see the note below).
- The VS Code plugin is revived to auto-run the watch facade (below), with `autoWatch` on by default.
- No build status file. Staleness and readiness work the way they do with plain `tsc`: existence checks in `trv`, and the standard tsc watch output for tooling.

### Why an env var rather than name detection (`trv:b`)
A script can't reliably find out which bin name it was launched under:
- `node_modules/.bin/trv` is a symlink to `module/cli/bin/trv.js` (verified here), and Node resolves symlinks, so `process.argv[1]` is always the real path `…/trv.js`.
- A `trv:b` name would need its own `bin` entry. That pointing at the same file gives the same `argv[1]`, so the file can't distinguish them. Windows `.cmd` shims and other package managers' shims lose the name as well.
- `trv:b` also collides with the CLI's `namespace:command` convention (`test:watch`, `lint:check`).

An env var is reliable on every platform and package manager, and needs no extra entry point. `TRV_BUILD` is already taken for log level, so the env var is `TRV_AUTO_BUILD`.

## User Review Required
> [!WARNING]
> Behavior change for `trv`: it no longer builds first. If the output is missing or stale, it fails with the message "Not built, run `trvc -b` (or set `TRV_AUTO_BUILD=true`)". Anything that relies on `trv` auto-building must set `TRV_AUTO_BUILD=true` or run `trvc -b` first. Known cases: the root `npm test`, `lint`, `format` and `pretest` scripts, the VS Code plugin spawns, and `ExecUtil.spawnPackageCommand('trv', …)` callers. The last group runs inside already-built workspaces, so it needs no change.

> [!IMPORTANT]
> `trv` only checks that the manifest and entry file exist (two `existsSync` calls, no scan, no status file). It will silently run old output if the workspace is stale. Staleness is the user's responsibility, as with `tsc` (run `trvc -w` or set `TRV_AUTO_BUILD=true`).

## Open Questions
None outstanding.

## Proposed Changes

### @travetto/compiler

#### [NEW] support/cli.ts
tsc-style argument parser:

| Input | Result |
|---|---|
| (none) / `-b` / `--build` | `{ watch:false, clean:false }` |
| `-w` / `--watch` | `{ watch:true }` |
| `--clean` | clean only: `clearCaches` then exit 0, no build (tsc `-b --clean` semantics) |
| `-p` / `--project <x>` | consume the value and warn: `-p is ignored, the compiler always targets the workspace` |
| `-h` / `--help`, `-v` / `--version` | print and exit 0 |
| any other flag | warn `Unknown option '<flag>' ignored` and continue |

```ts
export type CompilerCliOptions = { mode: 'build' | 'watch' | 'clean'; warnings: string[]; help?: boolean; version?: boolean };
export function parseArgs(argv: string[]): CompilerCliOptions;
```

Warnings go through the existing `Log` as `warn`. Flags are also tolerated after `--clean`, so `trvc -b --clean` and `trvc --clean` behave identically.

#### [MODIFY] support/invoke.ts
Rewritten as `parseArgs`, then a switch on `mode`:
- `clean` runs `CompilerUtil.clearCaches(ctx, true)`.
- `build` runs `Compiler.main({ watch:false })`.
- `watch` runs `Compiler.main({ watch:true })`.

Removed: the `exec`, `manifest` and `manifest:production` cases, the `COMMANDS` table, and the imports `ManifestIndex`, `ManifestUtil`, `pathToFileURL` and `CommonUtil.writeStdout`. The exit code comes from `process.exitCode` as today: 0, 1, and 2 on SIGINT.

#### [MODIFY] src/compiler.ts
Drop the `TRV_COMPILER_WATCH` env fallback. Options are explicit.

#### [MODIFY] src/emit.ts / src/log.ts (tsc watch protocol)
There is no build status file, to stay aligned with how vanilla `tsc` is used. In watch mode the compiler prints tsc's standard watch lines, which are what the editor `$tsc-watch` problem matcher and any tool already understand:
- `[time] Starting compilation in watch mode...` on the first pass.
- `[time] File change detected. Starting incremental compilation...` on each rebuild.
- `[time] Found N errors. Watching for file changes.` at the end of each pass (`Found 0 errors.` on success).

These replace the current `Watch is ready` line.

#### [MODIFY] bin/trvc.js
No change.

### @travetto/cli

#### [MODIFY] bin/trv.js
Replaces the `invoke('exec', …)` call with an inline loader. By default it does not build. With `TRV_AUTO_BUILD=true` it runs `trvc -b` first, in a separate process, and then continues in the same process. The env var is the only switch; there is no flag, so `trv`'s argument parsing is untouched.
```js
// @ts-check
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { getManifestContext, ManifestIndex, ManifestUtil } from '@travetto/manifest';

const args = process.argv.slice(2);

if (process.env.TRV_AUTO_BUILD === 'true') {
  const trvc = path.resolve(path.dirname(createRequire(import.meta.url).resolve('@travetto/compiler/package.json')), 'bin/trvc.js');
  const result = spawnSync(process.argv0, [trvc, '-b'], { stdio: 'inherit' });
  if (result.status) { process.exit(result.status); }
  delete process.env.TRV_AUTO_BUILD; // children must not rebuild
}

const ctx = getManifestContext();
const manifestLocation = ManifestUtil.getManifestLocation(ctx, ctx.main.name);
const notBuilt = () => { console.error('Workspace is not built, run `trvc -b` (or set `TRV_AUTO_BUILD=true`)'); process.exit(1); };
if (!existsSync(manifestLocation)) { notBuilt(); }
process.env.TRV_MANIFEST = manifestLocation;
const entry = new ManifestIndex(manifestLocation).getFromImport('@travetto/cli/support/entry.trv.ts')?.outputFile;
if (!entry || !existsSync(entry)) { notBuilt(); }
process.argv = [process.argv0, entry, ...args];
await import(pathToFileURL(entry).href);
```
`trv.js` imports nothing from `@travetto/compiler`. It only resolves the `trvc` bin path and spawns it, so no compiler code is loaded into `trv` and the normal path stays fast.

There is no `trvb` bin. Callers that need build-then-run set `TRV_AUTO_BUILD=true` in the environment. Because `trv.js` deletes the variable right after the build step, child `trv` processes spawned by the command do not rebuild.

#### [MODIFY] module/runtime/src/trv.d.ts (and the `Env` definition)
Declare `TRV_AUTO_BUILD: boolean` so callers can use `Env.TRV_AUTO_BUILD.export(true)`, like the existing `TRV_*` variables.

### @travetto/pack

#### [NEW] support/cli.manifest_production.ts
Command `trv manifest:production [output]`. It builds the manifest from the current workspace context and applies `ManifestUtil.createProductionManifest`. With an output path it writes the file, otherwise it writes JSON to stdout. This is the same logic as the removed `trvc` command.

#### [MODIFY] support/bin/operation.ts
In `writeManifest` for `ejectFile`, the generated script env gains `TRV_AUTO_BUILD=true`, since the eject script may run on a workspace that hasn't been built (`const env = { ...Env.TRV_MODULE.export(config.module), ...Env.TRV_AUTO_BUILD.export(true) }`). Replace the `trvc … manifest:production` command with `trv manifest:production <out>`, resolved via `resolvePackageCommand('@travetto/cli','trv','@travetto/pack')`. Env still includes `TRV_MODULE`. The in-process path is unchanged.

### VS Code plugin: auto-run the watch facade
Now that `trv` no longer builds, the plugin must keep a build running. Today it only offers manual `trvc` tasks in [compiler/task/main.ts](file:///Users/arcsine/Code/travetto/related/vscode-plugin/src/feature/compiler/task/main.ts). Its `trv test:watch` and CLI-run spawns would otherwise fail on an unbuilt workspace.

#### [NEW] src/feature/compiler/watch/main.ts
`CompilerWatchFeature`, which extends `BaseFeature` and uses `@ActivateOn({ module: '@travetto/compiler', command: 'trvc', alwaysActivate: true, priority: 1 })`. Priority 1 makes it activate before the test and CLI features.
- On `activate`, if `travetto.compiler.autoWatch` is true, spawn `node <trvc> -w` through `Workspace.spawnPackageCommand('trvc', ['-w'], { cwd: Workspace.path, stdio: ['ignore','pipe','pipe'] })`. This follows the pattern of the test feature's `#startServer`.
- Pipe stdout and stderr to a `Travetto Compiler` output channel, and show a status bar item: `$(sync~spin) building`, `$(check) ready`, `$(error) errors (n)`. State comes from the tsc watch lines above: `Starting compilation` / `File change detected` mean building, and `Found 0 errors` means ready (`Found N errors` shows the error state).
- Expose a `ready(): Promise<void>` that the test and CLI features await before spawning `trv`. It has a timeout, and on timeout it shows an error with a "Show output" action.
- Commands: `travetto.compiler.restart` and `travetto.compiler.stop`.
- `deactivate()` sends SIGTERM to the child (the compiler handles it).
- The `$tsc-watch` problem matcher keeps working because the diagnostics use tsc format. The existing watch task stays for terminal users, but the feature skips auto-start while a `travetto` watch task is running.

#### [MODIFY] src/feature/test/test/main.ts and src/feature/cli/run/util.ts
`await CompilerWatchFeature.ready()` before `spawnPackageCommand('trv', …)`.

#### [MODIFY] package.json (plugin)
Add `travetto.compiler.autoWatch` (boolean, default `true`) and the two commands to `contributes`. Change the `start` script to `trvc -w`.

### Callers and scripts
- [cli.repo_publish.ts](file:///Users/arcsine/Code/travetto/module/repo/support/cli.repo_publish.ts): `['build','--clean']` becomes `['--clean']`, then `['-b']`.
- Root [package.json](file:///Users/arcsine/Code/travetto/package.json):
  - `start` and `restart` currently call a nonexistent `trvc start`. They change to `trvc -w`.
  - `restart` becomes `npm ci && trvc --clean; npm run bootstrap && trvc -w`.
  - `test` / `lint` / `format` / `pretest` are prefixed with `TRV_AUTO_BUILD=true` (these are mac/linux npm scripts today). This is not strictly required if the workspace is already built.
- [vscode-plugin](file:///Users/arcsine/Code/travetto/related/vscode-plugin/package.json): `trvc build` becomes `trvc -b` and `trvc watch` becomes `trvc -w`. Its [task provider](file:///Users/arcsine/Code/travetto/related/vscode-plugin/src/feature/compiler/task/main.ts) and settings description are updated the same way.
- [bootstrap.js](file:///Users/arcsine/Code/travetto/support/bootstrap.js): `Compiler.main({ watch:false })`, with no env var.
- Docs: regenerate the compiler and cli READMEs and DOC output (`DOC.tsx` runs `trvc build`, which becomes `trvc -b`).
- The `trv.js` loader needs the workspace to be built. Check CI and Docker scripts for `trv` calls before a build. The pack docker flow runs the packaged output, so it is unaffected.

## Additional tsc-alignment changes (approved scope)

### @travetto/compiler
1. **Exit codes (tsc codes):** 0 = success, 1 = errors and emit skipped, 2 = errors but output generated. With `noEmitOnError: false` (our base config), compile errors give 2. SIGINT in watch mode moves from 2 to 130 (128 + SIGINT) so it doesn't collide. The `cli.ts` section's earlier "0/1" note is superseded by this. `Compiler.#shutdown` and `Compiler.main` set `process.exitCode` accordingly.
2. **tsconfig is the source of truth** ([program.ts](file:///Users/arcsine/Code/travetto/module/compiler/src/program.ts) `#initCompilerOptions`):
   - **`noEmit: true` in the presets stays.** It is a guard so a stray real `tsc` run never emits unprocessed (un-transformed) output. `trvc` explicitly overrides it to `false` (as it does today) and emits, unless the user passes `--noEmit` on the command line, in which case it typechecks only and writes nothing. In other words: the tsconfig value is the "don't use plain tsc" guard, and the CLI is the override. **This replaces the earlier proposal to flip `noEmit` in `tsconfig.trv.json`.**
   - Move the other fixed values (`allowJs`, `module: ESNext`, `moduleResolution: Bundler`) into the base tsconfig. The manifest-derived `paths`, `rootDir` and `sourceRoot` remain runtime overrides. `outDir` comes from tsconfig, with the `dist` fallback kept for configs that omit it.
   - Run `sync-tsconfig` afterwards if the base config changes.
3. **Clean uses the configured `outDir`** ([util.ts](file:///Users/arcsine/Code/travetto/module/compiler/src/util.ts) `clearCaches`): resolve `outDir` from the parsed tsconfig instead of hard-coded `dist`, for the workspace and each mono-repo module. `.trv/test`, the manifests and `workspaces.json` are still removed. The `TRV_ROLE=test` guard stays.
4. **`watchOptions`:** read `watchOptions.excludeDirectories` and `excludeFiles` from the parsed tsconfig and pass them to `WorkspaceWatcher` in `module/watch`. Defaults (`node_modules`, `.trv`, `.git`) come from the base config, which already declares them.

### @travetto/cli
5. **Missing tsconfig:** the compiler no longer writes a stub `tsconfig.json`. In `Program` it fails with tsc's message, `error TS5057: Cannot find a tsconfig.json file at the specified directory`. The stub is written by `trv.js` instead, before it invokes the build step. That is, when `TRV_AUTO_BUILD=true` and `<workspace>/tsconfig.json` is absent, `trv.js` writes `{ "extends": "@travetto/transformer/tsconfig.trv.json" }` and then spawns `trvc -b`. A plain `trv` with no tsconfig reaches the "not built" error. A direct `trvc -b` surfaces the TS5057 error.

### Not doing
- **Diagnostic flags** (`--extendedDiagnostics`, `--pretty`, `--showConfig`): skipped. Unknown flags just warn. `TRV_BUILD` stays as the log level, and the hard-coded ignored-diagnostics list stays.
- **Project references / deriving sources from tsconfig instead of the manifest:** deferred to a follow-up conversation.

## Verification additions
- Unit test for exit-code mapping (success, errors with output, SIGINT 130).
- `trvc -b --noEmit` writes nothing to `dist`. A normal `trvc -b` writes as before even though the presets set `noEmit: true`, which confirms the override.
- Set a custom `outDir` in a scratch tsconfig and check that `trvc --clean` removes it.
- Add a `watchOptions.excludeDirectories` entry and confirm that touching a file there does not trigger a rebuild.
- Remove `tsconfig.json` in a scratch workspace and check the three cases: `trvc -b` gives TS5057, a bare `trv` gives the not-built error, and `TRV_AUTO_BUILD=true trv` creates the stub and builds.

## Verification Plan
### Automated Tests
- New `module/compiler/test/cli.ts` for `parseArgs`: defaults, `-w`, `--clean`, `-p x` ignored with a warning, unknown flags warn, and `-b --clean` equal to `--clean`.
- `npm run bootstrap`, then `npx trvc -b`, `npx trvc --clean`, `npx trvc -b -p foo --bogus` (expect two warnings and a successful build), and `npx trvc -w` (starts, SIGINT exits 2).
- `npx trv --help` works after a build. After `trvc --clean`, `npx trv` fails with the "not built" message. `TRV_AUTO_BUILD=true npx trv --help` builds and then prints help. A command that spawns child `trv` processes only builds once.
- `npx trv manifest:production /tmp/m.json` is byte-identical to the output of the old `trvc manifest:production`. I'll capture the old output before changing anything.
- `npx trv test -f tap-summary` for the compiler, cli, pack and repo modules, then `npx trv lint --fix`.

### Manual Verification
- A `trv pack -e` eject script runs end to end.
- The VS Code build and watch tasks still work.
- With the plugin reloaded: `trvc -w` starts automatically, the status bar shows building, then ready, and test and CLI runs wait for ready. Editing a file triggers a rebuild, and the status flips and settles again. Stopping the extension host leaves no orphan `trvc` process.
- With `autoWatch: false`, nothing is spawned and the old behavior is unchanged.

---

# Addendum: initial analysis of not driving compilation from the manifest
Status: **analysis only, deferred to a follow-up.** Nothing here is in the scope above. It records what was found, so the follow-up starts from facts.

## Premise
Today the manifest (`ManifestUtil.buildManifest` → `ManifestIndex`) decides *what* is compiled and *where* it goes. In `trvc` every module is built every time. The idea is to stop deriving the source set from the manifest and use `tsconfig` (`include` / `exclude` / `references`) as `tsc` does, leaving the manifest as a runtime artifact only.

## What the manifest drives in the compiler today

| # | Responsibility | Where | Notes |
|---|---|---|---|
| 1 | **Module discovery** (workspace modules vs `node_modules` modules, mono-repo members) | `ManifestUtil.buildManifest`, `ManifestModuleUtil.produceModules`, `getWorkspaceModules()` | Only modules flagged `workspace` are compiled. External modules are precompiled. |
| 2 | **Root file set** | [state.ts](file:///Users/arcsine/Code/travetto/module/compiler/src/state.ts#L60-L80) `init` concatenates `bin`, `src`, `support`, `doc`, `$transformer`, `$index`, `test` files per module | This is the equivalent of tsconfig `include`. |
| 3 | **File classification** (folder key, file type, role `std`/`test`/`doc`/`compile`/`build`) | `ManifestModuleUtil.getFolderKey/getFileType/getFileRole` | `isCompilerFile` uses it to pick files that must be compiled before the rest (transformers). |
| 4 | **Output layout** | `ManifestModuleUtil.resolveInPlaceOutputFile` | In place, per module: `src`, `support`, `bin`, `$index`, `$transformer` → `<module>/dist`. `test`, `doc` → `<module>/.trv/test`. Non-TS files (json, resources, fixtures) map to themselves, so nothing is copied. |
| 5 | **Startup delta** (create / update / delete) | `CompilerUtil.computeStartupDelta` | Compares each source's mtime against its output, and scans output folders for orphans. This is the incremental mechanism: there is no `.tsbuildinfo`. |
| 6 | **Import resolution for the compiler** | [program.ts](file:///Users/arcsine/Code/travetto/module/compiler/src/program.ts#L66-L77) builds `paths` from workspace modules, and `state.ts` `#resolveWorkspaceDependency` uses `getFromImport` | Builds the dependency graph for watch invalidation. |
| 7 | **Transformer discovery** | `TransformerManager.create(manifestIndex)` | Finds `$transformer` files across modules (the `support/transformer.*.ts` convention). |
| 8 | **Manifest as output** | `rebuildManifests`, `writeDependentManifests`, `updateManifest` on watch create/delete | The runtime (`RuntimeIndex`, loader, `Runtime.*`) reads `.trv/manifest.json` to resolve modules, roles, and resources. Pack makes a production variant. |

## The tsconfig side already exists
`sync-tsconfig` ([sync-tsconfig.ts](file:///Users/arcsine/Code/travetto/module/repo/bin/sync-tsconfig.ts), run on `postinstall`) already generates, per module, the pieces that would replace #1–#4:

- `tsconfig.json` extends [tsconfig.trv-package.json](file:///Users/arcsine/Code/travetto/module/transformer/tsconfig.trv-package.json): `include` = `index.ts`, `src/**`, `bin/**`, `support/**`, `exclude` = fixtures and resources, `outDir` = `${configDir}/dist`, `composite: true`.
- `tsconfig.test.json` extends [tsconfig.trv-test.json](file:///Users/arcsine/Code/travetto/module/transformer/tsconfig.trv-test.json): `include` = `test/**`, `doc/**`, `DOC.tsx`, `outDir` = `${configDir}/.trv/test`.
- Both carry `references` mirroring the module's dependency graph. A root `tsconfig.solution.json` references every project.

So the two-output split (`dist` vs `.trv/test`) is expressible as two tsconfigs per module, which is how `tsc -b` would do it.

## Sketch of the alternative
```ts
// instead of: manifestIndex.getWorkspaceModules().flatMap(module => module.files.src …)
const { fileNames, options, projectReferences } = api.parseConfigFile(solutionTsconfig);
// walk projectReferences recursively, one parseConfigFile per project,
// each project contributes { rootFiles, outDir, role (package | test) }
```
- Root files and `outDir` per project come from `parseConfigFile`, not from the manifest.
- Output path = `outDir` + path relative to `rootDir`, with the `.ts` → `.js` rename (what `tsc` computes).
- `references` give the build order and the dependency graph, replacing `#resolveWorkspaceDependency` for invalidation.
- Incremental: either keep the mtime delta (against tsconfig-derived outputs) or adopt `.tsbuildinfo`, which `-b` / `composite` already use.

## What would not change
- **The compiler itself stays ours.** TS 7 has no transformer plugin hook, so the real `tsc` cannot run the Travetto transforms. `trvc` keeps using the TS 7.1 API. The change is where the root files and output directories come from, not who emits.
- **The manifest is still needed at runtime** (#8): module list, roles, resource lookup, and the loader all read it. The change is to *generate it after/alongside* compilation from the same tsconfig-derived project list (or from a scan of the emitted layout), instead of using it as compile input. Whether it should exist at all is a bigger question: you said you'd discourage manual manifest use, which is compatible, but the runtime still has to resolve modules somehow.

## Findings that bear on the decision
1. **Roles and `$transformer` ordering (#3, #7).** Transformers must be compiled and loaded before the files they transform. Today `isCompilerFile` (module role `compile` plus folder type) drives that. With tsconfig `include` there is no role concept, so we need either a convention (a dedicated `tsconfig.transformer.json` / a project reference marked as `compile`) or to keep reading `package.json` `travetto.roles` (which is not manifest-derived, so that is fine).
2. **External vs workspace modules (#1).** `workspace: true` is set during manifest build by comparing against the pnpm/npm workspace list. In tsc terms this is "projects in the solution vs `node_modules` dependencies". Precompiled external packages resolve through `exports` → `dist`, which standard `moduleResolution: bundler` handles, so `paths` generation (#6) may become unnecessary for them. Mono-repo members rely on `paths` today because their `dist` may not exist yet. With `references` + `composite`, `tsc` resolves a referenced project's source to its declared output, which would replace it.
3. **`noEmit` / `emitDeclarationOnly` in the presets.** The package preset has `emitDeclarationOnly: true` and the test preset `noEmit: true`, because they exist for IDEs and `tsc -b` typechecking. Our compiler emits JS and `.d.ts` itself, so it currently ignores per-module tsconfigs (it parses only the workspace `tsconfig.json`). Driving from them means defining what the per-project flags mean for `trvc` (for example: `emitDeclarationOnly` / `noEmit` are IDE hints, and `trvc` always emits JS unless `--noEmit` is passed). This also interacts with the **`noEmit` change in item 2** and the **`outDir`-based clean in item 3** of the approved scope: those two items currently read the workspace tsconfig. The workspace-level `outDir` is not where module output actually lands (modules emit to their own `dist` / `.trv/test`), so item 3 should iterate each project's `outDir` once projects come from tsconfig. Until then it only covers the workspace-level `dist` plus the existing hard-coded `.trv/test` removal.
4. **Performance.** Today it is a single TS program over all workspace files (one snapshot, incremental via `fileNotifications`). Per-project programs, as `tsc -b` does, would cost more memory and lose cross-module checker sharing, and the transformer manager wants one checker. The likely design is still **one program whose roots are the union of all projects' `fileNames`**, using references only for ordering and metadata, not separate programs.
5. **Non-TS assets (#4).** No copy step exists today, since the output path of a non-TS file is the source path. That keeps working unchanged. Only `.ts`/`.tsx`/`.js` emission needs the tsconfig-derived output path.
6. **Watch (#8).** `WorkspaceWatcher` feeds create/delete events into `ManifestUtil.updateManifest` and then `markCreated`/`markDeleted`. The alternative is to re-evaluate the tsconfig `include` globs on create/delete (tsc `--watch` does exactly this), which would also give `watchOptions` (item 4) a natural home.
7. **Staleness check on `trv` (this PR).** Orthogonal. `trv.js` only needs the manifest and entry file to exist, as designed above.

## Open questions for the follow-up
- Keep generating the manifest (as compile *output*), or replace it with something derived at runtime from the emitted layout and `package.json`?
- Single combined program with tsconfig-derived roots (recommended), or true per-project programs?
- How should compile-time roles (transformer ordering) be expressed without the manifest: `package.json` roles, a dedicated tsconfig, or a convention on folder names?
- Should `.tsbuildinfo` replace `computeStartupDelta`, or should the mtime delta stay (it also handles deleted-source cleanup, which `tsc -b` does not do)?
- Does `sync-tsconfig` become a required, checked-in build input (rather than a `postinstall` convenience), and does the workspace `tsconfig.solution.json` become the entry point instead of `tsconfig.json`?

## Suggested follow-up outline
1. Make `trvc` parse the solution tsconfig and every referenced project, and compute roots and outputs, behind a flag, comparing the result with the manifest-derived list in a debug check (they should be identical).
2. Switch root-file and output-path derivation to the tsconfig-derived data. Keep the manifest generation and the transformer discovery as they are.
3. Move manifest generation after compilation, then decide on its future.
4. Move watch create/delete handling to tsconfig globs, and add the `watchOptions` handling.

## Review round 1: responses to the findings
Decisions recorded from review, and the extra detail asked for.

**1. Roles and transformer ordering: resolved.** Transformers are loaded with Node's type stripping, so they do not need to be compiled first. This removes the compile-ordering reason for `isCompilerFile` and the `compile` role in the compile path. It matters mainly for developing this monorepo, since a published install already has `dist` output. Remaining work:
- *Discovery* still has to find the transformer files (`support/transformer.*.ts`). With tsconfig-derived roots this is a filename match over the project's `fileNames`, not a manifest lookup.
- *Check:* Node type stripping rejects syntax that needs transformation. The presets already set `erasableSyntaxOnly` and `allowImportingTsExtensions`. However `experimentalDecorators` is also on, and `.tsx` files are not supported. The follow-up must confirm no transformer (or file it imports) uses decorators, enums, parameter properties or JSX.

**2. External vs workspace modules, with an example.** The word "workspace" here means "source I own and compile", versus "a dependency that is already built".

*Example A, a consumer app.* An app depends on `@travetto/web`. It resolves to `node_modules/@travetto/web/` and its `package.json` has `"exports": { ".": { "types": "./dist/index.d.ts", "default": "./dist/index.js" } }`. The published package ships `dist/*.js` and `dist/*.d.ts`. The app's compile only needs to read those `.d.ts` files, which standard `moduleResolution: bundler` already does. The app compiles only its own `src/`. This is the *external* case, and nothing special is needed from the manifest to compile against it.

*Example B, this monorepo.* `module/compiler/src/compiler.ts` imports `@travetto/manifest`. In the workspace that resolves, through the package-manager symlink, to `module/manifest/`, whose `exports` also point at `./dist/index.d.ts`. On a clean checkout `module/manifest/dist` does not exist yet, because that is the thing being compiled. Standard resolution fails. That is why `program.ts` builds a `paths` map from the manifest: `@travetto/manifest` → `module/manifest/index.ts`, and `@travetto/manifest/*` → `module/manifest/*`. It points TypeScript at the *source* of sibling workspace modules.

*What the tsconfig-driven version does.* There are two ways to get the same effect without the manifest:
- a `paths` map built from the solution's project list (each project's directory), or
- `references` plus `composite`: TypeScript resolves an import of a referenced project to that project's *source* (it maps declared outputs back to inputs).

The second is the standard `tsc -b` mechanism, and it is already half-present, because `sync-tsconfig` writes `references` for every module. In both cases the information needed is "which directories are workspace projects", which the solution tsconfig already lists. So the "workspace" flag would come from tsconfig membership, and the pnpm/npm workspace scan done in the manifest build would no longer be a compile input.

**3. `noEmit` and presets: agreed.** Align with the standard tsc setup, allow overrides. `noEmit: true` stays in the presets as the accidental-tsc guard, and `trvc` overrides it (see the updated approved scope, item 2). For per-project flags the rule is: presets describe how plain `tsc` would behave (declarations only for packages, no emit for tests). `trvc` always emits JS, and `--noEmit` is the explicit override to typecheck only.

**4. Performance: not a constraint on the design.** Use whatever is most performant, but do not close off any TypeScript capability. The single-program design (one program whose roots are the union of every project's `fileNames`, with `references` for metadata and ordering) keeps the full API available: checker, transformers, snapshots, `.tsbuildinfo` if wanted. Per-project programs remain possible later, since nothing in the design depends on one program.

**5. Non-code assets: not the compiler's job.** Copying `.json`, resources and fixtures belongs to `pack`. The compiler writes only `.js` / `.d.ts` / maps, and (as now) never copies assets. This is no longer a finding. It stays as a stated boundary.

**6. Manifest lifecycle: options to decide in the follow-up.** Since the manifest becomes an output rather than an input, there are three workable shapes:
- *(a) Watcher regenerates:* a separate watcher on the compile output regenerates the manifest as its own operation.
- *(b) Lazy:* the compiler deletes the manifest when a build starts, and the manifest is recomputed on demand by whoever finds it missing (`ManifestUtil.ensureManifest` already exists). There is never a stale manifest, and a missing one means "not built or building". This also lets `trv.js`'s existence check double as a built-indicator.
- *(c) Compile writes it at the end:* the current behavior, where `rebuildManifests` runs after emit.

Risk to design around for (b): a consumer that regenerates the manifest *during* a build would index partial output. Either regeneration waits for the build to end (the watch protocol lines make that detectable), or only the compiler regenerates and other consumers just fail with "not built".

**7. Staleness check on `trv`: this is a fact, not a decision.** Moved out of the findings. `trv.js` only checks that the manifest and entry file exist. Nothing in this PR depends on it being otherwise.

## Updated open questions for the follow-up
1. Manifest lifecycle: (a), (b) or (c) above. This one remains a real decision.
2. Confirm transformer files are strip-types compatible (no decorators, enums, parameter properties or JSX), or define the exceptions.
3. `paths` from the project list, or `references` plus `composite` source mapping, for resolving sibling workspace modules before `dist` exists.
4. Whether `sync-tsconfig` output becomes a required input (the solution `tsconfig.solution.json` as the entry point).

Questions that were open in the first pass and are now settled: roles and ordering (1), noEmit semantics (3), performance (4), asset copying (5), and the staleness check (7).
