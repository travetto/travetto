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

type TsconfigOptions = {
  fromDirectory: string;
  baseTsconfigPath: string;
  compilerOptions?: Record<string, unknown>;
  include?: readonly string[];
  exclude?: readonly string[];
  references?: TsconfigReference[];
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
 * Compute a relative path with an optional leading-dot anchor (required for tsconfig extends)
 */
function toRelativePath(fromDirectory: string, targetPath: string, anchorDot = false): string {
  const relativePath = toPosix(path.relative(fromDirectory, targetPath));
  if (!anchorDot) {
    return relativePath || '.';
  }
  return relativePath.startsWith('.') ? relativePath : `./${relativePath}`;
}

/**
 * Build a tsconfig payload with optional compilerOptions, include, exclude, and references
 */
function buildTsconfig(options: TsconfigOptions): Record<string, unknown> {
  return {
    extends: toRelativePath(options.fromDirectory, options.baseTsconfigPath, true),
    ...(options.compilerOptions ? { compilerOptions: options.compilerOptions } : {}),
    ...(options.include ? { include: options.include } : {}),
    ...(options.exclude ? { exclude: options.exclude } : {}),
    ...(options.references?.length ? { references: options.references } : {})
  };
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
  const discovered: WorkspaceModule[] = [];

  for (const entry of PackageUtil.queryWorkspaces(context)) {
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
 * Extract declared runtime and peer dependency names from a package manifest
 */
function getCoreDependencyNames(packageManifest: PackageManifest): string[] {
  return [...Object.keys(packageManifest.dependencies ?? {}), ...Object.keys(packageManifest.peerDependencies ?? {})];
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
 * Map workspace modules to relative tsconfig project references
 */
function toReferences(fromDirectory: string, modules: WorkspaceModule[]): TsconfigReference[] {
  return modules.map(dependency => ({ path: toRelativePath(fromDirectory, dependency.sourcePath) }));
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
  const baseTsconfigPath = path.resolve(resolveTransformerRoot(workspaceRoot, publishableByName), 'tsconfig.trv.json');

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
      written.push(toPosix(path.relative(workspaceRoot, targetPath)));
    }
  };

  for (const module of workspaceModules) {
    const { packageManifest } = module;
    const allDeclaredNames = [...getCoreDependencyNames(packageManifest), ...Object.keys(packageManifest.devDependencies ?? {})];
    const devTsconfigPath = path.resolve(module.sourcePath, 'tsconfig.dev.json');
    let wroteDevSplit = false;

    if (!module.internal) {
      const coreDependencies = coreDependenciesByName.get(module.name)!;
      const testAndDocumentEntries = await collectGlob(TEST_AND_DOCUMENT_PATTERNS, module.sourcePath, TEST_EXCLUDE_PATTERNS);
      const importedNames =
        testAndDocumentEntries.length > 0
          ? await scanWorkspaceImports(
              testAndDocumentEntries.map(file => path.resolve(module.sourcePath, file)),
              publishableNames,
              module.name
            )
          : new Set<string>();
      const devDependencies =
        testAndDocumentEntries.length > 0
          ? collectDependencies([...allDeclaredNames, ...importedNames], publishableByName, module.name)
          : coreDependencies;

      const currentReferences = activeReferences.get(module.name)!;
      const extraDevNames = devDependencies.map(dependency => dependency.name).filter(name => !currentReferences.has(name));
      wroteDevSplit = testAndDocumentEntries.length > 0 && wouldCreateCycle(activeReferences, module.name, extraDevNames);

      if (!wroteDevSplit && testAndDocumentEntries.length > 0) {
        for (const name of extraDevNames) {
          currentReferences.add(name);
        }
      }

      const useCombined = !wroteDevSplit && testAndDocumentEntries.length > 0;
      await recordWrite(
        path.resolve(module.sourcePath, 'tsconfig.json'),
        buildTsconfig({
          fromDirectory: module.sourcePath,
          baseTsconfigPath,
          compilerOptions: { composite: true },
          include: useCombined ? LEAF_SOURCE_PATTERNS : PACKAGE_SOURCE_PATTERNS,
          exclude: useCombined ? LEAF_EXCLUDE_PATTERNS : PACKAGE_EXCLUDE_PATTERNS,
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
            exclude: TEST_EXCLUDE_PATTERNS,
            references: [{ path: '.' }, ...toReferences(module.sourcePath, devDependencies)]
          })
        );
        rootReferences.push({ path: `${module.sourceFolder}/tsconfig.dev.json` });
      }
    } else {
      const leafEntries = await collectGlob(LEAF_SOURCE_PATTERNS, module.sourcePath, LEAF_EXCLUDE_PATTERNS);
      const importedNames = await scanWorkspaceImports(
        leafEntries.map(file => path.resolve(module.sourcePath, file)),
        publishableNames,
        module.name
      );
      const hasResources = await fs
        .stat(path.resolve(module.sourcePath, 'resources'))
        .then(stats => stats.isDirectory())
        .catch(() => false);

      await recordWrite(
        path.resolve(module.sourcePath, 'tsconfig.json'),
        buildTsconfig({
          fromDirectory: module.sourcePath,
          baseTsconfigPath,
          ...(hasResources ? { exclude: ['resources/**'] } : {}),
          references: toReferences(module.sourcePath, collectDependencies([...allDeclaredNames, ...importedNames], publishableByName, module.name))
        })
      );
    }

    if (!wroteDevSplit) {
      await fs.rm(devTsconfigPath, { force: true });
    }
    rootReferences.push({ path: module.sourceFolder });
  }

  const rootEntries = await collectGlob(PACKAGE_SOURCE_PATTERNS, workspaceRoot, PACKAGE_EXCLUDE_PATTERNS);
  const rootImportedNames =
    rootEntries.length > 0
      ? await scanWorkspaceImports(
          rootEntries.map(file => path.resolve(workspaceRoot, file)),
          publishableNames,
          ''
        )
      : [];
  await recordWrite(
    path.resolve(workspaceRoot, 'tsconfig.root.json'),
    buildTsconfig({
      fromDirectory: workspaceRoot,
      baseTsconfigPath,
      compilerOptions: { composite: true },
      include: PACKAGE_SOURCE_PATTERNS,
      exclude: PACKAGE_EXCLUDE_PATTERNS,
      references: toReferences(workspaceRoot, collectDependencies(rootImportedNames, publishableByName, ''))
    })
  );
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
