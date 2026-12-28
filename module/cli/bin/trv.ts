// @trv-no-transform
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import type * as ManifestModule from '@travetto/manifest';

const args = process.argv.slice(2);
const IS_TRUE = /^(true|yes|on|1)$/i;
const AUTO_BUILD_COMMANDS = /^(pack(:|$)|lint(:|$)|test$)/;

try {
  process.loadEnvFile();
} catch (error) {
  if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) {
    throw error;
  }
}

process.setSourceMapsEnabled(true);
if (!process.env.NODE_OPTIONS?.includes('--enable-source-maps')) {
  process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ''} --enable-source-maps`.trim();
}
Error.stackTraceLimit = Number.POSITIVE_INFINITY;

function failNotBuilt(): never {
  console.error('Workspace is not built, run `trvc -b` (or set `TRV_AUTO_BUILD=true`)');
  process.exit(1);
}

const rawAutoBuild = process.env.TRV_AUTO_BUILD;
const shouldAutoBuild =
  rawAutoBuild !== undefined ? IS_TRUE.test(rawAutoBuild) : IS_TRUE.test(process.env.CI ?? '') || AUTO_BUILD_COMMANDS.test(args[0] ?? '');

if (shouldAutoBuild) {
  let compilerPackage: string | undefined;
  try {
    compilerPackage = createRequire(path.join(process.cwd(), 'package.json')).resolve('@travetto/compiler/package.json');
  } catch {
    try {
      compilerPackage = createRequire(import.meta.url).resolve('@travetto/compiler/package.json');
    } catch (error) {
      if (rawAutoBuild !== undefined) {
        throw error;
      }
    }
  }
  if (compilerPackage) {
    if (!existsSync(path.join(process.cwd(), 'tsconfig.json'))) {
      let transformerPackage: string | undefined;
      try {
        transformerPackage = createRequire(compilerPackage).resolve('@travetto/transformer/package.json');
      } catch {
        // Ignore if transformer package cannot be resolved
      }
      if (transformerPackage) {
        const syncTsconfig = path.resolve(path.dirname(transformerPackage), 'bin/sync-tsconfig.js');
        const syncResult = spawnSync(process.argv0, [syncTsconfig], { stdio: 'inherit' });
        if (syncResult.error) {
          throw syncResult.error;
        }
        if (syncResult.status !== 0) {
          process.exit(syncResult.status ?? 1);
        }
      }
    }
    const trvc = path.resolve(path.dirname(compilerPackage), 'bin/trvc.js');
    const result = spawnSync(process.argv0, [trvc, '-b'], { stdio: 'inherit' });
    if (result.error) {
      throw result.error;
    }
    if (result.status !== 0) {
      process.exit(result.status ?? 1);
    }
    process.env.TRV_AUTO_BUILD = 'false';
  }
}

let manifestModule: typeof ManifestModule;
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
const manifest = await ManifestUtil.ensureManifest();
process.env.TRV_MANIFEST = manifestLocation;
const entry = new ManifestIndex(manifest).getFromImport('@travetto/cli/support/entry.trv.ts')?.outputFilePath;
if (!entry || !existsSync(entry)) {
  throw failNotBuilt();
}
process.argv = [process.argv0, entry, ...args];
await import(pathToFileURL(entry).href);
