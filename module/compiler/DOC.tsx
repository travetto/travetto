/** @jsxImportSource @travetto/doc/support */
import fs from 'node:fs/promises';
import path from 'node:path';

import { c, DocRunUtil, d } from '@travetto/doc';
import { ExecUtil } from '@travetto/runtime';

const TrvcEntry = d.codeLink('trvc', 'bin/trvc.js', /#/);
const HELP_EXTRACT_PATTERN = /^\s{2}(?<name>-\S{1,30}(?:,\s{0,5}--\S{1,30})?)\s{2,50}(?<description>[^\r\n]{1,200})$/;

export const text = async () => {
  const workingDirectory = await DocRunUtil.createTemporaryWorkspace({
    name: '@travetto-doc/compiler',
    dependencies: { '@travetto/cli': '*' },
    devDependencies: { '@travetto/compiler': '*' }
  });

  await fs.writeFile(
    path.join(workingDirectory, 'tsconfig.json'),
    JSON.stringify({ extends: '@travetto/transformer/tsconfig.trv.json' }, undefined, 2),
    'utf8'
  );

  await DocRunUtil.run('trvc', ['-b'], { workingDirectory, spawn: ExecUtil.spawnPackageCommand });

  const output = (
    await DocRunUtil.run('trvc', ['--help'], {
      spawn: ExecUtil.spawnPackageCommand,
      filter: line => HELP_EXTRACT_PATTERN.test(line),
      env: { NO_COLOR: '1', FORCE_COLOR: '0' }
    })
  )
    .split('\n')
    .filter(line => !!line.trim())
    .map(line => line.match(HELP_EXTRACT_PATTERN)!.groups!)
    .map(({ name, description }) => (
      <li>
        {d.method(name ?? '')} - {(description ?? '').trim()}
      </li>
    ));

  return (
    <>
      <c.StdHeader />
      This module expands upon the {d.library('Typescript')} compiler, with the additional features:
      <ul>
        <li>Integration with the {d.module('Transformer')} module, allowing for rich, type-aware transformations</li>
        <li>
          Automatic conversion to either {d.library('EcmascriptModule')} or {d.library('CommonJS')} based on the {d.library('PackageJson')}{' '}
          {d.field('type')} value
        </li>
        <li>
          Enforces {d.input('verbatimModuleSyntax')} via {d.path('tsconfig.trv.json')} so type-only imports are cleanly handled by{' '}
          {d.library('Typescript')}
        </li>
        <li>
          Rewrites relative {d.path('.ts')} / {d.path('.tsx')} import extensions to {d.path('.js')} during emit using{' '}
          {d.library('Typescript')}&apos;s {d.input('rewriteRelativeImportExtensions')} option (passed to {d.method('transpileModule')}{' '}
          rather than {d.path('tsconfig.trv.json')} to avoid {d.input('TS2877')} on bare package subpath imports)
        </li>
      </ul>
      Beyond the {d.library('Typescript')} compiler functionality, the module provides the primary entry point into the development process.
      <c.Section title="CLI">
        The compiler cli, {TrvcEntry}, provides a {d.library('Typescript')}-compatible command-line facade for compilation operations.
        Within the framework, regardless of mono-repo or not, the compilation always targets the entire workspace configured by{' '}
        {d.path('tsconfig.json')}. With incremental caching, rebuilds carry minimal overhead while keeping all outputs synchronized. <br />
        The compiler cli supports the following options:
        <ul>{output}</ul>
        In addition to standard output, the compiler supports the environment variable {d.input('TRV_BUILD')} with values {d.input('debug')}
        , {d.input('info')}, {d.input('warn')}, or {d.input('none')} to control diagnostic logging verbosity during builds. Watch boundary
        lines and formatted {d.library('Typescript')} diagnostics are written directly to stdout to match {d.method('tsc')}.
        <c.Execution
          title="Sample trvc output with debug logging"
          cmd="trvc"
          args={['-b']}
          config={{
            env: { TRV_BUILD: 'debug' },
            workingDirectory,
            formatCommand: (cmd, args) => `TRV_BUILD=debug ${cmd} ${args.join(' ')}`
          }}
        />
        <c.Execution
          title="Sample trvc output with default log level"
          cmd="trvc"
          args={['-b']}
          config={{
            workingDirectory
          }}
        />
      </c.Section>
      <c.Section title="Compilation Architecture">
        The compiler will move through the following phases on a given compilation execution:
        <ul>
          <li>{d.method('Build Manifest')} - Produces the manifest for the given execution</li>
          <li>{d.method('Load Transformers')} - Loads all transformers defined in the manifest</li>
          <li>
            {d.method('Compute Startup Delta')} - Compares the output file system with the manifest to determine what needs to be compiled
            (bypassed on {d.input('--noEmit')})
          </li>
          <li>{d.method('Clear Output if Needed')} - When the compiler source or transformers change, invalidate the entire output</li>
          <li>
            {d.method('Persist Manifest(s)')} - Ensures the manifest is available for runtime execution. Multiple will be written if in a
            monorepo
          </li>
          <li>
            {d.method('Invoke Compiler')} - Runs the {d.library('Typescript')} compiler with the aforementioned enhancements
          </li>
        </ul>
      </c.Section>
    </>
  );
};
