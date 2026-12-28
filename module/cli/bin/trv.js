#!/usr/bin/env node
import { existsSync } from 'node:fs';

const distEntry = new URL('../dist/bin/trv.js', import.meta.url);
await import((existsSync(distEntry) ? distEntry : new URL('./trv.ts', import.meta.url)).href);
