#!/usr/bin/env node
import { existsSync } from 'node:fs';

const distEntry = new URL('../dist/bin/sync-tsconfig.js', import.meta.url);
const { syncTsconfigs } = await import((existsSync(distEntry) ? distEntry : new URL('./sync-tsconfig.ts', import.meta.url)).href);
const result = await syncTsconfigs();
console.log(`Synchronized ${result.written.length} of ${result.total} tsconfig files`);
