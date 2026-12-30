# 9.0.0 - Standard by Default

## What's Changed

This is a major release that rolls up the unreleased 8.1 work along with the 9.0 overhaul. The main goal was getting Travetto to look and behave much more like a standard TypeScript and NodeJS project. Over time, a lot of custom machinery had built up around compilation, watching, and imports. With 9.0, much of that has been pared back or removed to defer to what the platform already gives you.

### TypeScript 7.1 & Standard `dist/` Output

For a long time, Travetto compiled projects into `.trv/output` relied on `__index__.ts` barrel files, and maintained custom import rewriting and type-only elision. That worked, but it always meant standing slightly outside the standard TypeScript ecosystem and smoothing over rough edges with editors and external tools.

With this release, Travetto moves to TypeScript 7.1 and emits directly into standard per-module `dist/` directories with regular `package.json` `exports`. Barrel files are now plain `index.ts` files, local imports use explicit `.ts`/`.tsx` extensions, and type-only imports rely on TypeScript's own `verbatimModuleSyntax` and `rewriteRelativeImportExtensions`.

Config is also down to a single shared `tsconfig.trv.json` preset from `@travetto/transformer`. If you are in a monorepo, `trv-sync-tsconfig` keeps project references synchronized automatically. And if `tsconfig.json` is missing when `trv` runs an auto-build, it will generate one for you.

### pnpm Support

One of the nicest side effects of standardizing on `dist/` output and proper `package.json` `exports` is that pnpm just works without hoisting workarounds. Travetto now detects `pnpm-workspace.yaml` and handles `workspace:^` dependencies across the CLI, compiler, and `trv-sync-tsconfig`, whether you are working in a standalone app or a monorepo.

### Standalone Watching

The persistent compiler HTTP daemon is gone. While it solved a real problem in earlier versions, keeping a background server alive and in sync with editors, git checkouts, and lockfile changes introduced a steady stream of edge cases.

File watching now lives in a standalone `@travetto/watch` module that `test -w`, `run -w`, `doc -w`, and email template watching all share. Changes are batched together, watchers reset automatically when `package.json`, lockfiles, or git state change, and `trv` simply syncs manifests on startup and builds on demand via `TRV_AUTO_BUILD`.

### Pack

The bundler module (`@travetto/pack`) has moved from Rollup to Rolldown. On top of the new `dist/` layout, bundling is faster and needs less glue code to stay aligned with standard ESM output.

### Leaning on NodeJS & TypeScript

Continuing the trend from previous releases, several custom compile-time conveniences have been retired in favor of standard platform features. The custom assert expression AST transformer is gone; tests simply import standard `node:assert/strict` (or `node:assert`), and Travetto rewrites those imports in test files at compile time to a thin `@travetto/test` wrapper for assert-level reporting and readable failure messages on `assert()` calls. CLI argument parsing has moved to `node:util`'s `parseArgs`, `.env` loading uses `process.loadEnvFile()`, and debugging relies on regular VS Code breakpoints rather than a compile-time debug-entry transform. The hidden `path` import rewriter is also gone in favor of explicit `node:path` imports.

### Full-Text Search

Carried over from the unreleased 8.1 cycle, `@travetto/model-query` now supports a unified `$text` operator across SQL and Elasticsearch backends. PostgreSQL uses `tsvector` and GIN indexes, MySQL uses `FULLTEXT` indexes with boolean-mode queries, SQLite uses `FTS5` virtual tables with sync triggers, and Elasticsearch uses analyzed text fields.

### Models & Storage

Also from 8.1, model identifiers and CRUD lifecycle behavior have been standardized across storage providers. A model's primary key can now be any field via `idField` (still defaulting to `id`), typed as `string` with `@Uuid` schema support, and SQL backends store UUID IDs compactly (16-byte binaries or native UUID columns) while returning standard 32-character hex strings at runtime. Lifecycle hooks and partial updates (`PartialWithId`) behave consistently across providers, and schema drops (`deleteModel` / `deleteStorage`) are cleanly separated from data purges (`truncateModel`).

The `@View` decorator in `@travetto/schema` has also been removed. Standard TypeScript utility types like `Pick<T, K>` and `Omit<T, K>` cover those shapes without needing a separate framework concept.

### Web, Auth & Testing

A new `@travetto/auth-web-oidc` module adds OpenID Connect support built on `openid-client` v6 (replacing `@travetto/auth-web-passport`, which along with `@travetto/web-connect` has been archived). For HTTP configuration, `@travetto/config`'s `@EnvVar` now supports environment variable expansion (`{ expand: true }`), and `@travetto/web-http` unifies server binding on `endpoint` (`WEB_HTTP_ENDPOINT`). For local development, self-signed TLS certificates are now generated explicitly with `trv web:tls-dev`, and `WebResponse.redirect()` accepts `URL` objects.

On the testing side, `@SkipIf` and `@SkipUnless` decorators let you skip suites or individual tests based on a predicate against the suite instance, and model query suites now run in parallel. On the runtime side, `AsyncIterableHelper` and `CodecUtil.toLines` add composable stream helpers without touching built-in prototypes.

### General Improvements

The VS Code plugin picked up JSON schema validation for `travetto` fields in `package.json`, a lightweight watch integration that restarts the TypeScript language server when needed, and a `View Compiled Output` command to jump straight from a source file to its emitted `.js` output. Beyond that, the usual round of dependency updates, documentation refreshes, and code cleanup rounds out the release.

### Breaking Changes & Upgrade Notes

If you are upgrading from 8.0, here are the main things to update:

- Bump TypeScript to `^7.1.2` and extend `@travetto/transformer/tsconfig.trv.json` in `tsconfig.json` (or run `npx trv-sync-tsconfig` in a monorepo).
- Rename `__index__.ts` files to `index.ts`, add explicit `.ts`/`.tsx` extensions to local imports, and mark type-only imports with `import type`.
- Update any scripts referencing `.trv_output` to use `dist/`.
- Update `@travetto/web-http` config from `bindAddress` to `endpoint` (`WEB_HTTP_ENDPOINT`), and `fetchUrl` references to `url`.
- From the 8.1 changes: swap `@View` for `Pick`/`Omit`, remove `idSource`/`idGenerator`/`no-generate`, generate local TLS certs with `trv web:tls-dev`, and switch `node:assert` imports to `node:assert/strict`.

For the full commit-level breakdown, see the [9.0](https://github.com/travetto/travetto/blob/main/notes/release/RELEASE_NOTES_9.0.md) and [8.1](https://github.com/travetto/travetto/blob/main/notes/release/RELEASE_NOTES_8.1.md) release notes on GitHub.

## What's Next?

The ecosystem is still waiting (6+ years now) on ES Decorators being fully ratified (including parameter decorators), along with support for standalone functions. Once those land in TypeScript, the framework will continue moving decorator behavior toward standard JS primitives where it makes sense.

A lot of 9.0 was about clearing the deck. With TypeScript 7.1 in place, the next focus is seeing how thin the remaining compilation layer can get, and letting standard tooling take on more of the work over time.
