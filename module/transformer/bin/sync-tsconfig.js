#!/usr/bin/env node
import { existsSync } from 'node:fs';
import module from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const distEntry = new URL('../dist/bin/sync-tsconfig.js', import.meta.url);
const needsBootstrap = !existsSync(distEntry);

if (needsBootstrap) {
  const modulesRoot = fileURLToPath(new URL('../..', import.meta.url));
  const resolveWorkspaceSource = (specifier) => {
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
      return resolveWorkspaceSource(specifier) ?? nextResolve(specifier, context);
    }
  });
}

const { syncTsconfigs } = await import((needsBootstrap ? new URL('./sync-tsconfig.ts', import.meta.url) : distEntry).href);
const result = await syncTsconfigs();
console.log(`Synchronized ${result.written.length} of ${result.total} tsconfig files`);
