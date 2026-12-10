/** @jsxImportSource @travetto/doc/support */

import fs from 'node:fs/promises';
import path from 'node:path';

import { c, type DocJSXElement, d } from '@travetto/doc';
import { Runtime, RuntimeIndex, toConcrete } from '@travetto/runtime';

import type { DocumentShape } from './src/types.ts';
import { DocCommand } from './support/cli.doc.ts';

function NodeList({ src }: { src: string }): DocJSXElement {
  const lines = src.split(/\n/g);
  const compRe = /^const (\S+): CompFn.*?\/\/\s*(.*)\s*$/;
  const features = lines
    .filter(line => compRe.test(line))
    .map(line => {
      const [, name, desc] = line.match(compRe)!;
      return { name, desc };
    });

  const children = features
    .toSorted((a, b) => a.name.localeCompare(b.name))
    .map(feature => (
      <li>
        {d.method(feature.name)} - {feature.desc}
      </li>
    ));

  return <ul>{...children}</ul>;
}

export const text = async () => {
  const nodeContents = await fs.readFile(RuntimeIndex.getSourceFile('@travetto/doc/src/jsx.ts'), 'utf8');

  return (
    <>
      <c.StdHeader />
      This module provides the ability to generate documentation in {d.library('HTML')} and/or {d.library('Markdown')}. The module relies on
      integrating with the source of the project, and providing a fully referenced code-base. This allows for automatic updates when code is
      changed and/or refactored.
      <c.Code title="Document Sample" src="doc/sample.tsx" />
      <c.Code title="Document Context" src={toConcrete<DocumentShape>()} />
      As you can see, you need to export a field named {d.field('text')} as the body of the help text. The {d.field('text')} field can be
      either a direct invocation or an async function that returns the expected document output.
      <c.Note>
        By design all the node types provided are synchronous in nature. This is intentionally, specifically with respect to invoking
        commands and ensuring singular operation.
      </c.Note>
      <c.Section title="Node Types">
        <NodeList src={nodeContents} />
      </c.Section>
      <c.Section title="Libraries">
        Some of the more common libraries are provided as the {d.method('d.library')} method. The purpose of this is to have consistent
        references to common utilities to help keep external linking simple.
      </c.Section>
      <c.Section title="Modules">
        You can also link to other {d.library('Travetto')} based modules as needed. The {d.method('d.module')} object relies on what is
        already imported into your project, and reference the package.json of the related module. If the module is not installed, doc
        generation will fail.
      </c.Section>
      <c.CliHelpSection commandClass={DocCommand}>
        <c.CliHelpDescription commandClass={DocCommand} short />
        <c.CliHelpExecution commandClass={DocCommand} />
        By default, running the command will output the {d.library('Markdown')} content directly to the terminal.
        <c.Execution
          title="Sample CLI Output"
          cmd="trv"
          args={['doc', '-i', 'doc/sample.tsx', '-o', 'html']}
          config={{ workingDirectory: path.resolve(Runtime.workspace.path, 'doc-exec/doc') }}
        />
      </c.CliHelpSection>
    </>
  );
};
