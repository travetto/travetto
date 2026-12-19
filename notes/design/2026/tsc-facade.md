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
