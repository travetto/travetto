import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { PackageUtil } from './package.ts';
import type { ManifestContext } from './types/context.ts';
import { type NodePackageManager, PACKAGE_MANAGERS, type Package } from './types/package.ts';

type Pkg = Package & { path: string };

const toPort = (location: string): number => (Math.abs([...location].reduce((a, b) => (a * 33) ^ b.charCodeAt(0), 5381)) % 29000) + 20000;
const toPosix = (location: string): string => location.replaceAll('\\', '/');
const readPackage = (file: string): Pkg => ({ ...JSON.parse(readFileSync(file, 'utf8')), path: toPosix(path.dirname(file)) });

/** Find package */
function findPackage(base: string, pred: (_p?: Pkg) => boolean): Pkg {
  let folder = `${base}/.`;
  let previous: string;
  let pkg: Pkg | undefined;
  const packages: Pkg[] = [];

  do {
    pkg && packages.push(pkg);
    previous = folder;
    folder = path.dirname(folder);
    const folderPkg = path.resolve(folder, 'package.json');
    pkg = existsSync(folderPkg) ? readPackage(folderPkg) : pkg;
  } while (
    previous !== folder && // Not at root
    !pred(pkg) && // Matches criteria
    !existsSync(path.resolve(folder, '.git')) // Not at source root
  );

  if (!pkg) {
    throw new Error('Could not find a package.json');
  } else if (!pred(pkg) && packages.length) {
    // We never matched, lets fallback to the first package.json found
    pkg = packages[0];
  }

  return pkg;
}

const WORKSPACE_FILES = PACKAGE_MANAGERS.map(x => x.workspaceFile!).filter(Boolean);
const LOCK_FILES = PACKAGE_MANAGERS.map(item => item.lock);

/** Check if a package root represents a monorepo workspace */
function isWorkspaceRoot(pkg?: Pkg): boolean {
  return !!pkg?.workspaces || (!!pkg && WORKSPACE_FILES.some(file => existsSync(path.resolve(pkg.path, file))));
}

/** Resolve package manager for a workspace root */
function resolvePackageManager(workspacePath: string): NodePackageManager {
  return (
    PACKAGE_MANAGERS.find(
      item =>
        existsSync(path.resolve(workspacePath, item.lock)) ||
        (!!item.workspaceFile && existsSync(path.resolve(workspacePath, item.workspaceFile)))
    )?.type ?? 'npm'
  );
}

/** Determine if build outputs are emitted in-place per package (dist/ and .trv/test/) */
export function isInPlaceBuild(context: Pick<ManifestContext, 'build'>): boolean {
  return !context.build.outputFolder || context.build.outputFolder === '.';
}

/** Resolve the main package for a manifest context */
function resolveMainPackage(root: string, workspace: Pkg, context: Pick<ManifestContext, 'workspace' | 'build'>): Pkg {
  const moduleName = process.env.TRV_MODULE;
  if (moduleName === workspace.name) {
    return workspace;
  }
  if (context.workspace.mono && moduleName) {
    const matched = PackageUtil.resolveWorkspacesSync(context).find(entry => entry.name === moduleName);
    return readPackage(
      matched ? path.resolve(matched.path, 'package.json') : PackageUtil.resolveImport(`${moduleName}/package.json`, workspace.path)
    );
  }
  return findPackage(root, pkg => !!pkg) ?? workspace;
}

/**
 * Gets build context
 */
export function getManifestContext(root: string = process.cwd()): ManifestContext {
  const workspace = findPackage(
    root,
    pkg => isWorkspaceRoot(pkg) || (!!pkg && LOCK_FILES.some(file => existsSync(path.resolve(pkg.path, file))))
  );
  if (workspace.type !== 'module') {
    throw new Error('Only ESM modules are supported, package.json must be of type module');
  }

  const build = workspace.travetto?.build ?? {};
  const wsPrefix = `${workspace.path}/`;
  const workspaceContext: ManifestContext['workspace'] = {
    name: workspace.name ?? 'untitled',
    path: workspace.path,
    mono: isWorkspaceRoot(workspace),
    manager: resolvePackageManager(workspace.path)
  };
  const buildContext: ManifestContext['build'] = {
    compilerUrl: build.compilerUrl ?? `http://localhost:${toPort(wsPrefix)}`,
    outputFolder: toPosix(build.outputFolder ?? '.trv/output'),
    toolFolder: toPosix(build.toolFolder ?? '.trv/tool'),
    typesFolder: toPosix(build.typesFolder ?? '.trv/types')
  };
  const modulePkg = resolveMainPackage(root, workspace, { workspace: workspaceContext, build: buildContext });

  return {
    workspace: workspaceContext,
    build: buildContext,
    main: {
      name: modulePkg.name ?? 'untitled',
      folder: modulePkg.path === workspace.path ? '' : modulePkg.path.replace(wsPrefix, ''),
      version: modulePkg.version,
      description: modulePkg.description
    }
  };
}
