# 8.0.0 - Slow and Steady

## What's Changed

This is a major release focused on modernizing storage, removing native build headaches, speeding up developer tooling, and tightening alignment with TypeScript 6.0 and Node 26. Most of the big shifts are under the hood in how SQL models, indexing, linting, and binaries work, with a few breaking changes to be aware of when upgrading.

### SQL Storage Overhaul

The biggest change in 8.0 is a redesign of `@travetto/model-sql` and its providers (`@travetto/model-mysql`, `@travetto/model-postgres`, and `@travetto/model-sqlite`). Historically, relational models relied on multi-table schemas, foreign keys, and complex joins for nested objects and arrays. That worked, but it brought a lot of migration friction and object-mapping overhead with it.

With 8.0, SQL models move to a hybrid single-table design. Scalar fields (strings, numbers, booleans, dates, enums) map to dedicated columns with `NOT NULL` constraints on required top-level fields, while nested objects and arrays are stored in native JSON columns. You get straightforward single-table schemas and native JSON querying alongside normal SQL transactions. The older multi-table engine has been moved to `archived/model-*` for reference.

### First-Class Indexing

Indexing has been pulled out and rebuilt as its own contract via `@travetto/model-indexed`. Previously, structured indexing was tied too closely to full ad-hoc query support, which made things awkward for key-value and document stores like DynamoDB, Firestore, Redis, and Memory.

In 8.0, `ModelIndexSupport` works consistently across index-enabled providers. It adds `updateByIndex()` and `updateByPartialIndex()` for mutating records without a primary-key lookup first, `pageByIndex()` and `pageByIndexWithFilter()` with prefix matching, and batched `listByIndex()` streaming with `AbortSignal` support.

### Native Node SQLite

In `@travetto/model-sqlite`, `better-sqlite3` has been replaced with Node's built-in `node:sqlite` module. That removes the native C++ compilation step entirely—no more `node-gyp` errors, lighter installs, and much smoother cross-platform setups across macOS, Linux, and Windows.

### Linting & Formatting with Oxlint & Oxfmt

To keep feedback loops fast across both the monorepo and consumer projects, legacy linting has been replaced with **Oxlint** and **Oxfmt** under `@travetto/lint` (`@travetto/eslint` is now deprecated). Setup is simpler, formatting and static analysis run dramatically faster, and promise handling is enforced out of the box.

### TypeScript 6.0, Node 26 & Runtime Cleanup

The compiler pipeline, transformers, and framework core have moved to TypeScript 6.0 and Node 26. Date and time helpers in `@travetto/runtime` now align with native `Temporal` semantics, and binary handling across `runtime`, `model`, and `web` has been unified around `Blob` and `ReadableStream` to avoid unnecessary `toBuffer()` conversions.

### Built-In LLM Guidance

To make AI-assisted development work better out of the box, `@travetto/llm-support` now integrates guidance directly into project scaffolding. When bootstrapping a project, Travetto generates `.agents/AGENTS.md` tailored to your setup so coding assistants have accurate framework conventions, routing rules, and decorator context right away.

### Web, DI & General Improvements

Web RPC controllers can now return browser redirects directly, and controller routes inherit path parameters from base classes. Dependency injection lifecycle hooks have been reworked around explicit `@PostConstruct` decorators, and CLI execution and help rendering have been streamlined.

### Breaking Changes & Upgrade Notes

If you are upgrading from 7.x, here are the main things to check:

* Upgrade to TypeScript 6.0 and Node 26.
* Review any custom SQL queries or migrations that assumed multi-table schemas instead of the new hybrid single-table JSON layout.
* Replace `@travetto/eslint` with `@travetto/lint` (Oxlint / Oxfmt).
* Replace any custom `toBuffer()` assumptions on binary data with standard `Blob` / `ReadableStream` handling.

For the full commit-level breakdown, see the [8.0 release notes](https://github.com/travetto/travetto/blob/main/notes/release/RELEASE_NOTES_8.0.md) on GitHub.

## What's Next?

The ecosystem is still waiting on ES Decorators (including parameter decorators and standalone functions) to settle in TypeScript. Meanwhile, with TypeScript's move toward a Go-based core in 7+, we will be keeping a close eye on how our compilation pipeline and custom AST transforms should evolve—and looking for ways to make them even smaller.
