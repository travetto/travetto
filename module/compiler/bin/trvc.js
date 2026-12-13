#!/usr/bin/env node
// @ts-check
import './hook.js';

const { invoke } = await import('../support/invoke.ts');
await invoke(...process.argv.slice(2));
