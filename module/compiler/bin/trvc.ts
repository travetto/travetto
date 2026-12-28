// @trv-no-transform
import { existsSync } from 'node:fs';
import module from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const isDist = import.meta.url.includes('/dist/bin/');
const packageRoot = new URL(isDist ? '../../' : '../', import.meta.url);
const distInvoke = new URL('dist/support/invoke.js', packageRoot);
const needsBootstrap = !existsSync(distInvoke);
const isWatch = process.argv.includes('-w') || process.argv.includes('--watch');
const isWorkspaceCompiler = !packageRoot.pathname.includes('/node_modules/');
const target = needsBootstrap ? new URL('support/invoke.ts', packageRoot) : distInvoke;

if (needsBootstrap || (isWatch && isWorkspaceCompiler)) {
  const modulesRoot = fileURLToPath(new URL('..', packageRoot));
  const resolveWorkspaceSource = (specifier: string): { url: string; shortCircuit: boolean } | undefined => {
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
}

const { invoke } = await import(target.href);
await invoke(...process.argv.slice(2));
