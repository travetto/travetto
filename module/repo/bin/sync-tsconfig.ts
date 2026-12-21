#!/usr/bin/env node
// @trv-no-transform
import { realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

type TsconfigReference = { path: string };

type PackageManifest = {
  name?: string;
  private?: boolean;
  workspaces?: string[] | { packages?: string[] };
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
const TEST_AND_DOCUMENT_PATTERNS = ['test/**/*.ts', 'test/**/*.tsx', 'doc/**/*.ts', 'doc/**/*.tsx', 'DOC.tsx'];
const TEST_EXCLUDE_PATTERNS = ['test/fixtures/**'];
const LEAF_SOURCE_PATTERNS = [
  'index.ts',
  'src/**/*.ts',
  'src/**/*.tsx',
  'bin/**/*.ts',
  'support/**/*.ts',
  'support/**/*.tsx',
  ...TEST_AND_DOCUMENT_PATTERNS
];
const LEAF_EXCLUDE_PATTERNS = ['support/fixtures/**', 'support/resources/**', ...TEST_EXCLUDE_PATTERNS];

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
 * Parse a YAML scalar value, stripping quotes, escapes, and inline comments
 */
function parseYamlScalar(rawValue: string): string {
  const trimmed = rawValue.trim();
  if (!trimmed || trimmed.startsWith('#')) {
    return '';
  }

  if (trimmed.startsWith("'")) {
    let result = '';
    for (let index = 1; index < trimmed.length; index += 1) {
      const character = trimmed[index];
      if (character === "'") {
        if (trimmed[index + 1] === "'") {
          result += "'";
          index += 1;
        } else {
          break;
        }
      } else {
        result += character;
      }
    }
    return result.trim();
  }

  if (trimmed.startsWith('"')) {
    let result = '';
    for (let index = 1; index < trimmed.length; index += 1) {
      const character = trimmed[index];
      if (character === '\\' && index + 1 < trimmed.length) {
        const nextCharacter = trimmed[index + 1];
        if (nextCharacter === '"' || nextCharacter === '\\') {
          result += nextCharacter;
        } else {
          result += character + nextCharacter;
        }
        index += 1;
      } else if (character === '"') {
        break;
      } else {
        result += character;
      }
    }
    return result.trim();
  }

  let commentIndex = -1;
  for (let index = 0; index < trimmed.length; index += 1) {
    if (trimmed[index] === '#' && (index === 0 || trimmed[index - 1] === ' ' || trimmed[index - 1] === '\t')) {
      commentIndex = index;
      break;
    }
  }
  const withoutComment = commentIndex >= 0 ? trimmed.slice(0, commentIndex) : trimmed;
  return withoutComment.trim();
}

/**
 * Parse an inline YAML flow sequence such as ['packages/*', "apps/*"]
 */
function parseFlowSequence(rawValue: string): string[] {
  const values: string[] = [];
  let token = '';
  let quote: string | undefined;

  for (let index = 1; index < rawValue.length; index += 1) {
    const character = rawValue[index];
    if (quote) {
      token += character;
      if (quote === "'" && character === "'") {
        if (rawValue[index + 1] === "'") {
          token += "'";
          index += 1;
        } else {
          quote = undefined;
        }
      } else if (quote === '"' && character === '\\' && index + 1 < rawValue.length) {
        token += rawValue[index + 1];
        index += 1;
      } else if (quote === '"' && character === '"') {
        quote = undefined;
      }
    } else if (character === "'" || character === '"') {
      quote = character;
      token += character;
    } else if (character === ',' || character === ']') {
      const parsed = parseYamlScalar(token);
      if (parsed) {
        values.push(parsed);
      }
      token = '';
      if (character === ']') {
        return values;
      }
    } else if (character === '#' && (token.length === 0 || token.endsWith(' ') || token.endsWith('\t'))) {
      break;
    } else {
      token += character;
    }
  }

  return values;
}

/**
 * Parse workspace package patterns from pnpm-workspace.yaml content
 */
export function parsePnpmWorkspacePackages(content: string): string[] {
  const lines = content.split(/\r?\n/);
  const packages: string[] = [];
  let inPackagesSection = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }

    if (!inPackagesSection) {
      if (!line.startsWith('packages:')) {
        continue;
      }
      const afterKey = line.slice('packages:'.length).trim();
      if (afterKey.startsWith('[')) {
        return parseFlowSequence(afterKey);
      }
      if (afterKey && !afterKey.startsWith('#')) {
        return [];
      }
      inPackagesSection = true;
      continue;
    }

    const startsAtColumnZero = line[0] !== ' ' && line[0] !== '\t';
    if (trimmed.startsWith('-')) {
      const hasItemSeparator = trimmed.length === 1 || trimmed[1] === ' ' || trimmed[1] === '\t';
      if (hasItemSeparator) {
        const value = parseYamlScalar(trimmed.slice(1));
        if (value) {
          packages.push(value);
        }
        continue;
      }
    }

    if (startsAtColumnZero) {
      break;
    }
  }

  return packages;
}

/**
 * Read workspace package patterns from pnpm-workspace.yaml if present
 */
async function readPnpmWorkspacePatterns(directory: string): Promise<string[]> {
  try {
    const content = await fs.readFile(path.join(directory, 'pnpm-workspace.yaml'), 'utf8');
    return parsePnpmWorkspacePackages(content);
  } catch {
    return [];
  }
}

/**
 * Walk upward from the start directory to find the monorepo workspace root and patterns
 */
