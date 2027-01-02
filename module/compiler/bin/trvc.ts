import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const isDist = import.meta.url.includes('/dist/bin/');
const packageRoot = new URL(isDist ? '../../' : '../', import.meta.url);
const distInvoke = new URL('dist/support/invoke.js', packageRoot);
const needsBootstrap = !existsSync(distInvoke);
const isWatch = process.argv.includes('-w') || process.argv.includes('--watch');
const isWorkspaceCompiler = !packageRoot.pathname.includes('/node_modules/');
const target = needsBootstrap ? new URL('support/invoke.ts', packageRoot) : distInvoke;

if (needsBootstrap || (isWatch && isWorkspaceCompiler)) {
  const hooksUrl = new URL('../transformer/bin/workspace-hooks.js', packageRoot);
  if (existsSync(hooksUrl)) {
    const { registerWorkspaceHooks } = (await import(hooksUrl.href)) as {
      registerWorkspaceHooks: (modulesRoot: string) => void;
    };
    registerWorkspaceHooks(fileURLToPath(new URL('..', packageRoot)));
  }
}

const { invoke } = await import(target.href);
await invoke(...process.argv.slice(2));
