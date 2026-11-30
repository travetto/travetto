# TypeScript 7.1 Migration Checklist

Companion execution checklist for [ts71-migration.md](./ts71-migration.md).

## Constraints
- [x] **No test files modified** (`**/test/**` untouched)
- [x] **Strict scope**: Only `@travetto/transformer`, `@travetto/compiler` (excluding tests), `support/transformer.*`, `notes/design/2026/`, and `package-lock.json` modified
- [x] **Erasable TypeScript** (`erasableSyntaxOnly: true`) maintained for `@travetto/compiler` and `@travetto/transformer`
- [x] **Repo coding standards**: `#private` fields/methods, no abbreviations on new identifiers, no `Boolean`/`Number`/`String` coercion, updated `__index__.ts`

---

## Phase 1: Branch & Dependency Setup
- [x] Create `feat/ts71-migration` branch from `main`
- [x] Stop `trvc` daemon (`npx trvc stop`)
- [x] Update `module/transformer/package.json` to `typescript@7.1.0-dev.20261129.1` (`7.1.0-beta` lacked `getOriginalNode`, `canHaveDecorators`, `getCombinedNodeFlags`, and typed `enums/`) and run `npm install`
- [x] Verify installed `node_modules/typescript/dist/api/sync/api.d.ts` and `factory.generated.d.ts` expose `Printer`, `getDeclarationEmit`, `getJavaScriptEmit`, `transpileModule`, `batch`, `Snapshot.update`, `isSourceFileDefaultLibrary`

## Phase 2: `@travetto/transformer` AST Facade & Utilities
- [x] Create `module/transformer/src/ast/factory.ts` (`AstFactory` wrapper + `createModifiersFromModifierFlags` + `createUniqueName`)
- [x] Create `module/transformer/src/ast/index.ts` (TS 7.1 AST types, enums, guards, `getDecorators`, `getJSDocReturnType`, `getOriginalNode`, `isRemoteNode`)
- [x] Port `module/transformer/src/util/core.ts`
- [x] Port `module/transformer/src/util/declaration.ts`
- [x] Port `module/transformer/src/util/decorator.ts`
- [x] Port `module/transformer/src/util/doc.ts`
- [x] Port `module/transformer/src/util/import.ts`
- [x] Port `module/transformer/src/util/literal.ts`
- [x] Update `module/transformer/__index__.ts` barrel exports

## Phase 3: `@travetto/transformer` Resolver, Importer, State, Visitor, Manager
- [x] Port `module/transformer/src/types/shared.ts` & `module/transformer/src/types/visitor.ts`
- [x] Port `module/transformer/src/resolver/types.ts` & `module/transformer/src/resolver/cache.ts` (keyed by `tsType.id`)
- [x] Port `module/transformer/src/resolver/service.ts` (`getOriginalNode` unwrap, `isSourceFileDefaultLibrary`, snapshot-scoped JSDoc & decorator caches, `checker.getTypeArguments`, `NodeHandle.resolve()`)
- [x] Port `module/transformer/src/resolver/builder.ts` (`isClassType`, `isOptionalDeclaration`, no `TypeObject` mutation, `TemplateLiteralType`, `Property`/`Method` changes)
- [x] Port `module/transformer/src/importer.ts` (batched `getSymbolAtLocation`, type-only binding stripping on both `ImportDeclaration` and `ExportDeclaration`)
- [x] Port `module/transformer/src/state.ts`
- [x] Port `module/transformer/src/visitor.ts` (drop `TransformationContext`, use `typescript/ast/visitor`)
- [x] Port `module/transformer/src/manager.ts` (shared `SimpleResolver`, `transform(sourceFile)`)

## Phase 4: `@travetto/compiler` Core (Stage 1 Emit)
- [x] Port `module/compiler/src/ts-proxy.ts` (`typescript/sync`, `typescript/ast`, `typescript/ast/is`)
- [x] Port `module/compiler/src/state.ts` (`API`, `Snapshot`, `Program`, `Project`, `api.batch()` for diagnostics + `.d.ts`, Stage 1 `printFile` → `transpileModule`, incremental `Snapshot.update({ fileNotifications })`, `dispose()`)
- [x] Port `module/compiler/src/compiler.ts` (clean `state.dispose()` on `#shutdown`)

## Phase 5: Concrete Transformers (+ Helpers & Doc Example)
- [x] Port `module/runtime/support/transformer.rewrite-path-import.ts`
- [x] Port `module/runtime/support/transformer.dynamic-import.ts`
- [x] Port `module/runtime/support/transformer.debug-method.ts`
- [x] Port `module/runtime/support/transformer.console-log.ts`
- [x] Port `module/runtime/support/transformer.function-metadata.ts` & `module/runtime/support/transformer/metadata.ts`
- [x] Port `module/runtime/support/transformer.concrete-type.ts`
- [x] Port `module/test/support/transformer.assert.ts`
- [x] Port `module/schema/support/transformer.schema.ts` & `module/schema/support/transformer/util.ts`
- [x] Port `module/transformer/doc/transformer.upper.ts`
- [x] Port `global-test/transformer-test/support/transformer.upper-case.ts`

## Phase 6: Stage 1 Build & Core Test Gate
- [x] `npx trvc clean` + `npx trvc info` reports `'watch-start'` with 0 errors
- [x] Pass `npx trv test "module/compiler/test/**/*"` (10/10)
- [x] Pass `npx trv test "module/runtime/test/**/*"` (99/99)
- [x] Pass `npx trv test "module/schema/test/**/*"` (98/98)
- [x] Pass `npx trv test "module/test/test/**/*"` (19/25, 0 failed, 6 skipped)
- [x] Pass `npx trv test "module/di/test/**/*"` (24/24)
- [x] Pass `npx trv test "module/email-inky/test/*.tsx"` (46/46)
- [x] `module/pack` checked (no `test/` suite; Rollup integration checked)
- [x] Pass `npx trv test "global-test/transformer-test/test/**/*"` (1/1)

## Phase 7: Stage 2 Exact Source Maps (`AstPatcher`)
- [x] Implement `AstPatcher` (`magic-string` + batched `printNode.gen` + `@jridgewell/trace-mapping` / `@jridgewell/gen-mapping`)
- [x] Wire `AstPatcher` into `CompilerState.compileSourceFile`
- [x] Verify runtime `--enable-source-maps` stack traces and exact line/column mapping (`module/runtime/test/util.ts` 99/99 PASS)

## Phase 8: Full Suite, Lint & Final Scope Audit
- [x] Full monorepo `npx trvc clean` + build passes with 0 errors (7.10s for 1,131 files)
- [x] Full test suite (`npx trv test -f tap-summary`) passes (1,438/1,477 passed, 0 failed, 0 errored, 39 skipped)
- [x] Formatting & linting (`npm run format && npm run lint`) passes (0 warnings, 0 errors across 1,080 files)
- [x] Zero orphaned `tsc` processes after `npx trvc stop` and test runs
- [x] Verify `git diff --name-only main` contains zero test files and zero out-of-scope files
