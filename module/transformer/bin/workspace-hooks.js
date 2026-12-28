import { existsSync } from 'node:fs';
import module from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * Register a Node resolve hook that falls back to workspace TypeScript sources for @travetto/* packages
 * @param {string} modulesRoot
 */
export function registerWorkspaceHooks(modulesRoot) {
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
