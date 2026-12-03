# TypeScript 7.1 Migration — PR #591 Review Guide

> Companion to [`ts71-migration.md`](./ts71-migration.md) and [`ts71-migration-checklist.md`](./ts71-migration-checklist.md).
> Filters the 41 changed files down to the 9 files with architectural tradeoffs or subtle semantics, separating them from mechanical TS 7.1 API updates.

---

## Must-Review (Core Architecture & Subtle Correctness)

1. **[`module/compiler/src/state.ts`](../../../module/compiler/src/state.ts)** — *Full compiler lifecycle rewrite*
   - Check incremental `Snapshot` lifecycle (`createSnapshot` / `snapshot.update` / `dispose`), `#pendingChanged`/`#pendingCreated`/`#pendingDeleted`/`#rootFilesDirty` tracking during watch mode, and snapshot disposal on shutdown/errors (`Compiler.#shutdown` → `CompilerState.dispose()`).
   - Check the split emit path: `getDeclarationEmit` + diagnostics batched via `api.batch(...)`, native `getJavaScriptEmit` when untransformed, and `AstPatcher.patchAndTranspile` when transformed.

2. **[`module/compiler/src/patcher.ts`](../../../module/compiler/src/patcher.ts)** — *New ~590-line AST splicer*
   - Evaluate whether exact `.js.map` line/column alignment justifies maintaining this layer vs. plain `api.printer.printFile` → `api.transpileModule`.
   - If keeping it, review edit ordering (`prependLeft` vs. `appendLeft` vs. `appendRight` at shared offsets), statement/modifier diffing edge cases, `@jridgewell/{trace,gen}-mapping` composition, and the `printFile` fallback + leading `@jsx*` pragma preservation.

3. **[`module/transformer/src/importer.ts`](../../../module/transformer/src/importer.ts)** — *Isolated emit type-only stripping*
   - Because `api.transpileModule` lacks cross-file type info, `ImportManager` uses batched `checker.getSymbolAtLocation` + `#isValueSymbol` to strip type-only specifiers from **both** imports and re-exports (dropping empty declarations).
   - Review edge cases: aliased symbols (`SymbolFlags.Alias` → `getAliasedSymbol`), ambient/unknown symbols (kept conservatively via `isUnknownSymbol`), default + named imports, side-effect imports, and the fixed specifier quote-stripping regex.

4. **[`module/compiler/src/server/server.ts`](../../../module/compiler/src/server/server.ts)** — *Server shutdown & socket cleanup*
   - Replaced `removeAllListeners('listening')` (which stripped Node's internal HTTP connection tracker) with targeted `off()` cleanup and explicit SSE listener teardown (`listener.end()` / `socket.destroy()`) in `close()`.
   - Verify no regressions in watch reconnects or concurrent `trvc` calls.

---

## Worth Reviewing (Public Surface & Caching Semantics)

5. **[`module/transformer/src/ast/index.ts`](../../../module/transformer/src/ast/index.ts) & [`module/transformer/src/ast/factory.ts`](../../../module/transformer/src/ast/factory.ts)** — *Compatibility facade (`ts` namespace & `AstFactory`)*
   - Re-exported as `export * as ts` from [`module/transformer/__index__.ts`](../../../module/transformer/__index__.ts) so downstream transformers keep `ts.*` conventions and TS 6 factory helpers (`createTrue`, `createFalse`, `createNull`, `createThis`, `createSuper`, `createPrefixMinus`, `createUniqueName`, `createModifiersFromModifierFlags`).
   - Confirm you are comfortable supporting this exported surface transitionally (or long-term).

6. **[`module/transformer/src/resolver/service.ts`](../../../module/transformer/src/resolver/service.ts) & [`module/transformer/src/util/doc.ts`](../../../module/transformer/src/util/doc.ts)** — *Snapshot-scoped caching & static hook*
   - Added snapshot-scoped `#jsDocTagCache` and `#decoratorCache` in `SimpleResolver` (important for build speed over IPC), wired into `DocUtil` via static `DocUtil.setTagLookup(...)`.
   - Check that `DocUtil`'s static callback is always cleanly replaced when a new `Snapshot` / `SimpleResolver` is initialized.

7. **[`module/transformer/src/resolver/builder.ts`](../../../module/transformer/src/resolver/builder.ts)** — *Optionality tracking without mutating `Type` singletons*
   - Replaced `Object.defineProperty(memberType, UNDEFINED, ...)` (which mutates TS 7.1's shared `Type` singletons) with `{ type, optional }` entries in `tsFieldTypes` + `context.optional`.

8. **[`module/transformer/src/util/decorator.ts`](../../../module/transformer/src/util/decorator.ts)** — *Modifier array ordering*
   - `spliceDecorators` now inserts new decorators *before* non-decorator modifiers (`export`, `static`, `async`, etc.) instead of appending to the end, because TS 7.1's printer emits modifiers in exact array order.

---

## Safe to Skim

Mechanical TS 7.1 API adaptations (`.escapedText` → `.text`, `.questionToken` → `.postfixToken`, `getOriginalNode`/`isRemoteNode`, `CoreUtil.getNodeText` / `WeakMap` synthetic text, `NodeHandle.resolve()`):

- Concrete transformers: `global-test/transformer-test/support/transformer.upper-case.ts`, `module/runtime/support/transformer.*`, `module/runtime/support/transformer/metadata.ts`, `module/schema/support/transformer.*`, `module/test/support/transformer.assert.ts`
- Core transformer plumbing & utils: `module/transformer/src/{manager,visitor,state}.ts`, `module/transformer/src/resolver/{cache,types}.ts`, `module/transformer/src/types/{shared,visitor}.ts`, `module/transformer/src/util/{core,declaration,import,literal}.ts`
- Docs, compiler disposal, & dependencies: `module/compiler/src/compiler.ts` (`dispose()`), removal of `module/compiler/src/ts-proxy.ts`, `module/transformer/doc/transformer.upper.ts`, `package.json` / `package-lock.json`
