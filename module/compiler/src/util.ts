import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';

import type * as tss from 'typescript/sync';

import {
  type ManifestContext,
  ManifestExtensionUtil,
  ManifestModuleUtil,
  ManifestUtil,
  PackageUtil,
  path
} from '@travetto/manifest';

import { CompilerProgram } from './program.ts';
import type { CompilerSourceEntry, StartupDeltaEvent } from './types.ts';

const getNewestTimestamp = (stat: { mtimeMs: number; ctimeMs: number }): number => Math.max(stat.mtimeMs, stat.ctimeMs);

/**
 * Standard utilities for compiler
 */
export class CompilerUtil {
  /**
   * Resolve output file path for a source file given its project rootDir and outDir
   */
  static resolveOutputFile(sourceFilePath: string, rootDir: string, outDir: string): string {
    const relative = path.relative(rootDir, sourceFilePath);
    const type = ManifestModuleUtil.getFileType(sourceFilePath);
    if (type === 'typings') {
      return path.resolve(outDir, relative);
    }
    return path.resolve(outDir, type === 'ts' ? ManifestExtensionUtil.withExtension(relative, 'output') : relative);
  }

  /**
   * Discover all workspace source entries from root tsconfig.json project references (or root tsconfig.json itself)
   */
  static discoverWorkspaceEntries(workspacePath: string): CompilerSourceEntry[] {
    const api = CompilerProgram.getApi(workspacePath);
    const seen = new Map<string, CompilerSourceEntry>();
    const rootConfig = path.resolve(workspacePath, 'tsconfig.json');
    const configFiles: string[] = [];

    if (existsSync(rootConfig)) {
      const parsedRoot = api.parseConfigFile(rootConfig);
      if (parsedRoot.projectReferences?.length) {
        for (const reference of parsedRoot.projectReferences) {
          const target = path.resolve(reference.path);
          const candidate = target.endsWith('.json') ? target : path.resolve(target, 'tsconfig.json');
          if (existsSync(candidate)) {
            configFiles.push(candidate);
          }
        }
      } else {
        configFiles.push(rootConfig);
      }
    }

    const parsedConfigs = new Map<string, ReturnType<tss.API['parseConfigFile']>>();
    const getReferences = (configFile: string): string[] => {
      const parsed = parsedConfigs.get(configFile);
      if (!parsed) {
        return [];
      }
      return (parsed.projectReferences ?? []).map(reference => {
        const target = path.resolve(reference.path);
        return path.toPosix(target.endsWith('.json') ? target : path.resolve(target, 'tsconfig.json'));
      });
    };

    for (const configFile of configFiles) {
      parsedConfigs.set(path.toPosix(configFile), api.parseConfigFile(configFile));
    }

    const depths = new Map<string, number>();
    const visiting = new Set<string>();
    const getDepth = (configFile: string): number => {
      const cached = depths.get(configFile);
      if (cached !== undefined) {
        return cached;
      }
      if (visiting.has(configFile) || !parsedConfigs.has(configFile)) {
        return 0;
      }
      visiting.add(configFile);
      let maxReferenceDepth = -1;
      for (const reference of getReferences(configFile)) {
        if (parsedConfigs.has(reference)) {
          maxReferenceDepth = Math.max(maxReferenceDepth, getDepth(reference));
        }
      }
      visiting.delete(configFile);
      const depth = maxReferenceDepth + 1;
      depths.set(configFile, depth);
      return depth;
    };

    const orderedConfigs = [...parsedConfigs.keys()].toSorted((left, right) => getDepth(left) - getDepth(right));

    for (const configFile of orderedConfigs) {
      const depth = getDepth(configFile);
      const parsed = parsedConfigs.get(configFile)!;
      const configDirectory = path.dirname(configFile);
      const rootDir = parsed.options.rootDir ? path.resolve(configDirectory, parsed.options.rootDir) : configDirectory;
      const outDir = parsed.options.outDir
        ? path.resolve(configDirectory, parsed.options.outDir)
        : path.resolve(rootDir, PackageUtil.getOutputFolderForFile(rootDir));

      for (const fileName of parsed.fileNames ?? []) {
        const sourceFilePath = path.toPosix(path.resolve(fileName));
        if (!ManifestModuleUtil.isSourceType(sourceFilePath) || seen.has(sourceFilePath)) {
          continue;
        }
        const relative = path.relative(rootDir, sourceFilePath);
        const folder = ManifestModuleUtil.getFolderKeyOptional(relative);
        const subOrder =
          folder === '$index' || folder === 'src' ? 0 : (folder === 'support' || folder === 'bin') && !relative.endsWith('.tsx') ? 1 : 2;
        seen.set(sourceFilePath, {
          sourceFilePath,
          outputFilePath: this.resolveOutputFile(sourceFilePath, rootDir, outDir),
          rootDir: path.toPosix(rootDir),
          outDir: path.toPosix(outDir),
          order: depth * 3 + subOrder
        });
      }
    }
    return [...seen.values()];
  }

