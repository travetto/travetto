#!/usr/bin/env node
// @trv-no-transform
import { realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import nodePath from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type * as ManifestModule from '@travetto/manifest';

type TsconfigReference = { path: string };

type WorkspaceModule = {
  name: string;
  sourceFolder: string;
  sourcePath: string;
  internal: boolean;
  packageManifest: ManifestModule.Package;
};

type TsconfigOptions = {
  fromDirectory: string;
  baseTsconfigPath: string;
  compilerOptions?: Record<string, unknown>;
  include?: readonly string[];
  references?: TsconfigReference[];
};

const WORKSPACE_IMPORT_PATTERN = /(?:from|import\s*\(|import)\s*['"]((?:@[^/'"]+\/)?[^/'"]+)(?:\/[^'"]*)?['"]/g;
const PACKAGE_SOURCE_PATTERNS = ['index.ts', 'src/**/*.ts', 'src/**/*.tsx', 'bin/**/*.ts', 'support/**/*.ts', 'support/**/*.tsx'];
const TEST_AND_DOCUMENT_PATTERNS = ['test/**/*.ts', 'test/**/*.tsx', 'doc/**/*.ts', 'doc/**/*.tsx', 'DOC.tsx'];
const ALL_SOURCE_PATTERNS = [...PACKAGE_SOURCE_PATTERNS, ...TEST_AND_DOCUMENT_PATTERNS];
const SCAN_EXCLUDE_PATTERNS = ['**/fixtures/**', '**/resources/**'];

/**
 * Load @travetto/manifest from dist when built, falling back to workspace TypeScript source on a fresh clone
 */
async function loadManifest(): Promise<typeof ManifestModule> {
  try {
    return await import('@travetto/manifest');
  } catch {
    const localIndex = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '../../../manifest/index.ts');
    return await import(pathToFileURL(localIndex).href);
  }
}

/**
 * Collect files matching glob patterns relative to a directory
 */
async function collectGlob(patterns: readonly string[], directory: string): Promise<string[]> {
  const matches: string[] = [];
  for await (const entry of fs.glob(patterns, { cwd: directory, exclude: SCAN_EXCLUDE_PATTERNS })) {
    matches.push(entry);
  }
  return matches;
}

/**
 * Extract declared runtime and peer dependency names from a package manifest
 */
function getCoreDependencyNames(packageManifest: ManifestModule.Package): string[] {
  return [...Object.keys(packageManifest.dependencies ?? {}), ...Object.keys(packageManifest.peerDependencies ?? {})];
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
 * Scan source files and declared dependency names for referenced publishable workspace modules
 */
async function resolveDependencies(
  directory: string,
  relativeFiles: string[],
  declaredNames: Iterable<string>,
  publishableByName: Map<string, WorkspaceModule>,
  selfName: string
): Promise<WorkspaceModule[]> {
  const names = new Set(declaredNames);
  const contents = await Promise.all(relativeFiles.map(file => fs.readFile(nodePath.resolve(directory, file), 'utf8')));
  for (const text of contents) {
    for (const match of text.matchAll(WORKSPACE_IMPORT_PATTERN)) {
      names.add(match[1]);
    }
  }
  return collectDependencies(names, publishableByName, selfName);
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
    for (const neighbor of adjacency.get(current) ?? []) {
      if (!visited.has(neighbor)) {
        queue.push(neighbor);
      }
    }
  }
  return false;
}

/**
 * Synchronize per-module tsconfig.json, cycle-breaking tsconfig.dev.json, optional tsconfig.root.json, and root tsconfig.json
 */
export async function syncTsconfigs(startDirectory = process.cwd()): Promise<{ written: string[]; total: number }> {
  const { getManifestContext, PackageUtil, path } = await loadManifest();
  const context = getManifestContext(startDirectory);
  const workspaceRoot = context.workspace.path;

  if (!context.workspace.mono) {
    const rootTsconfigPath = nodePath.resolve(workspaceRoot, 'tsconfig.json');
    try {
      await fs.access(rootTsconfigPath);
      return { written: [], total: 1 };
    } catch {
      await fs.writeFile(rootTsconfigPath, `${JSON.stringify({ extends: '@travetto/transformer/tsconfig.trv.json' }, null, 2)}\n`, 'utf8');
      return { written: ['tsconfig.json'], total: 1 };
    }
  }

  const toRelativePath = (fromDirectory: string, targetPath: string, anchorDot = false): string => {
    const relativePath = path.toPosix(nodePath.relative(fromDirectory, targetPath));
    if (!anchorDot) {
      return relativePath || '.';
    }
    return relativePath.startsWith('.') ? relativePath : `./${relativePath}`;
  };

  const toReferences = (fromDirectory: string, modules: WorkspaceModule[]): TsconfigReference[] =>
    modules.map(dependency => ({ path: toRelativePath(fromDirectory, dependency.sourcePath) }));

  const buildTsconfig = (options: TsconfigOptions): Record<string, unknown> => ({
    extends: toRelativePath(options.fromDirectory, options.baseTsconfigPath, true),
    ...(options.compilerOptions ? { compilerOptions: options.compilerOptions } : {}),
    ...(options.include ? { include: options.include } : {}),
    ...(options.references?.length ? { references: options.references } : {})
  });

  const workspaceModules: WorkspaceModule[] = [];
  for (const entry of PackageUtil.queryWorkspaces(context)) {
    const sourcePath = nodePath.resolve(entry.path);
    const sourceFolder = path.toPosix(nodePath.relative(workspaceRoot, sourcePath));
    if (!sourceFolder || sourceFolder === '.') {
      continue;
    }
    const packageManifest = PackageUtil.readPackage(sourcePath, true);
    if (!packageManifest.name || packageManifest.name === 'untitled') {
      continue;
    }
    workspaceModules.push({
      name: packageManifest.name,
      sourceFolder,
      sourcePath,
      internal: packageManifest.private === true,
      packageManifest
    });
  }
  workspaceModules.sort((left, right) => left.sourceFolder.localeCompare(right.sourceFolder));

  const publishableByName = new Map(workspaceModules.filter(module => !module.internal).map(module => [module.name, module]));
  const transformerRoot =
    publishableByName.get('@travetto/transformer')?.sourcePath ??
    PackageUtil.resolvePackagePath('@travetto/transformer', workspaceRoot);
  const baseTsconfigPath = nodePath.resolve(transformerRoot, 'tsconfig.trv.json');

  const coreDependenciesByName = new Map<string, WorkspaceModule[]>();
  const activeReferences = new Map<string, Set<string>>();
  for (const module of publishableByName.values()) {
    const coreDependencies = collectDependencies(getCoreDependencyNames(module.packageManifest), publishableByName, module.name);
    coreDependenciesByName.set(module.name, coreDependencies);
    activeReferences.set(module.name, new Set(coreDependencies.map(dependency => dependency.name)));
  }

  const rootReferences: TsconfigReference[] = [];
  const written: string[] = [];
  let total = 0;

  const recordWrite = async (targetPath: string, payload: Record<string, unknown>): Promise<void> => {
    total += 1;
    if (await writeIfChanged(targetPath, payload)) {
      written.push(path.toPosix(nodePath.relative(workspaceRoot, targetPath)));
    }
  };

  for (const module of workspaceModules) {
    const { packageManifest } = module;
    const allDeclaredNames = [...getCoreDependencyNames(packageManifest), ...Object.keys(packageManifest.devDependencies ?? {})];
    const devTsconfigPath = nodePath.resolve(module.sourcePath, 'tsconfig.dev.json');
    let wroteDevSplit = false;

    if (!module.internal) {
      const coreDependencies = coreDependenciesByName.get(module.name)!;
      const testEntries = await collectGlob(TEST_AND_DOCUMENT_PATTERNS, module.sourcePath);
      const devDependencies =
        testEntries.length > 0
          ? await resolveDependencies(module.sourcePath, testEntries, allDeclaredNames, publishableByName, module.name)
          : coreDependencies;

      const currentReferences = activeReferences.get(module.name)!;
      const extraDevNames = devDependencies.map(dependency => dependency.name).filter(name => !currentReferences.has(name));
      wroteDevSplit = testEntries.length > 0 && wouldCreateCycle(activeReferences, module.name, extraDevNames);

      const useCombined = !wroteDevSplit && testEntries.length > 0;
      if (useCombined) {
        for (const name of extraDevNames) {
          currentReferences.add(name);
        }
      }

      await recordWrite(
        nodePath.resolve(module.sourcePath, 'tsconfig.json'),
        buildTsconfig({
          fromDirectory: module.sourcePath,
          baseTsconfigPath,
          compilerOptions: { composite: true },
          include: useCombined ? ALL_SOURCE_PATTERNS : PACKAGE_SOURCE_PATTERNS,
          references: toReferences(module.sourcePath, useCombined ? devDependencies : coreDependencies)
        })
      );

      if (wroteDevSplit) {
        await recordWrite(
          devTsconfigPath,
          buildTsconfig({
            fromDirectory: module.sourcePath,
            baseTsconfigPath,
            compilerOptions: { composite: false },
            include: TEST_AND_DOCUMENT_PATTERNS,
            references: [{ path: '.' }, ...toReferences(module.sourcePath, devDependencies)]
          })
        );
        rootReferences.push({ path: `${module.sourceFolder}/tsconfig.dev.json` });
      }
    } else {
      const leafEntries = await collectGlob(ALL_SOURCE_PATTERNS, module.sourcePath);
      const leafDependencies = await resolveDependencies(
        module.sourcePath,
        leafEntries,
        allDeclaredNames,
        publishableByName,
        module.name
      );
      await recordWrite(
        nodePath.resolve(module.sourcePath, 'tsconfig.json'),
        buildTsconfig({
          fromDirectory: module.sourcePath,
          baseTsconfigPath,
          references: toReferences(module.sourcePath, leafDependencies)
        })
      );
    }

    if (!wroteDevSplit) {
      await fs.rm(devTsconfigPath, { force: true });
    }
    rootReferences.push({ path: module.sourceFolder });
  }

  const rootProjectTsconfigPath = nodePath.resolve(workspaceRoot, 'tsconfig.root.json');
  const rootEntries = await collectGlob(PACKAGE_SOURCE_PATTERNS, workspaceRoot);
  if (rootEntries.length > 0) {
    const rootDependencies = await resolveDependencies(workspaceRoot, rootEntries, [], publishableByName, '');
    await recordWrite(
      rootProjectTsconfigPath,
      buildTsconfig({
        fromDirectory: workspaceRoot,
        baseTsconfigPath,
        compilerOptions: { composite: true },
        include: PACKAGE_SOURCE_PATTERNS,
        references: toReferences(workspaceRoot, rootDependencies)
      })
    );
    rootReferences.push({ path: 'tsconfig.root.json' });
  } else {
    await fs.rm(rootProjectTsconfigPath, { force: true });
  }

  rootReferences.sort((left, right) => left.path.localeCompare(right.path));
  const rootTsconfigPath = nodePath.resolve(workspaceRoot, 'tsconfig.json');
  let existingRoot: Record<string, unknown> | undefined;
  try {
    existingRoot = JSON.parse(await fs.readFile(rootTsconfigPath, 'utf8')) as Record<string, unknown>;
  } catch {
    // Root tsconfig does not exist or cannot be parsed cleanly yet
  }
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
    extends: toRelativePath(workspaceRoot, baseTsconfigPath, true),
    compilerOptions: { noEmit: true },
    files: [],
    references: rootReferences
  });

  return { written, total };
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const result = await syncTsconfigs();
  console.log(`Synchronized ${result.written.length} of ${result.total} tsconfig files`);
}
