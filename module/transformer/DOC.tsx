/** @jsxImportSource @travetto/doc/support */
import { c, d } from '@travetto/doc';

export const text = () => (
  <>
    <c.StdHeader />
    This module provides internal AST transformation support, declarative transformer registration, and shared utilities used by the
    framework's built-in transformers. Many modules build upon the foundational transformers defined in {d.module(
      '@travetto/manifest'
    )},{' '}
    {d.module('@travetto/runtime')}, {d.module('@travetto/schema')}, and {d.module('@travetto/di')}, which center around defining a registry
    of classes and associated type information. <br />
    Because working with the {d.library('Typescript')} API is delicate and subject to breaking changes, writing custom transformers is not
    recommended.
    <c.Section title="TypeScript Configuration">
      {d.module('@travetto/transformer')} exports a single shared configuration preset, {d.path('tsconfig.trv.json')}, configured with
      per-module {d.path('dist/')} output ({d.input('outDir: "${configDir}/dist"')}), {d.input('strict')}, and{' '}
      {d.input('verbatimModuleSyntax')}. Downstream applications and workspace packages extend it directly:
      <c.Code title="Sample tsconfig.json" src={JSON.stringify({ extends: '@travetto/transformer/tsconfig.trv.json' }, undefined, 2)} />
      <c.Note>
        In monorepos where a package&apos;s dev, test, or doc dependencies would introduce a circular TypeScript project reference (
        {d.input('TS6202')}), the {d.method('trv-sync-tsconfig')} script automatically splits those files into a separate{' '}
        {d.path('tsconfig.dev.json')} extending {d.path('tsconfig.trv.json')}. Non-cyclic packages keep a single {d.path('tsconfig.json')}.
      </c.Note>
    </c.Section>
    <c.Section title="Monorepos and Idempotency">
      Within the framework, any build or compile step will target the entire workspace, and for mono-repo projects, will include all
      modules. The optimization this provides is great, but comes with a strict requirement that all compilation processes need to be
      idempotent. This means that compiling a module directly, versus as a dependency should always produce the same output. This produces a
      requirement that all transformers are opt-in by the source code, and which transformers are needed in a file should be code-evident.
      This also means that no transformers are optional, as that could produce different output depending on the dependency graph for a
      given module.
    </c.Section>
  </>
);
