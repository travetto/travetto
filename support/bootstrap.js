#!/usr/bin/env node
// @ts-check

import { existsSync, readFileSync } from 'node:fs';
import module from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

process.setSourceMapsEnabled(true);
Error.stackTraceLimit = Number.POSITIVE_INFINITY;

const originalEmitWarning = process.emitWarning.bind(process);
const workspaceModulesRoot = fileURLToPath(new URL('../module', import.meta.url));

module.registerHooks({
  resolve: (specifier, context, nextResolve) => {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (specifier.startsWith('@travetto/')) {
        const [, packageFolder, ...subpathParts] = specifier.split('/');
        if (packageFolder) {
          const relativeTarget = subpathParts.length ? subpathParts.join('/') : 'index.ts';
          const candidatePath = path.join(workspaceModulesRoot, packageFolder, relativeTarget);
          if (existsSync(candidatePath)) {
            return { url: pathToFileURL(candidatePath).href, shortCircuit: true };
          }
        }
      }
      throw error;
    }
  },
  load: (url, context, nextLoad) => {
    if (/[.]tsx?$/.test(url)) {
      const source = readFileSync(fileURLToPath(url), 'utf8');
      try {
        process.emitWarning = () => {};
        return { format: 'module', source: module.stripTypeScriptTypes(source), shortCircuit: true };
      } finally {
        process.emitWarning = originalEmitWarning;
      }
    }
    return nextLoad(url, context);
  }
});

process.env.TRV_COMPILER_WATCH = 'false';

const { Compiler } = await import(pathToFileURL(path.join(workspaceModulesRoot, 'compiler', 'src', 'compiler.ts')).href);
await Compiler.main();
