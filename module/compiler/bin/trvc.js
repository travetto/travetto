#!/usr/bin/env node
// @ts-check
const { invoke } = await import('../dist/support/invoke.js');
await invoke(...process.argv.slice(2));
