# Framework Maintainer Instructions

## Toolchain & Workflow
- **Compiler (`trvc`)**: Never invoke `tsc` directly. Run `npx trvc -b` for one-shot incremental builds, `npx trvc -w` for watch mode, `npx trvc --clean` to clear compiled outputs and caches, and `npx trvc -b --noEmit` to type-check without emitting. Local `trv <cmd>` requires an existing build unless `TRV_AUTO_BUILD=true` is set (`CI`, `pack`, `pack:*`, `lint`, `lint:*`, and `test` auto-build by default; set `TRV_AUTO_BUILD=false` to opt out).
- **Linting**: Always run `npx trv lint:check --fix && npx trv lint:format` as a final step after making code changes.
- **Documentation Generation**: Run `npx trv repo:exec -- trv doc` when updating documentation so both module docs and website docs (`related/website`) are generated.
- **Barrel Exports**: Keep `index.ts` files updated when adding or removing source files.
- **Module Dependencies**: Every active module under `module/` must declare `"tslib": "catalog:"` and every `@travetto/*` or third-party package it directly imports (including transformer-injected imports like `@travetto/schema`) in its own `package.json` `dependencies`. Run `npm run sync-tsconfig` after updating module dependencies. Only `@travetto/manifest` declares `"engines"`—do not duplicate it across root or other module `package.json` files.
- **Generated & Archived Files**: Never manually edit generated outputs (such as `openapi.yml`) or modify files in `archived/`.

## PR & Maintenance Discipline
- **Stacked PRs**: When splitting large changes into dependent PR chains, use `gh stack` (`init`, `sync`, `submit`) to manage branches locally and link PRs on GitHub.
- **Minimal Churn**: Keep changes tightly scoped to the requested task or bug fix. Do not touch, reformat, or rename unrelated code (including expanding existing abbreviations outside the PR scope) or make purely cosmetic/stylistic rewrites.
- **Minimal Surface & Edge Cases**: Implement only the usage patterns actually present in this repo—do not add speculative wrappers, re-exports, or defensive state for hypothetical edge cases without asking first.
- **Placement & Root Causes**: Place new helpers in existing domain classes rather than bloating thin adapter/proxy files, and fix boundary or stack-frame issues at their source instead of adding skip-lists or extra parameters.
- **Intentional Deletions**: Never restore or re-add code that was intentionally removed unless explicitly requested by the user.
- **Instruction Hygiene**: Follow the selective update policy in `.agents/AGENTS.md`—only record cross-cutting repo conventions or explicit user rule requests here, never module-specific implementation details.

## Framework Coding Standards
- **Visibility & Class Modifiers**: Do not use TypeScript visibility modifiers (`private`, `protected`, `public`) or the `override` keyword. Use standard ECMAScript public by default and `#private` fields/methods for private state.
- **Minimal Decorator Usage**: Rely on Travetto's AST reflection and defaults instead of redundant decorators:
  - Omit `@Required()` on non-optional properties (`prop: string`).
  - Omit `@PathParam()` / `@QueryParam()` when method parameter names match route/query parameters.
  - Omit `@Body()` on `@Post()`, `@Put()`, or `@Patch()` endpoint parameters typed with schema DTOs.
  - Prefer JSDoc comments (`/** ... */`) over `@Description()`.
- **Code Style & Safety**:
  - Do not use abbreviations on new identifiers unless explicitly approved.
  - Prefer declarative object literals with inline conditional spreading (`...(condition ? { ... } : {})`) over mutating objects via `if` statements.
  - Use optional chaining (`?.`) instead of non-null assertions (`!`) on registry and schema lookups.
  - Avoid using `Boolean`, `Number`, or `String` for type coercion unless necessary (prefer `!!value` / `!value` for boolean coercion, `+value` for numeric conversion, and `.toString()` or `` `${value}` `` for string conversion).
  - Avoid reaching for ternary expressions—and never nest them—unless they clearly improve readability over `if` / `else` blocks.
  - Prefer `try / catch` blocks over inline `.catch()` on promises unless handling an intentionally unawaited promise.
  - Expose a single canonical descriptive type name rather than creating short or duplicate type aliases.
- **Inline SQL Formatting**: Place each main SQL clause (`SELECT`, `FROM`, `WHERE`, `GROUP BY`, `ORDER BY`) on its own line. Put optional clauses (e.g., `LIMIT`, `OFFSET`) on their own line via inlined conditional expressions (`${limit !== undefined ? `LIMIT ${limit}` : ''}`) rather than intermediate variables.
- **Dependency Injection**: Do not add defensive null checks on `@Inject()` properties. In standalone scripts or tests, call `await Registry.init()` before accessing services.
- **Testing Conventions**:
  - Use `@SkipIf(suite => boolean)` and `@SkipUnless(suite => boolean)` from `@travetto/test` (predicates must be functions receiving the suite instance, not static booleans).
  - Do not manually set `.id` on models in tests when creating or upserting records, as IDs are autogenerated via `ModelConfig.idGenerator` and validated as 32-char hex UUIDs. Only set `.id` explicitly when testing custom ID preservation or querying/updating/deleting a non-existent ID (using a simple string like `'randomId'`).
- **Model & Storage Conventions**:
  - Compose compound query filters in model services via `ModelQueryUtil.getWhereClause(cls, ...)` rather than manually stitching backend-specific filter objects.
  - Keep `deleteModel` / `deleteStorage` (DDL destruction; must be idempotent and ignore not-found errors via `ModelStorageUtil.runAndIgnoreNotFound`) distinct from `truncateModel` / `truncateBlob` (data purge without dropping schema; must throw on missing tables). Runtime data purges (e.g., `CacheService.purge()`) must call `truncateModel`.

## `@travetto/llm-support` Module Rules
- **Framework Code Exposure**: Any framework reference code exposed to LLMs must originate from sample usage files under `doc/`, never from `src/` or internal files.
- **Catalog & Contract Discipline**: Keep operation metadata, tool names, and schema contracts explicit, deterministic, and backward-compatible. Track excluded operations in `src/recommendation.ts` and ensure new operations include integrity/discoverability tests.

## Release Blog Posts
- **Voice & Audience**: Write in the author's direct, prose-first, understated style from the live blog posts at `https://travetto.blogspot.com/` / `travetto.dev/blog` (e.g., `7.0.0` and earlier), aimed at framework consumers rather than monorepo contributors—avoid marketing phrasing, internal module mechanics, and bold-label bullet lists (except short checklists like Upgrade Notes).
- **Accuracy & Structure**: Check the live previous blog post and current codebase before drafting so earlier releases or superseded commits aren't misattributed, use full GitHub URLs rather than relative repo links, title posts as `<version> - <subtitle>`, and end with a forward-looking `What's Next?` section.