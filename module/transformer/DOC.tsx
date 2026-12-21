/** @jsxImportSource @travetto/doc/support */
import fs from 'node:fs/promises';

import { c, d } from '@travetto/doc';
import { RuntimeIndex } from '@travetto/runtime';

export const text = async () => {
  const output = (await fs.readFile(RuntimeIndex.getFromImport('@travetto/transformer/doc/upper')!.outputFile, 'utf8')).replace(
    /\b(Test|name|age|dob|computeAge)\b/g,
    value => value.toUpperCase()
  );

  return (
    <>
      <c.StdHeader />
      This module provides support for enhanced AST transformations, and declarative transformer registration, with common patterns to
      support all the transformers used throughout the framework. Transformations are located by {d.path(
        'support/transformer.<name>.ts'
      )}{' '}
      as the filename. <br />
      The module is primarily aimed at extremely advanced usages for things that cannot be detected at runtime. The {d.module(
        'Registry'
      )}{' '}
      module already has knowledge of all {d.input('class')}es and {d.input('field')}s, and is able to listen to changes there. Many of the
      modules build upon work by some of the foundational transformers defined in {d.module('Manifest')}, {d.module('Registry')},{' '}
      {d.module('Schema')} and {d.module('Di')}. These all center around defining a registry of classes, and associated type information.{' '}
      <br />
      Because working with the {d.library('Typescript')} API can be delicate (and open to breaking changes), creating new transformers
      should be done cautiously.
      <c.Section title="TypeScript Configuration Presets">
        All presets share the same per-module {d.path('dist/')} output directory ({d.input('outDir: "${configDir}/dist"')}), and exist to
        keep project reference boundaries clean:
        <ul>
          <li>
            {d.path('tsconfig.trv.json')} - Shared base compiler options ({d.input('strict')}, {d.input('verbatimModuleSyntax')},{' '}
            {d.input('noEmit: true')})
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
          <li>
            {d.path('tsconfig.trv-leaf.json')} - Single-config variant for leaf apps and packages that nothing else references (includes
            both runtime and test/doc files)
          </li>
        </ul>
        <c.Note>
          Packages that are referenced by others keep {d.path('tsconfig.json')} and {d.path('tsconfig.test.json')} separate to avoid
          circular TypeScript project references ({d.input('TS6202')}) between core modules and dev tooling ({d.module('Test')},{' '}
          {d.module('Doc')}).
        </c.Note>
      </c.Section>
      <c.Section title="Monorepos and Idempotency">
        Within the framework, any build or compile step will target the entire workspace, and for mono-repo projects, will include all
        modules. The optimization this provides is great, but comes with a strict requirement that all compilation processes need to be
        idempotent. This means that compiling a module directly, versus as a dependency should always produce the same output. This produces
        a requirement that all transformers are opt-in by the source code, and which transformers are needed in a file should be
        code-evident. This also means that no transformers are optional, as that could produce different output depending on the dependency
        graph for a given module.
      </c.Section>
      <c.Section title="Custom Transformer">
        Below is an example of a transformer that upper cases all {d.input('class')}, {d.input('method')} and {d.input('param')}{' '}
        declarations. This will break any code that depends upon it as we are redefining all the identifiers at compile time.
        <c.Code title="Sample Transformer - Upper case all declarations" src="doc/transformer.upper.ts" />
        <c.Note>This should be a strong indicator that it is very easy to break code in unexpected ways.</c.Note>
        <c.Code title="Sample Input" src="doc/upper.ts" />
        <c.Code title="Sample Output" src={output} language="javascript" />
      </c.Section>
    </>
  );
};
