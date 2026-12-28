#!/usr/bin/env node
// @ts-check
import { syncTsconfigs } from '../dist/support/bin/sync-tsconfig.js';

const result = await syncTsconfigs();
console.log(`Synchronized ${result.written.length} of ${result.total} tsconfig files`);
