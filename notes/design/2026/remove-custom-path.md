# Remove Custom `path` Wrapper in Favor of `node:path` + Boundary `toPosix`

- **Status:** Draft
- **Date:** 2026-12-26
- **Scope:** `@travetto/manifest`, `@travetto/compiler`, `@travetto/transformer`, `@travetto/watch`, `@travetto/runtime`, `@travetto/test`, `@travetto/lint`, `@travetto/repo`

## Goal

Remove the custom `node:path` wrapper in `module/manifest/src/path.ts` and use `node:path` directly across the monorepo, while preserving Windows correctness for manifest keys, compiler output, generated import specifiers, and cross-platform tests.

## Motivation

- `@travetto/manifest` currently exports a custom `path` wrapper primarily because it is the lowest-level package with zero internal dependencies—not because path normalization is conceptually a manifest concern.
- Consumers like `@travetto/lint` end up importing `path` from `@travetto/manifest` purely for that utility.
- Even with the wrapper, the codebase still calls `path.toPosix(...)` explicitly (~70 times total, including 10 lines in `src/`), because external APIs (`fs.realpathSync`, `os.tmpdir`, `fs.watch`, TypeScript `source.fileName`, `PackageUtil.resolveImport`) always return native separators.
- Several `node:path` overrides on the wrapper are completely unused: `path.toNative`, `path.native`, `path.matchesGlob`, and `path.sep` have zero usages across `module/`.

## Current Inventory

- **Hidden auto-rewriter (removed):** `module/runtime/support/transformer.rewrite-path-import.ts` (`PathImportTransformer`) silently rewrote every `import path from 'node:path'` / `'path'` across all modules depending on `@travetto/runtime` into `import path from '@travetto/manifest/src/path.ts'`.
- **Unused wrapper members:** `toNative`, `native`, `matchesGlob`, `sep` (0 references across `module/`).
- **Duplicated `toPosix` definitions (3):**
  - `module/manifest/src/path.ts`
  - `module/manifest/src/context.ts`
  - `module/repo/support/bin/sync-tsconfig.ts`
- **Non-test imports of `path` from `@travetto/manifest` (12 files):**
  - `module/compiler/src/common.ts`
  - `module/compiler/src/compiler.ts`
  - `module/compiler/src/emit.ts`
  - `module/compiler/src/program.ts`
  - `module/runtime/src/util.ts`
  - `module/transformer/src/importer.ts`
  - `module/transformer/src/resolver/builder.ts`
  - `module/transformer/src/resolver/service.ts`
  - `module/transformer/src/state.ts`
  - `module/transformer/src/util/import.ts`
  - `module/watch/src/output.ts`
  - `module/watch/src/util.ts`
- **Test imports of `path` from `@travetto/manifest`:**
  - `module/compiler/test/state.ts`, `module/compiler/test/tsc-alignment.ts`
  - `module/lint/test/oxlint.ts`
  - `module/manifest/test/dependencies.ts`, `module/manifest/test/package.ts`, `module/manifest/test/path.ts`
  - `module/test/test/duration.ts`, `module/test/test/impact.ts`
  - `module/transformer/test/patcher.ts`, `module/transformer/test/resolver.ts`
  - `module/watch/test/watcher.ts`

## Design

### Core Principle

**Use native `node:path` everywhere for computation; call `toPosix()` only at boundaries where paths leave the OS layer.**

| Layer | Representation | Rationale |
|---|---|---|
| Filesystem calls (`fs.*`, `os.tmpdir`, `process.cwd`, `watch`) | Native (`node:path`) | Matches OS directly; avoids unnecessary conversion |
| Manifest JSON, `ManifestIndex` keys, `sourceFolder` / `outputFolder` | POSIX (`toPosix`) | Stable cross-platform cache/manifest/comparison format |
| Generated JS import specifiers & `tsconfig` paths | POSIX (`toPosix`) | JS/TS specifiers always use `/` |
| Path helpers (`resolve`, `join`, `relative`, `dirname`, `basename`, `extname`) | Native (`node:path`) | Standard Node behavior; no custom proxy object |

