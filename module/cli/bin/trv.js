#!/usr/bin/env node
// @ts-check
import '@travetto/compiler/bin/hook.js';

// oxlint-disable-next-line no-restricted-imports -- pre-dist bootstrap until PR-20
const { invoke } = await import('@travetto/compiler/support/invoke.ts');
await invoke('exec', '@travetto/cli/support/entry.trv.ts', ...process.argv.slice(2));
