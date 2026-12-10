/** @jsxImportSource @travetto/doc/support */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { c, DocRunUtil, d } from '@travetto/doc';
import { ExecUtil, Runtime } from '@travetto/runtime';

const TrvcEntry = d.codeLink('trvc', 'bin/trvc.js', /#/);
const HELP_EXTRACT_PATTERN = /^\s{0,5}[*]\s+(?<name>[^-]+?)\s{0,50}-\s{0,5}(?<description>.+?)\s*$/;
const buildTerminalSource = (command: string, output: string): string => (output ? `$ ${command}\n\n${output}` : `$ ${command}`);

export const text = async () => {
  const tempDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'trv-doc-compiler-'));
  let debugOutput = '';
  let defaultOutput = '';

  try {
    await fs.writeFile(
      path.join(tempDirectory, 'package.json'),
      JSON.stringify({
        name: '@travetto-doc/compiler',
        type: 'module',
        dependencies: { '@travetto/cli': '*' },
        devDependencies: { '@travetto/compiler': '*' },
        travetto: { build: { compilerUrl: 'http://localhost:25539' } }
      }),
      'utf8'
    );
    await fs.symlink(path.resolve(Runtime.workspace.path, 'node_modules'), path.join(tempDirectory, 'node_modules'), 'dir');

    await DocRunUtil.run('trvc', ['build'], { workingDirectory: tempDirectory, spawn: ExecUtil.spawnPackageCommand });
    debugOutput = await DocRunUtil.run('trvc', ['build'], {
      workingDirectory: tempDirectory,
      spawn: ExecUtil.spawnPackageCommand,
      env: { TRV_BUILD: 'debug' },
      rewrite: value => value.replace(/pid=\d+/g, 'pid=000000')
    });
    defaultOutput = await DocRunUtil.run('trvc', ['build'], {
      workingDirectory: tempDirectory,
      spawn: ExecUtil.spawnPackageCommand,
      rewrite: value => value.replace(/pid=\d+/g, 'pid=000000')
    });
  } finally {
    await fs.rm(tempDirectory, { recursive: true, force: true });
  }

  const output = (
    await DocRunUtil.run('trvc', [], {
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
        {d.method(name ?? '')} - {description ?? ''}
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
        <li>Removal of type only imports which can break {d.library('EcmascriptModule')}-style output</li>
        <li>
          Automatic addition of {d.path('.js')} extension to imports to also support {d.library('EcmascriptModule')}-style output
        </li>
      </ul>
      Beyond the {d.library('Typescript')} compiler functionality, the module provides the primary entry point into the development process.
      <c.Section title="CLI">
        The compiler cli, {TrvcEntry} is the entry point for compilation-related operations. It has the ability to check for active builds,
        and ongoing watch operations to ensure only one process is building at a time. Within the framework, regardless of mono-repo or not,
        the compilation always targets the entire project. With the efficient caching behavior, this leads to generally a minimal overhead
        but allows for centralization of all operations. <br />
        The compiler cli supports the following operations:
        <ul>{output}</ul>
        In addition to the normal output, the compiler supports an environment variable {d.input('TRV_BUILD')} that supports the following
        values: {d.input('debug')}, {d.input('info')}, {d.input('warn')} or {d.input('none')}. This provides different level of logging
        during the build process which is helpful to diagnose any odd behaviors. When invoking an unknown command (e.g.{' '}
        {d.method('<other>')} from above), the default level is {d.input('warn')}. Otherwise the default logging level is {d.input('info')}.
        <c.Terminal
          language="bash"
          title="Sample trv output with debug logging"
          src={buildTerminalSource('TRV_BUILD=debug trvc build', debugOutput)}
        />
        <c.Terminal
          language="bash"
          title="Sample trv output with default log level"
          src={buildTerminalSource('trvc build', defaultOutput)}
        />
      </c.Section>
      <c.Section title="Compilation Architecture">
        The compiler will move through the following phases on a given compilation execution:
        <ul>
          <li>
            {d.method('Compiler Server')} - Provides a simple HTTP interface to watching compiler file and state changes, and synchronizing
            multiple processes
          </li>
          <li>
            {d.method('Build Compiler')} - Leverages {d.library('Typescript')} to build files needed to execute compiler
          </li>
          <li>{d.method('Build Manifest')} - Produces the manifest for the given execution</li>
          <li>
            {d.method('Build Transformers')} - Leverages {d.library('Typescript')} to compile all transformers defined in the manifest
          </li>
          <li>
            {d.method('Produce Manifest Delta')} - Compare the output file system with the manifest to determine what needs to be compiled
          </li>
          <li>{d.method('Clear all output if needed')} - When the compiler source or transformers change, invalidate the entire output</li>
          <li>
            {d.method('Persist Manifest(s)')} - Ensure the manifest is available for the compiler to leverage. Multiple will be written if
            in a monorepo
          </li>
          <li>
            {d.method('Invoke Compiler')} - Run {d.library('Typescript')} compiler with the aforementioned enhancements
          </li>
        </ul>
      </c.Section>
    </>
  );
};
