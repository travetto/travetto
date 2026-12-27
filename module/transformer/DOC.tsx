/** @jsxImportSource @travetto/doc/support */
import { c, d } from '@travetto/doc';

export const text = () => (
  <>
    <c.StdHeader />
    This module provides internal AST transformation support, declarative transformer registration, and shared utilities used by the
    framework's built-in transformers. Many modules build upon the foundational transformers defined in {d.module('Manifest')},{' '}
    {d.module('Registry')}, {d.module('Schema')}, and {d.module('Di')}, which center around defining a registry of classes and associated
    type information. <br />
    Because working with the {d.library('Typescript')} API is delicate and subject to breaking changes, writing custom transformers is not
    recommended.
    <c.Section title="TypeScript Configuration Presets">
      All presets share the same per-module {d.path('dist/')} output directory ({d.input('outDir: "${configDir}/dist"')}), and exist to
      keep project reference boundaries clean:
      <ul>
        <li>
          {d.path('tsconfig.trv.json')} - Shared base compiler options ({d.input('strict')}, {d.input('verbatimModuleSyntax')},{' '}
          {d.input('noEmit: true')}) — also used directly by consumer apps and leaf packages
        </li>
        <li>
          {d.path('tsconfig.trv-package.json')} - {d.input('composite: true')}, {d.input('emitDeclarationOnly: true')}; includes runtime
          and published code ({d.path('index.ts')}, {d.path('src/')}, {d.path('bin/')}, {d.path('support/')})
        </li>
        <li>
          {d.path('tsconfig.trv-test.json')} - {d.input('composite: false')}, {d.input('noEmit: true')}; includes {d.path('test/')},{' '}
          {d.path('doc/')}, and {d.path('DOC.tsx')} so dev dependencies like {d.module('Test')} and {d.module('Doc')} do not enter the
          runtime reference graph
        </li>
      </ul>
      <c.Note>
        Packages that are referenced by others keep {d.path('tsconfig.json')} and {d.path('tsconfig.test.json')} separate to avoid circular
        TypeScript project references ({d.input('TS6202')}) between core modules and dev tooling ({d.module('Test')}, {d.module('Doc')}).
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