  /**
   * Get all expected output files for a primary output file
   */
  static getEmittedOutputs(outputFile: string): string[] {
    return [
      outputFile,
      ManifestExtensionUtil.withExtension(outputFile, 'outputMap'),
      ManifestExtensionUtil.withExtension(outputFile, 'types'),
      ManifestExtensionUtil.withExtension(outputFile, 'typesMap')
    ];
  }

  /**
   * Clear compiler output data
   */
  static async clearCaches(context: ManifestContext, deleteOutput = false): Promise<void> {
    if (deleteOutput && process.env.TRV_ROLE !== 'test') {
      const deletingRoot = path.resolve(context.workspace.path, '.trv', 'deleting');
      await fs.mkdir(deletingRoot, { recursive: true });

      const removeTree = async (target: string, index: number): Promise<void> => {
        const staged = path.resolve(deletingRoot, `${process.pid}.${Date.now()}.${index}`);
        try {
          await fs.rename(target, staged);
        } catch {
          await fs.rm(target, { recursive: true, force: true });
        }
      };

      let foldersToRemove: Set<string>;
      try {
        foldersToRemove = new Set(this.discoverWorkspaceEntries(context.workspace.path).map(entry => entry.outDir));
      } catch {
        const workspaces = context.workspace.mono ? await PackageUtil.resolveWorkspaces(context) : [];
        const roots = [context.workspace.path, ...workspaces.map(entry => entry.path)];
        foldersToRemove = new Set(roots.map(root => path.resolve(root, PackageUtil.getOutputFolderForFile(root))));
      }

      await Promise.all([...foldersToRemove].map((folder, index) => removeTree(path.resolve(context.workspace.path, folder), index)));
      void fs.rm(deletingRoot, { recursive: true, force: true });
      await Promise.all([
        fs.rm(ManifestUtil.getManifestLocation(context), { force: true }),
        fs.rm(path.resolve(context.workspace.path, '.trv/manifests'), { recursive: true, force: true }),
        fs.rm(path.resolve(context.workspace.path, '.trv/workspaces.json'), { force: true })
      ]);
    }
  }

  /**
   * Compute startup delta by comparing tracked source entries against emitted output files on disk
   */
  static async computeStartupDelta(entries: readonly CompilerSourceEntry[]): Promise<StartupDeltaEvent[]> {
    const expectedByOutDir = new Map<string, { rootDir: string; expected: Set<string> }>();

    const deltaEntries = await Promise.all(
      entries
        .filter(entry => entry.outputFilePath !== entry.sourceFilePath)
        .map(async entry => {
          const group = expectedByOutDir.getOrInsert(entry.outDir, { rootDir: entry.rootDir, expected: new Set() });
          group.expected.add(entry.outputFilePath);
          const [sourceStat, outputStat] = await Promise.all([
            fs.stat(entry.sourceFilePath, { throwIfNoEntry: false }),
            fs.stat(entry.outputFilePath, { throwIfNoEntry: false })
          ]);
          if (!outputStat) {
            return { type: 'create' as const, sourceFilePath: entry.sourceFilePath, outputFilePath: entry.outputFilePath };
          } else if (sourceStat && getNewestTimestamp(sourceStat) > getNewestTimestamp(outputStat)) {
            return { type: 'update' as const, sourceFilePath: entry.sourceFilePath, outputFilePath: entry.outputFilePath };
          } else {
            return undefined;
          }
        })
    );
    const out: StartupDeltaEvent[] = deltaEntries.filter(event => !!event);

    const deleted = await Promise.all(
      [...expectedByOutDir].map(async ([outDir, { rootDir, expected }]) => {
        if (!existsSync(outDir)) {
          return [];
        }
        const local: StartupDeltaEvent[] = [];
        for await (const file of fs.glob(['**/*'], { cwd: outDir })) {
          const normalized = path.toPosix(file);
          if (ManifestModuleUtil.getFileType(normalized) !== 'js') {
            continue;
          }
          const outputFilePath = path.resolve(outDir, normalized);
          if (!expected.has(outputFilePath)) {
            local.push({
              type: 'delete',
              sourceFilePath: path.resolve(rootDir, normalized),
              outputFilePath
            });
          }
        }
        return local;
      })
    );
    for (const items of deleted) {
      out.push(...items);
    }

    return out;
  }
}
