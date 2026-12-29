# Travetto 9.0 Release Notes

> [!IMPORTANT]
> **Travetto 9.0** supersedes the unreleased **8.1** cycle (see [RELEASE_NOTES_8.1.md](./RELEASE_NOTES_8.1.md) for the earlier 8.1 changes included in 9.0). It is a major release migrating the framework and compiler pipeline to **TypeScript 7.1**, unifying emitted output into standard per-module `dist/` directories with a `tsc`-compatible `trvc` facade, retiring the compiler HTTP daemon in favor of the standalone `@travetto/watch` module, migrating `@travetto/pack` from Rollup to **Rolldown**, adopting first-class **pnpm** (`workspace:^`) support, and replacing custom framework abstractions with standard Node and TypeScript primitives.

---

## Table of Contents
1. [Breaking Changes](#breaking-changes)
2. [TypeScript 7.1, `tsc` Alignment & Configuration (@travetto/compiler, @travetto/transformer)](#typescript-71-tsc-alignment--configuration-travettocompiler-travettotransformer)
3. [Unified `dist/` Layout & Package Exports (@travetto/manifest, @travetto/repo)](#unified-dist-layout--package-exports-travettomanifest-travettorepo)
4. [Standalone Watch Module & Daemon Retirement (@travetto/watch, @travetto/cli)](#standalone-watch-module--daemon-retirement-travettowatch-travettocli)
5. [Standard Node & TypeScript Primitives (@travetto/cli, @travetto/test, @travetto/runtime)](#standard-node--typescript-primitives-travettocli-travettotest-travettoruntime)
6. [Authentication (@travetto/auth-web-oidc)](#authentication-travettoauth-web-oidc)
7. [Bundler Migration to Rolldown (@travetto/pack, @travetto/runtime)](#bundler-migration-to-rolldown-travettopack-travettoruntime)
8. [Monorepo Tooling, pnpm & Publishing (@travetto/repo, @travetto/lint, @travetto/llm-support)](#monorepo-tooling-pnpm--publishing-travettorepo-travettolint-travettollm-support)
9. [VS Code Plugin (related/vscode-plugin)](#vs-code-plugin-relatedvscode-plugin)
10. [Documentation, Cleanup & Bug Fixes](#documentation-cleanup--bug-fixes)
11. [Changes Carried Over from 8.1](#changes-carried-over-from-81)

---

## Breaking Changes

* **TypeScript 7.1 Upgrade**: The compiler, transformers, and workspace now require TypeScript `^7.1.2` (`625fa52145`, `4b25c758c6`, `7357f4fd11`). Transformers import directly from `typescript/ast`, `typescript/ast/factory`, and `typescript/sync` (`8e6a8945d6`, `96344841bf`).
* **Unified Per-Module `dist/` Output Layout**: Compiled output is now emitted in-place to per-module `dist/` (configured via `outDir: "${configDir}/dist"` in `tsconfig.json`) rather than `.trv_output` / `.trv/test` (`98c1082cd3`, `bc94d5504c`). All packages publish explicit `files` allowlists (`dist/index.*`, `dist/src`, and `dist/support` / `dist/bin` when present).
* **Single `tsconfig.trv.json` Preset**: `tsconfig.trv-package.json`, `tsconfig.trv-dev.json`, and `tsconfig.trv-leaf.json` were removed in favor of a single published `@travetto/transformer/tsconfig.trv.json` preset (without `noEmit: true` and with shared `exclude` rules) (`379928a4fc`, `4de595b960`).
* **Barrel File Renamed (`__index__.ts` → `index.ts`)**: All module barrel files were renamed from `__index__.ts` to `index.ts`, and relative barrel imports are disallowed (`b5635c69f8`).
* **Compiler HTTP Daemon Retired**: The persistent compiler HTTP server daemon and runtime watch coupling were removed (`b7f6f3282b`). Watch workflows now run directly through `@travetto/watch`, and `trvc` operates as a `tsc`-compatible facade (`bac1cd8a77`).
* **`verbatimModuleSyntax` & Explicit Type Imports**: Custom symbol-based type-only import/export elision was removed in favor of TypeScript's `verbatimModuleSyntax: true` in `tsconfig.trv.json` (`2da8c701b6`).
* **Relative Import Extension Rewriting**: Custom `.ts` → `.js` import rewriting was replaced with TypeScript's `rewriteRelativeImportExtensions: true` (`1ab6a686dc`). Local imports require explicit `.ts` / `.tsx` extensions (`9d15caf003`).
* **Custom AST Transformers Retired**:
  * Removed the custom assert AST transformer; tests import standard `node:assert/strict` (or `node:assert`), and `@travetto/test` intercepts those imports at runtime via `module.registerHooks` for TAP assertion capture and source-expression diagnostics (`bb80b2ffea`, `50b531438d`, `#734`).
  * Replaced `DebugEntryTransformer` with standard VS Code breakpoints (`3f8943424b`).
  * Removed the hidden `PathImportTransformer` custom `path` wrapper and standardized manifest path field names (`e977ca9f09`).
  * Removed the `function-metadata` AST transformer, `Function.Ⲑid`, `registerFunction`, `describeFunction`, `Runtime.getImport`, and `Runtime.getSourceFile`; moved source/line/abstract metadata onto `@Schema`, renamed `isClass` to `isManagedClass`, required decorators on abstract base classes used in DI/testing, replaced `TestRun.classId` with `className`, and switched MongoDB index namespacing to use model store names (`#735`).
  * Consolidated remaining built-in transformers into `module/transformer/src/builtin/` and removed custom transformer docs (`c3c03150e3`).
  * Moved test `sourceHash` computation to lazy runtime evaluation (`bd9c13f6f4`) and removed the unused `scope` field from the console logging contract (`87060c294c`).
* **Unified Log Suppression (`TRV_LOG_LEVEL`)**: Consolidated log suppression under `TRV_LOG_LEVEL` and simplified compiler logging (`d6f88e8df5`).
* **`@travetto/auth-web-passport` Deprecated**: Replaced by the new `@travetto/auth-web-oidc` module built on `openid-client` v6 (`1109d601a4`).
* **Bundler Migrated from Rollup to Rolldown**: `@travetto/pack` now bundles with Rolldown, and `rollup-travetto-import` was removed in favor of the `globalThis.__trv_imp` runtime hook (`a704e000e2`, `d5749dd6e9`).
* **Configuration & Manifest Relocation**:
  * `tsconfig.trv.json` and `AstPatcher` moved from `@travetto/compiler` to `@travetto/transformer` (`9f4bb5c983`, `dc7bc153eb`).
  * Tooling manifests moved to `.trv/` and per-file `mtime` tracking / `ManifestDeltaUtil` were removed (`db10634f92`).
  * `manifest:production` moved from `@travetto/runtime` to `@travetto/pack` (`f9a4d769df`).
* **`@travetto/registry` Merged into `@travetto/runtime`**: Consolidated `@travetto/registry` (`Registry`, `RegistryIndex`, `RegistryAdapter`, `RegistryIndexStore`, and related types) into `@travetto/runtime/src/registry/` and removed the standalone `@travetto/registry` package; its docs were archived to `archived/registry/` (`#737`).
* **pnpm Workspace Adoption**: The monorepo replaced npm lockfiles and legacy pnpm configuration with `pnpm-lock.yaml`, `pnpm-workspace.yaml`, and `workspace:^` internal dependencies (`7357f4fd11`, `9899a388b0`, `85cba0228b`).
* **Earlier 8.1 Breaking Changes**: Also includes `@View` removal, `ModelId` / custom `idField` (defaulting to `id`) / `idSource` / `idGenerator` removal, batched watch events, in-memory PID management, `suggestByIndex` prefix typing, and `trv web:tls-dev` (see [RELEASE_NOTES_8.1.md](./RELEASE_NOTES_8.1.md#breaking-changes)).

---

## TypeScript 7.1, `tsc` Alignment & Configuration (`@travetto/compiler`, `@travetto/transformer`)

* **TypeScript 7.1 Compiler & Transformer Migration**: Migrated `@travetto/compiler` and `@travetto/transformer` to TypeScript 7.1, extracting `emit.ts` and `program.ts` from `state.ts` and simplifying transformer utilities and boundaries (`625fa52145`, `f076940ee5`, `0419de3323`).
* **`tsc`-Compatible `trvc` Facade**: Switched `trvc` to a `tsc`-compatible CLI facade with strip-types self-hosting, aligned diagnostics, watch boundary output, `--noEmit` exit codes, and root solution `tsconfig.json` handling (`e0987702ce`, `bac1cd8a77`, `b7626fd623`, `55c374cb03`).
* **Single `tsconfig.trv.json` & `trv-sync-tsconfig`**: Published a single `@travetto/transformer/tsconfig.trv.json` preset with `strict: true`, `isolatedModules: true`, `inlineSources: true`, `verbatimModuleSyntax: true`, and shared `exclude` rules (`1d9972bea7`, `2da8c701b6`, `3bfba927e7`, `379928a4fc`). Moved `trv-sync-tsconfig` into `@travetto/transformer/bin/` with a shared `workspace-hooks.js` pre-build bootstrap, cycle-aware `tsconfig.dev.json` splitting, non-monorepo bootstrap, conditional `tsconfig.root.json`, and `./`-anchored reference paths (`379928a4fc`, `4de595b960`, `ec947e86a9`). Generated `tsconfig*.json` files are now gitignored (`a928905530`, `eda614fcd2`).
* **Consumer Auto-Sync & Watch Hook Guard**: `trv` auto-invokes `sync-tsconfig.js` when `tsconfig.json` is missing during auto-build, and `trvc -w` skips registering the monorepo `module.registerHooks` source resolver when running from `node_modules/` (`4de595b960`).
* **Unified `transpileModule` Emit**: All JS emit routes through `AstPatcher.patchAndTranspile(...)` with `rewriteRelativeImportExtensions: true` (`1ab6a686dc`, `bc94d5504c`).
* **Smaller `ImportManager`**: Removed type-only elision, cross-`outDir` path rewriting, and custom extension normalization from `module/transformer/src/importer.ts` (`2da8c701b6`, `1ab6a686dc`, `bc94d5504c`).
* **AST Identity & Lifecycle Hardening**: Preserved untouched AST node identity and hardened TS 7.1 program lifecycle handling (`9c1cfba274`).

---

## Unified `dist/` Layout & Package Exports (`@travetto/manifest`, `@travetto/repo`)

* **In-Place `dist/` Emit & Package Exports**: Switched modules to emit into `dist/` and resolve through standard `package.json` `exports` (`98c1082cd3`, `bc94d5504c`).
* **Multi-Root & External Tarball Support**: Added parent-relative package resolution, duplicate package rejection, multi-root `resolvePackageCommand`, `pnpm-workspace.yaml` detection, and scanning of external precompiled `dist/` packages (`91e0bb5d9a`, `7216ab1ddd`, `a96637b737`, `61c0a1e375`, `e505af9617`).
* **Daemon-Less Manifest Sync**: Added startup manifest synchronization without requiring a running compiler daemon, and moved `ensureManifest` into the `trv` loader with parallel workspace scanning (`b9041f79c2`, `f29ad21f04`).
* **Cache Clearing & Output Unification**: Unified `outputFolder` handling in `ManifestContext.build`, preserved custom `outputFolder` values across rebuilds, and cleared cache on manifest rebuild (`aac9311c70`, `90431df6d8`, `de9bd9292f`).
* **Singleton Runtime Guard**: Added a process-wide singleton guard for `@travetto/runtime` to catch duplicate installations early (`50820d5ff1`).

---

## Standalone Watch Module & Daemon Retirement (`@travetto/watch`, `@travetto/cli`)

* **New `@travetto/watch` Module**: Created the dev-only `@travetto/watch` module to centralize file watching across CLI tooling (`142f2d9455`).
* **Migrated Watch Commands**: Moved `test -w`, `run -w`, `doc -w`, and email template watching onto `@travetto/watch` (`1f3260f4e6`, `38ffbfb519`).
* **Watch Reliability & Debouncing**: Restart watch mode when the manifest is removed by clean (`be03b89e85`), reset updated sources in watch mode with lower test watcher debounce (`968f14fe7c`), and support auto-restart as a valid compiler scenario (`7a738f6a61`).
* **Automatic Builds via `TRV_AUTO_BUILD`**: Added `TRV_AUTO_BUILD` support in `@travetto/runtime` to automatically trigger builds when needed (`f9a4d769df`).

---

## Standard Node & TypeScript Primitives (`@travetto/cli`, `@travetto/test`, `@travetto/runtime`)

* **Native CLI Argument Parsing**: Migrated `@travetto/cli` argument parsing to `node:util`'s `parseArgs` and prevented fallback short-flag collisions (`34725d1a35`, `5cd2fe9cb8`).
* **Native `.env` Loading**: Loaded `.env` files in the `trv` loader via `process.loadEnvFile()` and removed the watch `engines` field (`7f0f564102`).
* **Transparent `node:assert` Interception in `@travetto/test`**: Replaced the custom assert AST transformer with a `module.registerHooks` proxy over `node:assert/strict` and `node:assert`, providing TAP assertion capture and lightweight single-line expression diagnostics on failing `assert()` / `assert.ok()` calls (`50b531438d`, `#734`).
* **Explicit `node:path` Usage**: Removed the custom `path` wrapper transformer and standardized manifest path field names (`e977ca9f09`).
* **Bin Entrypoint Alignment**: Converted `trv`, `trvc`, and `trv-sync-tsconfig` bin scripts to `.js` shims with `.ts` pre-build fallback (`32320a16c5`, `4de595b960`).

---

## Authentication (`@travetto/auth-web-oidc`)

* **New OpenID Connect Module**: Added `@travetto/auth-web-oidc` built on `openid-client` v6 and deprecated `@travetto/auth-web-passport` (`1109d601a4`).
* **`Referer` Return-To Default**: Defaulted `getReturnTo` to the `Referer` header (`ccbd372740`).

---

## Bundler Migration to Rolldown (`@travetto/pack`, `@travetto/runtime`)

* **Rolldown Migration**: Replaced Rollup with Rolldown in `@travetto/pack` for faster bundling (`d5749dd6e9`).
* **`globalThis.__trv_imp` Hook**: Added `globalThis.__trv_imp` to `@travetto/runtime` and removed `rollup-travetto-import` (`a704e000e2`).
* **In-Process Production Manifest**: Updated packing to use `dist/` paths and generate production manifests in-process, ensuring ejected scripts create resource directories and use the workspace cwd (`c16740ecd6`, `f9a4d769df`, `c2bb009b94`).

---

## Monorepo Tooling, pnpm & Publishing (`@travetto/repo`, `@travetto/lint`, `@travetto/llm-support`)

* **First-Class pnpm Support**: Migrated lockfiles and workspace config to pnpm with `workspace:^` dependencies, removed legacy pnpm config, aligned `PackageManager.version` flags, ensured clean pnpm builds, and ignored all package manager lock/workspace files in `findChangedPaths` (`7357f4fd11`, `9899a388b0`, `85cba0228b`, `31c904e786`, `364109a5d1`, `bedd8fd907`).
* **Publishing & Auth Improvements**:
  * Clean build (without redundant `trvc --clean`) and tarball validation in `repo:publish` (`ae82b3711f`, `242dc4e179`).
  * Browser/web MFA support in `repo:publish` — publishes the first module interactively with `stdio: 'inherit'` when `--otp` is omitted to cache the 5-minute session before running the rest in parallel, and removed the interactive OTP prompt (`3d47dff4ec`).
  * Automatic `npm login` in `repo:publish` when unauthenticated (`e9b2bba875`).
  * Read `package.json` directly in publish (`de9bd9292f`) and only rewrite semver ranges in `synchronizeVersions` (`13acfcc727`).
* **Linting & Formatting Alignment**: Extracted lint registration util, bootstrapped VS Code `oxfmt` settings, aligned `oxfmt` format-on-save for JSON/JSONC/Markdown, and removed stale `biome-ignore` comments (`786a8de1bc`, `43c864ecbe`, `4de595b960`).
* **Scaffolding & Bootstrap**: Added monorepo bootstrap scripts, bootstrap `.gitignore` generation, `tsconfig.json` scaffolding, and updated CI templates and instructions (`5794fa02b0`, `952a99eeb4`).

---

## VS Code Plugin (`related/vscode-plugin`)

* **JSON Schema Validation**: Contributed JSON schema for `travetto` configuration in `package.json` (`d5402edc3e`).
* **View Compiled Output**: Restored the file-level `Travetto: View Compiled Output` command (`travetto.compiler.watch:viewOutput`) using `entry.outputFilePath` (`f198cfa575`).
* **tsgo & tsdk Configuration**: Enabled `js/ts.experimental.useTsgo`, updated `js/ts.tsdk.path`, and bumped the VS Code engine requirement (`466735ef03`, `d8fd6b01c4`).
* **Lightweight `CompilerWatchFeature`**: Retired the legacy daemon-gated watch feature (`c6c7d164b8`), then revived a lightweight `CompilerWatchFeature` with manifest-free bin resolution, hardened stop/restart handling, and `showOutput` (`216fa0929e`, `bd9624823e`).

---

## Documentation, Cleanup & Bug Fixes

* **Runnable Samples Moved to `doc-exec`**: Moved runnable doc samples into `doc-exec/` (including `@travetto-doc/test`) and fixed doc hook resolution (`6e6a35b13a`, `912d3c7703`).
* **Compacted Install Blocks & `npm`/`npx` Defaults**: Streamlined module install blocks, defaulted doc commands to `npm`/`npx`, and excluded `related/vscode-plugin/**/*.{json,md}` from `oxfmt` (`912d3c7703`).
* **Updated Architecture Docs**: Refreshed `pack`, `compiler`, `transformer`, and `cache` docs (`533b029151`, `952a99eeb4`, `e67b7e482d`, `379928a4fc`).
* **Dead-Code Sweep & Regression Tests**: Removed unused code and types across 20+ modules (`#671`–`#700`), bumped `css-inline` to `1.0.0` (`16d6619d34`) and dev service images (`96b8f53cb7`), and added regression tests (`#709`).
* **Targeted Bug Fixes**: Fixed bulk update `NotFoundError` identifier in `model-sql` (`#702`), `UNDERSCORE` char code in `model-query-language` (`#701`), `lastName` matching in `schema-faker` (`#703`), TAP status line `ok` prefix in `test` (`#704`), inverted `headersSent` check in `web-connect` (`#705`), bigint regex typo and unawaited render calls in `web-rpc` (`#706`), and Elasticsearch `namespace` in `test.yml` (`#708`).

---

## Changes Carried Over from 8.1

Because 8.1 was skipped and rolled directly into 9.0, the following earlier highlights from [RELEASE_NOTES_8.1.md](./RELEASE_NOTES_8.1.md) are also part of Travetto 9.0:

* **Data Modeling & Storage**: `ModelId` type alias and custom `idField` reflection (defaulting to `id`), `@Uuid` decorator, optimized binary/native UUID storage in SQL backends, standardized CRUD lifecycle hooks, and `readBeforeUpdate` support.
* **Full-Text Search**: Unified `$text` operator across PostgreSQL (`tsvector`/GIN), MySQL (`FULLTEXT`), SQLite (`FTS5`), and Elasticsearch.
* **Testing**: `@SkipIf` / `@SkipUnless` decorators and parallelized model query test suites.
* **Runtime & Web**: `AsyncIterableHelper`, `CodecUtil.toLines`, explicit `127.0.0.1` loopback binding, WHATWG `URL` support in `WebResponse.redirect()`, `trv web:tls-dev`, and `ShutdownManager.shutdownWithChild`.
* **Docs & Linting**: Angular doc generation hooks, canonical `npm run doc` command, and coercion lint rules banning `Boolean()`/`Number()`/`String()`.
