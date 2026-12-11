import fs from 'node:fs/promises';

import { type ManifestRoot, path } from '@travetto/manifest';

/**
 * Synchronizes the mirrored .trv/tsc-workspace/{js,types} symlink trees pointing into .trv/output/node_modules and .trv/types/node_modules
 */
export class WorkspaceLinkUtil {
  static async #pruneDirectory(currentDirectory: string, rootDirectory: string, expectedLinks: Set<string>): Promise<boolean> {
    let entries: string[];
    try {
      entries = await fs.readdir(currentDirectory);
    } catch {
      return false;
    }

    let pruned = false;
    for (const entryName of entries) {
      const entryPath = path.resolve(currentDirectory, entryName);
      let stat: Awaited<ReturnType<typeof fs.lstat>> | undefined;
      try {
        stat = await fs.lstat(entryPath);
      } catch {
        continue;
      }

      if (stat.isSymbolicLink()) {
        if (!expectedLinks.has(entryPath)) {
          await fs.unlink(entryPath);
          pruned = true;
        }
      } else if (stat.isDirectory()) {
        const childPruned = await this.#pruneDirectory(entryPath, rootDirectory, expectedLinks);
        if (childPruned) {
          pruned = true;
          try {
            if (entryPath !== rootDirectory && (await fs.readdir(entryPath)).length === 0) {
              await fs.rmdir(entryPath);
            }
          } catch {}
        }
      }
    }
    return pruned;
  }

  /**
   * Ensure a directory symlink exists and points to the expected target
   */
  static async ensureDirectorySymlink(linkPath: string, targetDirectory: string): Promise<void> {
    const resolvedTarget = path.resolve(targetDirectory);
    await fs.mkdir(path.dirname(linkPath), { recursive: true });
    await fs.mkdir(resolvedTarget, { recursive: true });

    const isWindows = process.platform === 'win32';
    const expectedTarget = isWindows ? path.toNative(resolvedTarget) : path.relative(path.dirname(linkPath), resolvedTarget);

    let existing: Awaited<ReturnType<typeof fs.lstat>> | undefined;
    try {
      existing = await fs.lstat(linkPath);
    } catch {}

    if (existing?.isSymbolicLink()) {
      const currentTarget = await fs.readlink(linkPath);
      const matches = isWindows
        ? path.resolve(path.dirname(linkPath), currentTarget) === resolvedTarget
        : path.toPosix(currentTarget) === expectedTarget;
      if (matches) {
        return;
      }
      await fs.rm(linkPath, { recursive: true, force: true });
    } else if (existing) {
      await fs.rm(linkPath, { recursive: true, force: true });
    }

    await fs.symlink(expectedTarget, linkPath, isWindows ? 'junction' : 'dir');
  }

  /**
   * Prune stale symlinks and empty directories under rootDirectory without deleting real files or non-empty directories
   */
  static async pruneStaleSymlinks(rootDirectory: string, expectedLinks: Set<string>): Promise<void> {
    const resolvedRoot = path.resolve(rootDirectory);
    await this.#pruneDirectory(resolvedRoot, resolvedRoot, expectedLinks);
  }

  static async #syncDirectoryTree(manifest: ManifestRoot, targetRootDirectory: string, tscDirectory: string): Promise<void> {
    const rootModule =
      manifest.modules[manifest.workspace.name] ?? Object.values(manifest.modules).find(module => module.workspace && !module.sourceFolder);

    let linkBaseDirectory: string;
    if (rootModule) {
      const rootTargetDirectory = path.resolve(targetRootDirectory, rootModule.outputFolder);
      await this.ensureDirectorySymlink(tscDirectory, rootTargetDirectory);
      linkBaseDirectory = rootTargetDirectory;
    } else {
      await fs.mkdir(tscDirectory, { recursive: true });
      linkBaseDirectory = path.resolve(tscDirectory);
    }

    const resolvedBase = path.resolve(linkBaseDirectory);
    const basePrefix = `${resolvedBase}/`;
    const expectedLinks = new Set<string>();
    for (const module of Object.values(manifest.modules)) {
      if (module === rootModule || !module.sourceFolder || path.isAbsolute(module.sourceFolder)) {
        continue;
      }
      const linkPath = path.resolve(resolvedBase, module.sourceFolder);
      const targetDirectory = path.resolve(targetRootDirectory, module.outputFolder);
      if (!linkPath.startsWith(basePrefix) || linkPath === targetDirectory) {
        continue;
      }
      expectedLinks.add(linkPath);
      await this.ensureDirectorySymlink(linkPath, targetDirectory);
    }

    await this.pruneStaleSymlinks(resolvedBase, expectedLinks);
  }

  /**
   * Resolve the JavaScript outDir symlink root under tscWorkspaceDirectory
   */
  static getOutputDirectory(tscWorkspaceDirectory: string): string {
    return `${tscWorkspaceDirectory}/js`;
  }

  /**
   * Resolve the declarationDir symlink root under tscWorkspaceDirectory
   */
  static getTypesDirectory(tscWorkspaceDirectory: string): string {
    return `${tscWorkspaceDirectory}/types`;
  }

  /**
   * Synchronize .trv/tsc-workspace/{js,types} mirrored workspace symlinks into output and typings trees
   */
  static async syncWorkspaceOutputs(
    manifest: ManifestRoot,
    outputDirectory: string,
    tscWorkspaceDirectory: string,
    typingsDirectory: string
  ): Promise<void> {
    let existingRoot: Awaited<ReturnType<typeof fs.lstat>> | undefined;
    try {
      existingRoot = await fs.lstat(tscWorkspaceDirectory);
    } catch {}
    if (existingRoot && !existingRoot.isDirectory()) {
      await fs.rm(tscWorkspaceDirectory, { recursive: true, force: true });
    }

    await fs.mkdir(tscWorkspaceDirectory, { recursive: true });
    await Promise.all([
      this.#syncDirectoryTree(manifest, outputDirectory, this.getOutputDirectory(tscWorkspaceDirectory)),
      this.#syncDirectoryTree(manifest, typingsDirectory, this.getTypesDirectory(tscWorkspaceDirectory))
    ]);
  }
}
