#!/usr/bin/env node
// @ts-check
const { invoke } = await import('@travetto/compiler/support/invoke.ts');
await invoke('exec', '@travetto/cli/support/entry.trv.ts', ...process.argv.slice(2));
