#!/usr/bin/env node
// @ts-check
import { existsSync, readFileSync } from 'node:fs';
import module from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const distInvoke = new URL('../dist/support/invoke.js', import.meta.url);
const needsBootstrap = !existsSync(distInvoke);
const isWatch = process.argv.includes('-w') || process.argv.includes('--watch');
const target = needsBootstrap ? new URL('../support/invoke.ts', import.meta.url) : distInvoke;

if (needsBootstrap || isWatch) {
  const modulesRoot = fileURLToPath(new URL('../..', import.meta.url));
  /**
   * @param {string} packageDirectory
   * @param {string[]} subpathParts
   * @returns {string | undefined}
   */
  const resolvePackageEntry = (packageDirectory, subpathParts) => {
    if (subpathParts.length > 0) {
      return subpathParts.join('/');
    }
    const packageFile = path.join(packageDirectory, 'package.json');
    if (!existsSync(packageFile)) {
      return undefined;
    }
    const pkg = JSON.parse(readFileSync(packageFile, 'utf8'));
    const rootExport = typeof pkg.exports === 'string' ? pkg.exports : pkg.exports?.['.'];
    const rawTarget =
      typeof rootExport === 'string' ? rootExport : (rootExport?.import ?? rootExport?.default ?? rootExport?.node ?? pkg.main);
    if (typeof rawTarget !== 'string') {
      return undefined;
    }
    const normalized = rawTarget.replace(/^\.\//, '').replace(/^dist\//, '');
    const exact = path.join(packageDirectory, normalized);
    if (existsSync(exact)) {
      return normalized;
    }
    const tsCandidate = normalized.replace(/\.[cm]?js$/, '.ts');
    return existsSync(path.join(packageDirectory, tsCandidate)) ? tsCandidate : undefined;
  };
  /** @param {string} specifier */
  const resolveWorkspaceSource = specifier => {
    if (!specifier.startsWith('@travetto/')) {
      return undefined;
    }
    const [, packageName, ...subpathParts] = specifier.split('/');
    if (!packageName) {
      return undefined;
    }
    const packageDirectory = path.join(modulesRoot, packageName);
    const relativeEntry = resolvePackageEntry(packageDirectory, subpathParts);
    if (!relativeEntry) {
      return undefined;
    }
    const candidate = path.join(packageDirectory, relativeEntry);
    return existsSync(candidate) ? { url: pathToFileURL(candidate).href, shortCircuit: true } : undefined;
  };

  module.registerHooks({
    resolve: (specifier, context, nextResolve) => {
      try {
        const resolved = nextResolve(specifier, context);
        if (!resolved.url.startsWith('file:') || existsSync(fileURLToPath(resolved.url))) {
          return resolved;
        }
      } catch (error) {
        const fallback = resolveWorkspaceSource(specifier);
        if (fallback) {
          return fallback;
        }
        throw error;
      }
      const fallback = resolveWorkspaceSource(specifier);
      if (fallback) {
        return fallback;
      }
      return nextResolve(specifier, context);
    }
  });
}

const { invoke } = await import(target.href);
await invoke(...process.argv.slice(2));
