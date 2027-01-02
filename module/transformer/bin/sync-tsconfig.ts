import fs from 'node:fs/promises';
import nodePath from 'node:path';

import { DEFAULT_OUTPUT_FOLDER, getManifestContext, type Package, PackageUtil, path } from '@travetto/manifest';

type TsconfigReference = { path: string };

type WorkspaceModule = {
  name: string;
  sourceFolder: string;
  sourcePath: string;
  internal: boolean;
  packageManifest: Package;
};

type TsconfigOptions = {
  fromDirectory: string;
  baseTsconfigPath: string;
  compilerOptions?: Record<string, unknown>;
  include?: readonly string[];
  references?: TsconfigReference[];
};

const WORKSPACE_IMPORT_PATTERN = /(?:from|import\s*\(|import)\s*['"]((?:@[^/'"]+\/)?[^/'"]+)(?:\/[^'"]*)?['"]/g;
const PACKAGE_SOURCE_PATTERNS = [
  'index.ts',
  'index.mts',
  'index.cts',
  'src/**/*.ts',
  'src/**/*.tsx',
  'src/**/*.mts',
  'src/**/*.cts',
  'bin/**/*.ts',
  'bin/**/*.mts',
  'bin/**/*.cts',
  'support/**/*.ts',
  'support/**/*.tsx',
  'support/**/*.mts',
  'support/**/*.cts'
];
const ROOT_SOURCE_PATTERNS = [...PACKAGE_SOURCE_PATTERNS, 'DOC.tsx'];
const TEST_AND_DOCUMENT_PATTERNS = [
  'test/**/*.ts',
  'test/**/*.tsx',
  'test/**/*.mts',
  'test/**/*.cts',
  'doc/**/*.ts',
  'doc/**/*.tsx',
  'doc/**/*.mts',
  'doc/**/*.cts',
  'DOC.tsx'
];
const ALL_SOURCE_PATTERNS = [...PACKAGE_SOURCE_PATTERNS, ...TEST_AND_DOCUMENT_PATTERNS];
const SCAN_EXCLUDE_PATTERNS = ['**/fixtures/**', '**/resources/**'];

/**
 * Compute a relative path anchored with a leading dot (for tsconfig extends and references)
 */
function toRelativePath(fromDirectory: string, targetPath: string): string {
  const relativePath = path.toPosix(nodePath.relative(fromDirectory, targetPath));
  if (!relativePath) {
    return '.';
  }
  return relativePath.startsWith('.') ? relativePath : `./${relativePath}`;
}

/**
 * Map workspace modules to relative tsconfig project references
 */
function toReferences(fromDirectory: string, modules: WorkspaceModule[]): TsconfigReference[] {
  return modules.map(dependency => ({ path: toRelativePath(fromDirectory, dependency.sourcePath) }));
}

const DEFAULT_BASE_TSCONFIG = '@travetto/transformer/tsconfig.trv.json';

function resolveExtends(fromDirectory: string, baseTsconfigPath: string): string {
  return nodePath.isAbsolute(baseTsconfigPath) ? toRelativePath(fromDirectory, baseTsconfigPath) : baseTsconfigPath;
}

/**
 * Build a tsconfig payload with optional compilerOptions, include, and references
 */
function buildTsconfig(options: TsconfigOptions & { outDir?: string }): Record<string, unknown> {
  const compilerOptions = { outDir: options.outDir ?? DEFAULT_OUTPUT_FOLDER, ...options.compilerOptions };
  return {
    extends: resolveExtends(options.fromDirectory, options.baseTsconfigPath),
    compilerOptions,
    ...(options.include ? { include: options.include } : {}),
    ...(options.references?.length ? { references: options.references } : {})
  };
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
function getCoreDependencyNames(packageManifest: Package): string[] {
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
async function writeIfChanged(filePath: string, payload: Record<string, unknown>, force = false): Promise<boolean> {
  if (!force) {
    try {
      const existingText = await fs.readFile(filePath, 'utf8');
      if (JSON.stringify(JSON.parse(existingText)) === JSON.stringify(payload)) {
        return false;
      }
    } catch {
      // Target file does not exist or cannot be parsed cleanly yet
    }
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
export async function syncTsconfigs(
  startDirectory = process.cwd(),
  options: { force?: boolean } = {}
): Promise<{ written: string[]; total: number }> {
  const force = !!options.force;
  const context = getManifestContext(startDirectory);
  const workspaceRoot = context.workspace.path;

  if (!context.workspace.mono) {
    const rootTsconfigPath = nodePath.resolve(workspaceRoot, 'tsconfig.json');
    let existingRoot: Record<string, unknown> | undefined;
    if (!force) {
      try {
        existingRoot = JSON.parse(await fs.readFile(rootTsconfigPath, 'utf8')) as Record<string, unknown>;
      } catch {
        // Root tsconfig does not exist or cannot be parsed cleanly yet
      }
    }
    const existingOptions =
      existingRoot?.compilerOptions && typeof existingRoot.compilerOptions === 'object'
        ? (existingRoot.compilerOptions as Record<string, unknown>)
        : {};
    const changed = await writeIfChanged(
      rootTsconfigPath,
      {
        ...existingRoot,
        extends: existingRoot?.extends ?? DEFAULT_BASE_TSCONFIG,
        compilerOptions: { ...existingOptions, outDir: existingOptions.outDir ?? DEFAULT_OUTPUT_FOLDER }
      },
      force
    );
    return { written: changed ? ['tsconfig.json'] : [], total: 1 };
  }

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

  const modulesByName = new Map(workspaceModules.map(module => [module.name, module]));
  const workspaceTransformer = modulesByName.get('@travetto/transformer')?.sourcePath;
  const baseTsconfigPath = workspaceTransformer ? nodePath.resolve(workspaceTransformer, 'tsconfig.trv.json') : DEFAULT_BASE_TSCONFIG;

  const coreDependenciesByName = new Map<string, WorkspaceModule[]>();
  const devDependenciesByName = new Map<string, WorkspaceModule[]>();
  const testEntriesByName = new Map<string, string[]>();
  const activeReferences = new Map<string, Set<string>>();
  const referencedNames = new Set<string>();

  for (const module of workspaceModules) {
    const coreNames = getCoreDependencyNames(module.packageManifest);
    const allDeclaredNames = [...coreNames, ...Object.keys(module.packageManifest.devDependencies ?? {})];
    const coreDependencies = collectDependencies(coreNames, modulesByName, module.name);
    coreDependenciesByName.set(module.name, coreDependencies);
    activeReferences.set(module.name, new Set(coreDependencies.map(dependency => dependency.name)));

    const scanPatterns = module.internal ? ALL_SOURCE_PATTERNS : TEST_AND_DOCUMENT_PATTERNS;
    const scannedEntries = await collectGlob(scanPatterns, module.sourcePath);
    if (!module.internal) {
      testEntriesByName.set(module.name, scannedEntries);
    }
    const resolvedDependencies =
      scannedEntries.length > 0
        ? await resolveDependencies(module.sourcePath, scannedEntries, allDeclaredNames, modulesByName, module.name)
        : collectDependencies(allDeclaredNames, modulesByName, module.name);
    devDependenciesByName.set(module.name, resolvedDependencies);

    for (const dependency of resolvedDependencies) {
      referencedNames.add(dependency.name);
    }
  }

  const rootProjectTsconfigPath = nodePath.resolve(workspaceRoot, 'tsconfig.root.json');
  const rootEntries = await collectGlob(ROOT_SOURCE_PATTERNS, workspaceRoot);
  const rootDependencies = rootEntries.length > 0 ? await resolveDependencies(workspaceRoot, rootEntries, [], modulesByName, '') : [];
  for (const dependency of rootDependencies) {
    referencedNames.add(dependency.name);
  }

  const rootReferences: TsconfigReference[] = [];
  const written: string[] = [];
  let total = 0;

  const readExistingOutDir = async (targetPath: string): Promise<string | undefined> => {
    if (force) {
      return undefined;
    }
    try {
      const parsed = JSON.parse(await fs.readFile(targetPath, 'utf8')) as { compilerOptions?: { outDir?: string } };
      return parsed.compilerOptions?.outDir;
    } catch {
      return undefined;
    }
  };

  const recordWrite = async (targetPath: string, payload: Record<string, unknown>): Promise<void> => {
    total += 1;
    const existingOutDir = await readExistingOutDir(targetPath);
    if (existingOutDir && payload.compilerOptions && typeof payload.compilerOptions === 'object') {
      payload = { ...payload, compilerOptions: { ...(payload.compilerOptions as Record<string, unknown>), outDir: existingOutDir } };
    }
    if (await writeIfChanged(targetPath, payload, force)) {
      written.push(path.toPosix(nodePath.relative(workspaceRoot, targetPath)));
    }
  };

  for (const module of workspaceModules) {
    const devTsconfigPath = nodePath.resolve(module.sourcePath, 'tsconfig.dev.json');
    const isComposite = !module.internal || referencedNames.has(module.name);
    const coreDependencies = coreDependenciesByName.get(module.name)!;
    const devDependencies = devDependenciesByName.get(module.name)!;
    let wroteDevSplit = false;

    if (isComposite) {
      const testEntries = testEntriesByName.get(module.name) ?? (await collectGlob(TEST_AND_DOCUMENT_PATTERNS, module.sourcePath));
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
        rootReferences.push({ path: `./${module.sourceFolder}/tsconfig.dev.json` });
      }
    } else {
      await recordWrite(
        nodePath.resolve(module.sourcePath, 'tsconfig.json'),
        buildTsconfig({
          fromDirectory: module.sourcePath,
          baseTsconfigPath,
          references: toReferences(module.sourcePath, devDependencies)
        })
      );
    }

    if (!wroteDevSplit) {
      await fs.rm(devTsconfigPath, { force: true });
    }
    rootReferences.push({ path: `./${module.sourceFolder}` });
  }

  if (rootEntries.length > 0) {
    await recordWrite(
      rootProjectTsconfigPath,
      buildTsconfig({
        fromDirectory: workspaceRoot,
        baseTsconfigPath,
        compilerOptions: { composite: true },
        include: ROOT_SOURCE_PATTERNS,
        references: toReferences(workspaceRoot, rootDependencies)
      })
    );
    rootReferences.push({ path: './tsconfig.root.json' });
  } else {
    await fs.rm(rootProjectTsconfigPath, { force: true });
  }

  rootReferences.sort((left, right) => left.path.localeCompare(right.path));
  const rootTsconfigPath = nodePath.resolve(workspaceRoot, 'tsconfig.json');
  let existingRoot: Record<string, unknown> | undefined;
  if (!force) {
    try {
      existingRoot = JSON.parse(await fs.readFile(rootTsconfigPath, 'utf8')) as Record<string, unknown>;
    } catch {
      // Root tsconfig does not exist or cannot be parsed cleanly yet
    }
  }
  const {
    include: _include,
    extends: _extends,
    compilerOptions: existingCompilerOptions,
    files: _files,
    references: _references,
    ...rootRest
  } = existingRoot ?? {};
  const mergedRootOptions =
    existingCompilerOptions && typeof existingCompilerOptions === 'object' ? (existingCompilerOptions as Record<string, unknown>) : {};
  await recordWrite(rootTsconfigPath, {
    ...rootRest,
    extends: resolveExtends(workspaceRoot, baseTsconfigPath),
    compilerOptions: { ...mergedRootOptions, noEmit: true, outDir: mergedRootOptions.outDir ?? DEFAULT_OUTPUT_FOLDER },
    files: [],
    references: rootReferences
  });

  return { written, total };
}
