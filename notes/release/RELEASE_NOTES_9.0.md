# Travetto 9.0 Release Notes

> [!IMPORTANT]
> **Travetto 9.0** supersedes the unreleased **8.1** cycle (see [RELEASE_NOTES_8.1.md](./RELEASE_NOTES_8.1.md) for the earlier 8.1 changes included in 9.0). It is a major release migrating the framework and compiler pipeline to **TypeScript 7.1**, unifying emitted output into standard per-module `dist/` directories with a `tsc`-compatible `trvc` facade, retiring the compiler HTTP daemon in favor of the standalone `@travetto/watch` module, migrating `@travetto/pack` from Rollup to **Rolldown**, and adopting **pnpm** (`workspace:^`) for monorepo management.

---

## Table of Contents
1. [Breaking Changes](#breaking-changes)
2. [TypeScript 7.1 & `tsc` Alignment (@travetto/compiler, @travetto/transformer)](#typescript-71--tsc-alignment-travettocompiler-travettotransformer)
3. [Unified `dist/` Layout & Package Exports (@travetto/manifest, @travetto/repo)](#unified-dist-layout--package-exports-travettomanifest-travettorepo)
4. [Standalone Watch Module & Daemon Retirement (@travetto/watch, @travetto/cli)](#standalone-watch-module--daemon-retirement-travettowatch-travettocli)
5. [Bundler Migration to Rolldown (@travetto/pack, @travetto/runtime)](#bundler-migration-to-rolldown-travettopack-travettoruntime)
6. [Monorepo Tooling & Publishing (@travetto/repo, @travetto/llm-support)](#monorepo-tooling--publishing-travettorepo-travettollm-support)
7. [VS Code Plugin (related/vscode-plugin)](#vs-code-plugin-relatedvscode-plugin)
8. [Documentation & Samples (@travetto/doc, doc-exec)](#documentation--samples-travettodoc-doc-exec)
9. [Changes Carried Over from 8.1](#changes-carried-over-from-81)

---

## Breaking Changes

* **TypeScript 7.1 Upgrade**: The compiler, transformers, and workspace now require TypeScript `^7.1.2` (`625fa52145`, `4b25c758c6`, `7357f4fd11`). Transformers import directly from `typescript/ast`, `typescript/ast/factory`, and `typescript/sync` (`8e6a8945d6`, `96344841bf`).
* **Unified Per-Module `dist/` Output Layout**: Compiled output is now emitted in-place to per-module `dist/` (configured via `outDir: "${configDir}/dist"` in `tsconfig.json`) rather than `.trv_output` / `.trv/test` (`98c1082cd3`, `bc94d5504c`). All packages publish explicit `files` allowlists (`dist/index.*`, `dist/src`, and `dist/support` / `dist/bin` when present).
* **Barrel File Renamed (`__index__.ts` → `index.ts`)**: All module barrel files were renamed from `__index__.ts` to `index.ts`, and relative barrel imports are disallowed (`b5635c69f8`).
* **Compiler HTTP Daemon Retired**: The persistent compiler HTTP server daemon and runtime watch coupling were removed (`b7f6f3282b`). Watch workflows now run directly through `@travetto/watch`, and `trvc` operates as a `tsc`-compatible facade (`bac1cd8a77`).
* **`verbatimModuleSyntax` & Explicit Type Imports**: Custom symbol-based type-only import/export elision was removed in favor of TypeScript's `verbatimModuleSyntax: true` in `tsconfig.trv.json` (`2da8c701b6`).
* **Relative Import Extension Rewriting**: Custom `.ts` → `.js` import rewriting was replaced with TypeScript's `rewriteRelativeImportExtensions: true` during `transpileModule` emit (`1ab6a686dc`). Local imports require explicit `.ts` / `.tsx` extensions (`9d15caf003`).
* **Bundler Migrated from Rollup to Rolldown**: `@travetto/pack` now bundles with Rolldown, and `rollup-travetto-import` was removed in favor of the `globalThis.__trv_imp` runtime hook (`a704e000e2`, `d5749dd6e9`).
* **Configuration & Manifest Relocation**:
  * `tsconfig.trv.json` and `AstPatcher` moved from `@travetto/compiler` to `@travetto/transformer` (`9f4bb5c983`, `dc7bc153eb`).
  * Tooling manifests moved to `.trv/` and per-file `mtime` tracking / `ManifestDeltaUtil` were removed (`db10634f92`).
  * `manifest:production` moved from `@travetto/runtime` to `@travetto/pack` (`f9a4d769df`).
* **pnpm Workspace Adoption**: The monorepo replaced npm lockfiles and `.pnpmfile.cjs` with `pnpm-lock.yaml`, `pnpm-workspace.yaml`, and `workspace:^` internal dependencies (`7357f4fd11`).
* **Earlier 8.1 Breaking Changes**: Also includes `@View` removal, `ModelId` / `idSource` / `idGenerator` removal, batched watch events, in-memory PID management, `suggestByIndex` prefix typing, and `trv web:tls-dev` (see [RELEASE_NOTES_8.1.md](./RELEASE_NOTES_8.1.md#breaking-changes)).

---

## TypeScript 7.1 & `tsc` Alignment (`@travetto/compiler`, `@travetto/transformer`)

* **TypeScript 7.1 Compiler & Transformer Migration**: Migrated `@travetto/compiler` and `@travetto/transformer` to TypeScript 7.1, extracting `emit.ts` and `program.ts` from `state.ts` and simplifying transformer utilities and boundaries (`625fa52145`, `f076940ee5`, `0419de3323`).
* **`tsc`-Compatible `trvc` Facade**: Switched `trvc` to a `tsc`-compatible CLI facade with strip-types self-hosting, aligned diagnostics, watch boundary output, `--noEmit` exit codes, and tsconfig handling (`e0987702ce`, `bac1cd8a77`).
* **TypeScript Configuration Presets**: Added `tsconfig.trv-package.json` (`composite: true`, `emitDeclarationOnly: true`), `tsconfig.trv-test.json` (`composite: false`, `noEmit: true` to avoid `TS6202` circular references with `@travetto/test` and `@travetto/doc`), and `tsconfig.trv-leaf.json` for leaf apps (`560500f793`).
* **Strict & Standard Emit Options**: Explicitly enabled `strict: true`, `isolatedModules: true`, `inlineSources: true`, and `verbatimModuleSyntax: true` in `tsconfig.trv.json` (`1d9972bea7`, `2da8c701b6`, `3bfba927e7`).
* **Unified `transpileModule` Emit**: All JS emit now routes through `AstPatcher.patchAndTranspile(...)` with `rewriteRelativeImportExtensions: true` (passed to `transpileModule` rather than `tsconfig.trv.json` to avoid `TS2877` on bare `@travetto/*/*.ts` subpath imports) (`1ab6a686dc`, `bc94d5504c`).
* **Smaller `ImportManager`**: Removed type-only elision, cross-`outDir` path rewriting, and custom extension normalization from `module/transformer/src/importer.ts` (`2da8c701b6`, `1ab6a686dc`, `bc94d5504c`).
* **AST Identity & Lifecycle Hardening**: Preserved untouched AST node identity and hardened TS 7.1 program lifecycle handling (`9c1cfba274`).

---

## Unified `dist/` Layout & Package Exports (`@travetto/manifest`, `@travetto/repo`)

* **In-Place `dist/` Emit & Package Exports**: Switched modules to emit into `dist/` and resolve through standard `package.json` `exports` (`98c1082cd3`, `bc94d5504c`).
* **Multi-Root & External Tarball Support**: Added parent-relative package resolution, duplicate package rejection, multi-root `resolvePackageCommand`, `pnpm-workspace.yaml` detection, and scanning of external precompiled `dist/` packages (`91e0bb5d9a`, `7216ab1ddd`, `a96637b737`, `61c0a1e375`, `e505af9617`).
* **Daemon-Less Manifest Sync**: Added startup manifest synchronization without requiring a running compiler daemon, and moved `ensureManifest` into the `trv` loader with parallel workspace scanning (`b9041f79c2`, `f29ad21f04`).
* **`outputFolder` Unification**: Unified `outputFolder` handling in `ManifestContext.build` and preserved custom `outputFolder` values across rebuilds (`aac9311c70`, `90431df6d8`).
* **Singleton Runtime Guard**: Added a process-wide singleton guard for `@travetto/runtime` to catch duplicate installations early (`50820d5ff1`).

---

## Standalone Watch Module & Daemon Retirement (`@travetto/watch`, `@travetto/cli`)

* **New `@travetto/watch` Module**: Created the dev-only `@travetto/watch` module to centralize file watching across CLI tooling (`142f2d9455`).
* **Migrated Watch Commands**: Moved `test -w`, `run -w`, `doc -w`, and email template watching onto `@travetto/watch` (`1f3260f4e6`, `38ffbfb519`).
* **Automatic Builds via `TRV_AUTO_BUILD`**: Added `TRV_AUTO_BUILD` support in `@travetto/runtime` to automatically trigger builds when needed (`f9a4d769df`).

---

## Bundler Migration to Rolldown (`@travetto/pack`, `@travetto/runtime`)

* **Rolldown Migration**: Replaced Rollup with Rolldown in `@travetto/pack` for faster bundling (`d5749dd6e9`).
* **`globalThis.__trv_imp` Hook**: Added `globalThis.__trv_imp` to `@travetto/runtime` and removed `rollup-travetto-import` (`a704e000e2`).
* **In-Process Production Manifest**: Updated packing to use `dist/` paths and generate production manifests in-process, ensuring ejected scripts create resource directories and use the workspace cwd (`c16740ecd6`, `f9a4d769df`, `c2bb009b94`).

---

## Monorepo Tooling & Publishing (`@travetto/repo`, `@travetto/llm-support`)

* **pnpm Migration & Version Bump**: Migrated lockfiles and workspace config to pnpm with `workspace:^` dependencies and bumped all `@travetto/*` packages to `9.0.0-alpha.0` (`7357f4fd11`).
* **`sync-tsconfig` Script**: Added standalone `sync-tsconfig` tooling with `pnpm-workspace.yaml` support to keep project references synchronized (`560500f793`, `3ba8ab002b`).
* **Clean Build & Tarball Validation**: Added clean build and tarball validation to `repo:publish` (`ae82b3711f`).
* **Scaffolding & Bootstrap**: Added monorepo bootstrap scripts, bootstrap `.gitignore` generation, `tsconfig.json` scaffolding, and updated CI templates and instructions (`5794fa02b0`, `952a99eeb4`).

---

## VS Code Plugin (`related/vscode-plugin`)

* **tsgo & tsdk Configuration**: Enabled `js/ts.experimental.useTsgo` and updated `js/ts.tsdk.path` (`466735ef03`).
* **Lightweight `CompilerWatchFeature`**: Retired the legacy daemon-gated watch feature (`c6c7d164b8`), then revived a lightweight `CompilerWatchFeature` with manifest-free bin resolution, hardened stop/restart handling, and `showOutput` (`216fa0929e`, `bd9624823e`).
* **VS Code Test Config**: Added `related/vscode-plugin/tsconfig.test.json` and updated scripts/configs for pnpm and `dist/` layout (`7357f4fd11`, `a459b2e538`).

---

## Documentation & Samples (`@travetto/doc`, `doc-exec`)

* **Runnable Samples Moved to `doc-exec`**: Moved runnable doc samples into `doc-exec/` (including `@travetto-doc/test`) and fixed doc hook resolution (`6e6a35b13a`, `912d3c7703`).
* **Compacted Install Blocks & `npm`/`npx` Defaults**: Streamlined module install blocks, defaulted doc commands to `npm`/`npx`, and excluded `related/vscode-plugin/**/*.{json,md}` from `oxfmt` (`912d3c7703`).
* **Updated Architecture Docs**: Refreshed `pack` docs for Rolldown and regenerated stale module and site documentation (`533b029151`, `952a99eeb4`).

---

## Changes Carried Over from 8.1

Because 8.1 was skipped and rolled directly into 9.0, the following earlier highlights from [RELEASE_NOTES_8.1.md](./RELEASE_NOTES_8.1.md) are also part of Travetto 9.0:

* **Data Modeling & Storage**: `ModelId` type alias and `idField` reflection, `@Uuid` decorator, optimized binary/native UUID storage in SQL backends, standardized CRUD lifecycle hooks, and `readBeforeUpdate` support.
* **Full-Text Search**: Unified `$text` operator across PostgreSQL (`tsvector`/GIN), MySQL (`FULLTEXT`), SQLite (`FTS5`), and Elasticsearch.
* **Testing**: `@SkipIf` / `@SkipUnless` decorators and parallelized model query test suites.
* **Runtime & Web**: `AsyncIterableHelper`, `CodecUtil.toLines`, explicit `127.0.0.1` loopback binding, WHATWG `URL` support in `WebResponse.redirect()`, `trv web:tls-dev`, and `ShutdownManager.shutdownWithChild`.
* **Docs & Linting**: Angular doc generation hooks, canonical `npm run doc` command, and coercion lint rules banning `Boolean()`/`Number()`/`String()`.
