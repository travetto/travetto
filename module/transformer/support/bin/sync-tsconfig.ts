#!/usr/bin/env node
// @trv-no-transform
import { realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type * as ManifestModule from '@travetto/manifest';

type TsconfigReference = { path: string };

type PackageManifest = {
  name?: string;
  private?: boolean;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

type WorkspaceModule = {
  name: string;
  sourceFolder: string;
  sourcePath: string;
  internal: boolean;
  packageManifest: PackageManifest;
};

const WORKSPACE_IMPORT_PATTERN = /(?:from|import\s*\(|import)\s*['"]((?:@[^/'"]+\/)?[^/'"]+)(?:\/[^'"]*)?['"]/g;
const PACKAGE_SOURCE_PATTERNS = ['index.ts', 'src/**/*.ts', 'src/**/*.tsx', 'bin/**/*.ts', 'support/**/*.ts', 'support/**/*.tsx'];
const PACKAGE_EXCLUDE_PATTERNS = ['support/fixtures/**', 'support/resources/**'];
const TEST_AND_DOCUMENT_PATTERNS = ['test/**/*.ts', 'test/**/*.tsx', 'doc/**/*.ts', 'doc/**/*.tsx', 'DOC.tsx'];
const TEST_EXCLUDE_PATTERNS = ['test/fixtures/**'];
const LEAF_SOURCE_PATTERNS = [...PACKAGE_SOURCE_PATTERNS, ...TEST_AND_DOCUMENT_PATTERNS];
const LEAF_EXCLUDE_PATTERNS = [...PACKAGE_EXCLUDE_PATTERNS, ...TEST_EXCLUDE_PATTERNS];

/**
 * Normalize path separators to forward slashes
 */
function toPosix(filePath: string): string {
  return filePath.replaceAll('\\', '/');
}

/**
 * Compute a relative extends specifier anchored with a leading dot
 */
function toRelativeExtend(fromDirectory: string, targetPath: string): string {
  const relativePath = toPosix(path.relative(fromDirectory, targetPath));
  return relativePath.startsWith('.') ? relativePath : `./${relativePath}`;
}

/**
 * Compute a relative Project Reference path
 */
function toRelativeReference(fromDirectory: string, targetPath: string): string {
  return toPosix(path.relative(fromDirectory, targetPath)) || '.';
}

/**
 * Collect files matching glob patterns relative to a directory
 */
async function collectGlob(patterns: readonly string[], directory: string, exclude?: readonly string[]): Promise<string[]> {
  const matches: string[] = [];
  for await (const entry of fs.glob(patterns, { cwd: directory, ...(exclude ? { exclude } : {}) })) {
    matches.push(entry);
  }
  return matches;
}

/**
 * Parse a UTF-8 JSON file
 */
async function readJson<T>(filePath: string): Promise<T> {
  return JSON.parse(await fs.readFile(filePath, 'utf8')) as T;
}

/**
 * Load @travetto/manifest from dist when built, falling back to workspace TypeScript source on a fresh clone
 */
async function loadManifest(): Promise<typeof ManifestModule> {
  try {
    return await import('@travetto/manifest');
  } catch {
    const localIndex = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../manifest/index.ts');
    return await import(pathToFileURL(localIndex).href);
  }
}

/**
 * Discover workspace root and all workspace modules via @travetto/manifest
 */
async function discoverWorkspaceModules(
  startDirectory: string
): Promise<{ workspaceRoot: string; mono: boolean; modules: WorkspaceModule[] }> {
  const { getManifestContext, PackageUtil } = await loadManifest();
  const context = getManifestContext(startDirectory);
  const workspaceRoot = context.workspace.path;
  if (!context.workspace.mono) {
    return { workspaceRoot, mono: false, modules: [] };
  }
  const workspaceEntries = PackageUtil.queryWorkspaces(context);
  const discovered: WorkspaceModule[] = [];

  for (const entry of workspaceEntries) {
    const sourcePath = path.resolve(entry.path);
    const sourceFolder = toPosix(path.relative(workspaceRoot, sourcePath));
    if (!sourceFolder || sourceFolder === '.') {
      continue;
    }
    const packageManifest = await readJson<PackageManifest>(path.join(sourcePath, 'package.json'));
    if (!packageManifest.name) {
      continue;
    }
    discovered.push({
      name: packageManifest.name,
      sourceFolder,
      sourcePath,
      internal: packageManifest.private === true,
      packageManifest
    });
  }

  return {
    workspaceRoot,
    mono: true,
    modules: discovered.toSorted((left, right) => left.sourceFolder.localeCompare(right.sourceFolder))
  };
}

/**
 * Resolve the root path of @travetto/transformer for shared tsconfig presets
 */
function resolveTransformerRoot(workspaceRoot: string, publishableByName: Map<string, WorkspaceModule>): string {
  const workspaceTransformer = publishableByName.get('@travetto/transformer');
  if (workspaceTransformer) {
    return workspaceTransformer.sourcePath;
  }
  const requireFromWorkspace = createRequire(path.join(workspaceRoot, 'package.json'));
  return path.dirname(requireFromWorkspace.resolve('@travetto/transformer/package.json'));
}

/**
 * Scan TypeScript source files for imported publishable workspace package names
 */
async function scanWorkspaceImports(sourceFiles: string[], publishableNames: Set<string>, selfName: string): Promise<Set<string>> {
  const found = new Set<string>();
  const contents = await Promise.all(sourceFiles.map(file => fs.readFile(file, 'utf8')));
  for (const text of contents) {
    for (const match of text.matchAll(WORKSPACE_IMPORT_PATTERN)) {
      const packageName = match[1];
      if (packageName !== selfName && publishableNames.has(packageName)) {
        found.add(packageName);
      }
    }
  }
  return found;
}

/**
 * Deduplicate and sort referenced publishable workspace modules
 */
function collectDependencies(
  names: Iterable<string>,
  publishableByName: Map<string, WorkspaceModule>,
  selfName: string
): WorkspaceModule[] {
  const unique = new Set<string>();
  for (const name of names) {
    if (name !== selfName && publishableByName.has(name)) {
      unique.add(name);
    }
  }
  return [...unique]
    .map(name => publishableByName.get(name)!)
    .toSorted((left, right) => left.sourceFolder.localeCompare(right.sourceFolder));
}

/**
 * Write JSON configuration only when structural content differs from disk
 */
async function writeIfChanged(filePath: string, payload: Record<string, unknown>): Promise<boolean> {
  try {
    const existingText = await fs.readFile(filePath, 'utf8');
    if (JSON.stringify(JSON.parse(existingText)) === JSON.stringify(payload)) {
      return false;
    }
  } catch {
    // Target file does not exist or cannot be parsed cleanly yet
  }
  await fs.writeFile(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return true;
}

/**
 * Return true if adding edges from source to any target would create a cycle in the reference graph
 */
function wouldCreateCycle(adjacency: Map<string, Set<string>>, source: string, targets: Iterable<string>): boolean {
  const queue = [...targets];
  const visited = new Set<string>();
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current === source) {
      return true;
    }
    if (visited.has(current)) {
      continue;
    }
    visited.add(current);
    const neighbors = adjacency.get(current);
    if (neighbors) {
      for (const neighbor of neighbors) {
        if (!visited.has(neighbor)) {
          queue.push(neighbor);
        }
      }
    }
  }
  return false;
}

/**
 * Remove a stale generated file if it exists
 */
async function removeIfExists(filePath: string): Promise<void> {
  await fs.rm(filePath, { force: true });
}

/**
 * Synchronize per-module tsconfig.json, cycle-breaking tsconfig.dev.json, leaf tsconfigs, tsconfig.root.json, and root tsconfig.json
 */
export async function syncTsconfigs(startDirectory = process.cwd()): Promise<{ written: string[]; total: number }> {
  const { workspaceRoot, mono, modules: workspaceModules } = await discoverWorkspaceModules(startDirectory);

  if (!mono) {
    const rootTsconfigPath = path.resolve(workspaceRoot, 'tsconfig.json');
    try {
      await fs.access(rootTsconfigPath);
      return { written: [], total: 1 };
    } catch {
      await fs.writeFile(rootTsconfigPath, `${JSON.stringify({ extends: '@travetto/transformer/tsconfig.trv.json' }, null, 2)}\n`, 'utf8');
      return { written: ['tsconfig.json'], total: 1 };
    }
  }

  const publishableByName = new Map(workspaceModules.filter(module => !module.internal).map(module => [module.name, module]));
  const publishableNames = new Set(publishableByName.keys());
  const transformerRoot = resolveTransformerRoot(workspaceRoot, publishableByName);
  const baseTsconfigPath = path.resolve(transformerRoot, 'tsconfig.trv.json');

  const activeReferences = new Map<string, Set<string>>();
  for (const module of publishableByName.values()) {
    const coreNames = [
      ...Object.keys(module.packageManifest.dependencies ?? {}),
      ...Object.keys(module.packageManifest.peerDependencies ?? {})
    ];
    activeReferences.set(
      module.name,
      new Set(collectDependencies(coreNames, publishableByName, module.name).map(dependency => dependency.name))
    );
  }

  const rootReferences: TsconfigReference[] = [];
  const written: string[] = [];
  let total = 0;

  const recordWrite = async (targetPath: string, payload: Record<string, unknown>): Promise<void> => {
    total += 1;
    if (await writeIfChanged(targetPath, payload)) {
      written.push(toPosix(path.relative(workspaceRoot, targetPath)));
    }
  };

  for (const module of workspaceModules) {
    const { packageManifest } = module;
    const coreDependencyNames = [
      ...Object.keys(packageManifest.dependencies ?? {}),
      ...Object.keys(packageManifest.peerDependencies ?? {})
    ];
    const allDeclaredNames = [...coreDependencyNames, ...Object.keys(packageManifest.devDependencies ?? {})];
    const devTsconfigPath = path.resolve(module.sourcePath, 'tsconfig.dev.json');

    if (!module.internal) {
      const testAndDocumentEntries = await collectGlob(TEST_AND_DOCUMENT_PATTERNS, module.sourcePath, TEST_EXCLUDE_PATTERNS);
      const coreDependencies = collectDependencies(coreDependencyNames, publishableByName, module.name);
      const coreReferences = coreDependencies.map(dependency => ({
        path: toRelativeReference(module.sourcePath, dependency.sourcePath)
      }));

      if (testAndDocumentEntries.length === 0) {
        const moduleTsconfig: Record<string, unknown> = {
          extends: toRelativeExtend(module.sourcePath, baseTsconfigPath),
          compilerOptions: {
            composite: true
          },
          include: PACKAGE_SOURCE_PATTERNS,
          exclude: PACKAGE_EXCLUDE_PATTERNS,
          ...(coreReferences.length ? { references: coreReferences } : {})
        };
        await recordWrite(path.resolve(module.sourcePath, 'tsconfig.json'), moduleTsconfig);
        await removeIfExists(devTsconfigPath);
        rootReferences.push({ path: module.sourceFolder });
      } else {
        const importedNames = await scanWorkspaceImports(
          testAndDocumentEntries.map(file => path.resolve(module.sourcePath, file)),
          publishableNames,
          module.name
        );
        const devDependencies = collectDependencies([...allDeclaredNames, ...importedNames], publishableByName, module.name);
        const currentReferences = activeReferences.get(module.name)!;
        const extraDevNames = devDependencies.map(dependency => dependency.name).filter(name => !currentReferences.has(name));
        const needsDevSplit = wouldCreateCycle(activeReferences, module.name, extraDevNames);

        if (!needsDevSplit) {
          for (const name of extraDevNames) {
            currentReferences.add(name);
          }
          const combinedReferences = devDependencies.map(dependency => ({
            path: toRelativeReference(module.sourcePath, dependency.sourcePath)
          }));
          const moduleTsconfig: Record<string, unknown> = {
            extends: toRelativeExtend(module.sourcePath, baseTsconfigPath),
            compilerOptions: {
              composite: true
            },
            include: LEAF_SOURCE_PATTERNS,
            exclude: LEAF_EXCLUDE_PATTERNS,
            ...(combinedReferences.length ? { references: combinedReferences } : {})
          };
          await recordWrite(path.resolve(module.sourcePath, 'tsconfig.json'), moduleTsconfig);
          await removeIfExists(devTsconfigPath);
          rootReferences.push({ path: module.sourceFolder });
        } else {
          const moduleTsconfig: Record<string, unknown> = {
            extends: toRelativeExtend(module.sourcePath, baseTsconfigPath),
            compilerOptions: {
              composite: true
            },
            include: PACKAGE_SOURCE_PATTERNS,
            exclude: PACKAGE_EXCLUDE_PATTERNS,
            ...(coreReferences.length ? { references: coreReferences } : {})
          };
          await recordWrite(path.resolve(module.sourcePath, 'tsconfig.json'), moduleTsconfig);
          rootReferences.push({ path: module.sourceFolder });

          const devDependencyReferences = devDependencies.map(dependency => ({
            path: toRelativeReference(module.sourcePath, dependency.sourcePath)
          }));
          const devTsconfig: Record<string, unknown> = {
            extends: toRelativeExtend(module.sourcePath, baseTsconfigPath),
            compilerOptions: {
              composite: false
            },
            include: TEST_AND_DOCUMENT_PATTERNS,
            exclude: TEST_EXCLUDE_PATTERNS,
            references: [{ path: '.' }, ...devDependencyReferences]
          };
          await recordWrite(devTsconfigPath, devTsconfig);
          rootReferences.push({ path: `${module.sourceFolder}/tsconfig.dev.json` });
        }
      }
    } else {
      const leafEntries = await collectGlob(LEAF_SOURCE_PATTERNS, module.sourcePath, LEAF_EXCLUDE_PATTERNS);
      const importedNames = await scanWorkspaceImports(
        leafEntries.map(file => path.resolve(module.sourcePath, file)),
        publishableNames,
        module.name
      );
      const leafReferences = collectDependencies([...allDeclaredNames, ...importedNames], publishableByName, module.name).map(
        dependency => ({
          path: toRelativeReference(module.sourcePath, dependency.sourcePath)
        })
      );

      const hasResources = await fs
        .stat(path.resolve(module.sourcePath, 'resources'))
        .then(stats => stats.isDirectory())
        .catch(() => false);
      const leafTsconfig: Record<string, unknown> = {
        extends: toRelativeExtend(module.sourcePath, baseTsconfigPath),
        compilerOptions: {
          rootDir: '.'
        },
        ...(hasResources ? { exclude: ['resources/**'] } : {}),
        ...(leafReferences.length ? { references: leafReferences } : {})
      };
      await recordWrite(path.resolve(module.sourcePath, 'tsconfig.json'), leafTsconfig);
      await removeIfExists(devTsconfigPath);
      rootReferences.push({ path: module.sourceFolder });
    }
  }

  rootReferences.sort((left, right) => left.path.localeCompare(right.path));
  const rootEntries = await collectGlob(PACKAGE_SOURCE_PATTERNS, workspaceRoot, PACKAGE_EXCLUDE_PATTERNS);
  const importedNames =
    rootEntries.length > 0
      ? await scanWorkspaceImports(
          rootEntries.map(file => path.resolve(workspaceRoot, file)),
          publishableNames,
          ''
        )
      : [];
  const rootProjectReferences = collectDependencies(importedNames, publishableByName, '').map(dependency => ({
    path: toRelativeReference(workspaceRoot, dependency.sourcePath)
  }));
  const rootProjectTsconfig: Record<string, unknown> = {
    extends: toRelativeExtend(workspaceRoot, baseTsconfigPath),
    compilerOptions: {
      composite: true
    },
    include: PACKAGE_SOURCE_PATTERNS,
    exclude: PACKAGE_EXCLUDE_PATTERNS,
    ...(rootProjectReferences.length ? { references: rootProjectReferences } : {})
  };
  await recordWrite(path.resolve(workspaceRoot, 'tsconfig.root.json'), rootProjectTsconfig);
  rootReferences.push({ path: 'tsconfig.root.json' });

  rootReferences.sort((left, right) => left.path.localeCompare(right.path));
  const rootTsconfigPath = path.resolve(workspaceRoot, 'tsconfig.json');
  const existingRoot = await readJson<Record<string, unknown>>(rootTsconfigPath).catch(() => undefined);
  const {
    include: _include,
    extends: _extends,
    compilerOptions: _compilerOptions,
    files: _files,
    references: _references,
    ...rootRest
  } = existingRoot ?? {};
  await recordWrite(rootTsconfigPath, {
    ...rootRest,
    extends: toRelativeExtend(workspaceRoot, baseTsconfigPath),
    compilerOptions: {
      noEmit: true
    },
    files: [],
    references: rootReferences
  });

  return { written, total };
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const result = await syncTsconfigs();
  console.log(`Synchronized ${result.written.length} of ${result.total} tsconfig files`);
}
