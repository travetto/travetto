#!/usr/bin/env node
// @ts-check
import { existsSync } from 'node:fs';
import module from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const distInvoke = new URL('../dist/support/invoke.js', import.meta.url);
let target = distInvoke;

if (!existsSync(distInvoke)) {
  const modulesRoot = fileURLToPath(new URL('../..', import.meta.url));
  /** @param {string} specifier */
  const resolveWorkspaceSource = specifier => {
    if (!specifier.startsWith('@travetto/')) {
      return undefined;
    }
    const [, packageName, ...subpathParts] = specifier.split('/');
    if (!packageName) {
      return undefined;
    }
    const candidate = path.join(modulesRoot, packageName, subpathParts.length ? subpathParts.join('/') : 'index.ts');
    return existsSync(candidate) ? { url: pathToFileURL(candidate).href, shortCircuit: true } : undefined;
  };

  module.registerHooks({
    resolve: (specifier, context, nextResolve) => {
      try {
        const resolved = nextResolve(specifier, context);
        if (!resolved.url.startsWith('file:') || existsSync(fileURLToPath(resolved.url))) {
          return resolved;
        }
      } catch (error) {
        const fallback = resolveWorkspaceSource(specifier);
        if (fallback) {
          return fallback;
        }
        throw error;
      }
      const fallback = resolveWorkspaceSource(specifier);
      if (fallback) {
        return fallback;
      }
      return nextResolve(specifier, context);
    }
  });
  target = new URL('../support/invoke.ts', import.meta.url);
}

const { invoke } = await import(target.href);
await invoke(...process.argv.slice(2));