async function findWorkspaceRoot(startDirectory: string): Promise<{ workspaceRoot: string; patterns: string[] }> {
  let current = path.resolve(startDirectory);
  while (true) {
    const pnpmPatterns = await readPnpmWorkspacePatterns(current);
    if (pnpmPatterns.length > 0) {
      return { workspaceRoot: current, patterns: pnpmPatterns };
    }
    try {
      const packageManifest = await readJson<PackageManifest>(path.join(current, 'package.json'));
      const rawWorkspaces = packageManifest.workspaces;
      const patterns = Array.isArray(rawWorkspaces) ? rawWorkspaces : (rawWorkspaces?.packages ?? []);
      if (patterns.length > 0) {
        return { workspaceRoot: current, patterns };
      }
    } catch {
      // Directory does not have a readable workspace package.json
    }
    const parent = path.dirname(current);
    if (parent === current) {
      throw new Error(`Unable to locate workspace root with "workspaces" or "pnpm-workspace.yaml" from ${startDirectory}`);
    }
    current = parent;
  }
}

/**
 * Discover all workspace modules under the configured workspace glob patterns
 */
async function discoverWorkspaceModules(workspaceRoot: string, patterns: string[]): Promise<WorkspaceModule[]> {
  const includePatterns: string[] = [];
  const excludePatterns: string[] = [];

  for (const pattern of patterns) {
    if (pattern.startsWith('!')) {
      const normalized = pattern.slice(1).replace(/\/+$/, '');
      if (normalized) {
        excludePatterns.push(normalized, `${normalized}/**`);
      }
    } else {
      const normalized = pattern.replace(/\/+$/, '');
      if (normalized) {
        includePatterns.push(`${normalized}/package.json`);
      }
    }
  }

  const relativeManifests = await collectGlob(includePatterns, workspaceRoot, excludePatterns.length ? excludePatterns : undefined);
  const discovered: WorkspaceModule[] = [];

  for (const relativeManifest of relativeManifests) {
    const sourceFolder = toPosix(path.dirname(relativeManifest));
    if (!sourceFolder || sourceFolder === '.') {
      continue;
    }
    const sourcePath = path.resolve(workspaceRoot, sourceFolder);
    const packageManifest = await readJson<PackageManifest>(path.join(workspaceRoot, relativeManifest));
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

  return discovered.toSorted((left, right) => left.sourceFolder.localeCompare(right.sourceFolder));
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
 * Synchronize per-module tsconfig.json, tsconfig.test.json, leaf tsconfigs, and root tsconfig.solution.json
 */
export async function syncTsconfigs(startDirectory = process.cwd()): Promise<{ written: string[]; total: number }> {
  const { workspaceRoot, patterns } = await findWorkspaceRoot(startDirectory);
  const workspaceModules = await discoverWorkspaceModules(workspaceRoot, patterns);

  const publishableByName = new Map(workspaceModules.filter(module => !module.internal).map(module => [module.name, module]));
  const publishableNames = new Set(publishableByName.keys());
  const transformerRoot = resolveTransformerRoot(workspaceRoot, publishableByName);
  const packageBaseTsconfigPath = path.resolve(transformerRoot, 'tsconfig.trv-package.json');
  const testBaseTsconfigPath = path.resolve(transformerRoot, 'tsconfig.trv-test.json');
  const leafBaseTsconfigPath = path.resolve(transformerRoot, 'tsconfig.trv-leaf.json');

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

    if (!module.internal) {
      const coreReferences = collectDependencies(coreDependencyNames, publishableByName, module.name).map(dependency => ({
        path: toRelativeReference(module.sourcePath, dependency.sourcePath)
      }));

      const moduleTsconfig: Record<string, unknown> = {
        extends: toRelativeExtend(module.sourcePath, packageBaseTsconfigPath),
        ...(coreReferences.length ? { references: coreReferences } : {})
      };
      await recordWrite(path.resolve(module.sourcePath, 'tsconfig.json'), moduleTsconfig);
      rootReferences.push({ path: module.sourceFolder });

      const testAndDocumentEntries = await collectGlob(TEST_AND_DOCUMENT_PATTERNS, module.sourcePath, TEST_EXCLUDE_PATTERNS);
      if (testAndDocumentEntries.length > 0) {
        const importedNames = await scanWorkspaceImports(
          testAndDocumentEntries.map(file => path.resolve(module.sourcePath, file)),
          publishableNames,
          module.name
        );
        const testDependencyReferences = collectDependencies([...allDeclaredNames, ...importedNames], publishableByName, module.name).map(
          dependency => ({
            path: toRelativeReference(module.sourcePath, dependency.sourcePath)
          })
        );

        const testTsconfig: Record<string, unknown> = {
          extends: toRelativeExtend(module.sourcePath, testBaseTsconfigPath),
          references: [{ path: '.' }, ...testDependencyReferences]
        };
        await recordWrite(path.resolve(module.sourcePath, 'tsconfig.test.json'), testTsconfig);
        rootReferences.push({ path: `${module.sourceFolder}/tsconfig.test.json` });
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

      const leafTsconfig: Record<string, unknown> = {
        extends: toRelativeExtend(module.sourcePath, leafBaseTsconfigPath),
        ...(leafReferences.length ? { references: leafReferences } : {})
      };
      await recordWrite(path.resolve(module.sourcePath, 'tsconfig.json'), leafTsconfig);
      rootReferences.push({ path: module.sourceFolder });
    }
  }

  rootReferences.sort((left, right) => left.path.localeCompare(right.path));
  await recordWrite(path.resolve(workspaceRoot, 'tsconfig.solution.json'), {
    files: [],
    references: rootReferences
  });

  return { written, total };
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const result = await syncTsconfigs();
  console.log(`Synchronized ${result.written.length} of ${result.total} tsconfig files`);
}
