#!/usr/bin/env node
import { existsSync } from 'node:fs';

const distEntry = new URL('../dist/bin/trvc.js', import.meta.url);
await import((existsSync(distEntry) ? distEntry : new URL('./trvc.ts', import.meta.url)).href);
