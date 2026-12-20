#!/usr/bin/env node
// @ts-check
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const IS_TRUE = /^(true|yes|on|1)$/i;

/** @returns {never} */
function failNotBuilt() {
  console.error('Workspace is not built, run `trvc -b` (or set `TRV_AUTO_BUILD=true`)');
  process.exit(1);
}

if (IS_TRUE.test(process.env.TRV_AUTO_BUILD ?? '')) {
  let compilerPackage;
  try {
    compilerPackage = createRequire(path.join(process.cwd(), 'package.json')).resolve('@travetto/compiler/package.json');
  } catch {
    compilerPackage = createRequire(import.meta.url).resolve('@travetto/compiler/package.json');
  }
  const trvc = path.resolve(path.dirname(compilerPackage), 'bin/trvc.js');
  const result = spawnSync(process.argv0, [trvc, '-b'], { stdio: 'inherit' });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
  delete process.env.TRV_AUTO_BUILD;
}

let manifestModule;
try {
  manifestModule = await import('@travetto/manifest');
} catch (error) {
  if (error && typeof error === 'object' && 'code' in error && error.code === 'ERR_MODULE_NOT_FOUND') {
    throw failNotBuilt();
  }
  throw error;
}

const { getManifestContext, ManifestIndex, ManifestUtil } = manifestModule;
const context = getManifestContext();
const manifestLocation = ManifestUtil.getManifestLocation(context, context.main.name);
if (!existsSync(manifestLocation)) {
  throw failNotBuilt();
}
process.env.TRV_MANIFEST = manifestLocation;
const entry = new ManifestIndex(manifestLocation).getFromImport('@travetto/cli/support/entry.trv.ts')?.outputFile;
if (!entry || !existsSync(entry)) {
  throw failNotBuilt();
}
process.argv = [process.argv0, entry, ...args];
await import(pathToFileURL(entry).href);
