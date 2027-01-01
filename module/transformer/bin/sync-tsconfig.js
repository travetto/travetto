#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const distEntry = new URL('../dist/bin/sync-tsconfig.js', import.meta.url);
const needsBootstrap = !existsSync(distEntry);

if (needsBootstrap) {
  const { registerWorkspaceHooks } = await import('./workspace-hooks.js');
  registerWorkspaceHooks(fileURLToPath(new URL('../..', import.meta.url)));
}

const { syncTsconfigs } = await import((needsBootstrap ? new URL('./sync-tsconfig.ts', import.meta.url) : distEntry).href);
const force = process.argv.includes('--force') || process.argv.includes('-f');
const result = await syncTsconfigs(process.cwd(), { force });
console.log(`Synchronized ${result.written.length} of ${result.total} tsconfig files`);