> On Windows, `node:path` accepts mixed separators (`/` and `\`) in inputs and returns `\`. Paths already stored as POSIX can still be passed straight into `node:path.resolve` / `join` / `relative` / `dirname`; only outputs that become map keys, specifiers, or persisted metadata need `toPosix(...)`.

### Minimal Shared Helper

Replace the custom `path` wrapper in `module/manifest/src/path.ts` (or move to `module/manifest/src/util.ts`) with a single exported helper:

```ts
export const toPosix = (file: string): string => file.replaceAll('\\', '/');
```

Re-export `toPosix` from `module/manifest/index.ts` and remove `export { default as path }`.

## Boundary Sites to Normalize

1. **Manifest context** — `module/manifest/src/context.ts`
   - Reuse shared `toPosix` for `package.path`, `outputFolder`, `toolFolder` (and remove local copy).
2. **Package resolution** — `module/manifest/src/package.ts`
   - Keep `toPosix(this.resolveImport(name, root))`.
3. **Compiler** — `module/compiler/src/`
   - `emit.ts`: `relativeSourcePath: toPosix(path.relative(workspacePath, sourcePath))`
   - `program.ts`: `toPosix(path.relative(workspacePath, resolvedOutDir))`
   - `state.ts`: `toPosix(fs.realpathSync(sourceFile))`
   - Wrap any `path.resolve(...)` results stored in `ManifestIndex` maps (e.g., `state.ts`, `util.ts`).
4. **Transformer** — `module/transformer/src/`
   - `importer.ts`: `toPosix(path.relative(...))` for emitted import specifiers.
   - `resolver/service.ts`: `toPosix(file)`
   - `state.ts`: `toPosix(source.fileName)`
   - `util/import.ts`: `toPosix(source.fileName)`
   - Wrap any `path.resolve(...)` output passed into `ManifestIndex.getEntry`, `getFromSource`, or `getFileImportName`.
5. **Watcher** — `module/watch/src/util.ts`
   - Keep `toPosix(event.path)`.
6. **Runtime & Test** — `module/runtime/src/`, `module/test/src/`
   - `module/runtime/src/util.ts`: switch to `node:path` (and `toPosix` only if returning a key/specifier).
   - `module/test/src/execute/duration.ts` and `module/test/src/watch/impact.ts`: switch to `node:path`; wrap `toPosix` on `getEntry(...)` lookups.
7. **Repo script** — `module/repo/support/bin/sync-tsconfig.ts`
   - Reuse shared `toPosix` instead of defining a local copy.

## Rollout Plan

1. Export `toPosix` from `@travetto/manifest` (optionally keep `path` temporarily if splitting into stacked PRs).
2. Migrate `src/` files in `manifest`, `compiler`, `transformer`, `watch`, `runtime`, and `test` to `import path from 'node:path'`, wrapping only the boundary outputs listed above with `toPosix(...)`.
3. Migrate test files to `node:path` + `toPosix`; update `module/manifest/test/path.ts` to test `toPosix` and boundary normalization instead of the custom wrapper.
4. Remove the custom `path` wrapper from `module/manifest/src/path.ts` and `module/manifest/index.ts`.
5. Run `npx trvc -b`, `npx trv lint --fix`, and tests across packages.
6. Verify on Windows (or via a Windows CI job), since macOS/Linux will not catch a missed `toPosix(...)` around a `Map` key or import specifier.

## Risks & Tradeoffs

- **Upside:** Eliminates the custom `node:path` wrapper, removes the awkward `@travetto/manifest` vs `@travetto/runtime` import question, and consolidates 3 duplicate `toPosix` definitions into one helper.
- **Downside:** On Windows, forgetting `toPosix(...)` at a new `Map`-key or specifier boundary becomes a silent bug—whereas the wrapper handled it automatically for any path built through `path.*`. A Windows CI check is strongly recommended to guard against regressions.

## Follow-Up: Path Field Naming

As a separate rename PR after this one, align `IndexedFile` and related types with `IndexedModule` so absolute vs. module-relative POSIX paths are obvious from the field name:

- **Absolute (OS-native capable, `*Path`):** `sourcePath`, `outputPath`, `sourceFilePath` (from `sourceFile`), `outputFilePath` (from `outputFile`)
- **Module-relative (always POSIX):** `sourceFolder`, `outputFolder`, `moduleFile` (from `relativeFile`, matching `CompilerState`)

This also removes the naming collision between string file paths and TypeScript's `ts.SourceFile`.
