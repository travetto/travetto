import fs from 'node:fs/promises';
import { setTimeout } from 'node:timers/promises';

import {
  type ManifestContext,
  type ManifestIndex,
  type ManifestModuleFileType,
  type ManifestModuleFolderType,
  ManifestModuleUtil,
  ManifestUtil,
  PackageUtil,
  path
} from '@travetto/manifest';

import type { CompilerServerInfo, StartupDeltaEvent } from './types.ts';

const VALID_STARTUP_FOLDERS = new Set<ManifestModuleFolderType>(['bin', 'src', 'support', 'doc', 'test', '$transformer', '$index']);
const VALID_STARTUP_OUTPUT_TYPES = new Set<ManifestModuleFileType>(['js', 'ts']);
const getNewestTimestamp = (stat: { mtimeMs: number; ctimeMs: number }): number => Math.max(stat.mtimeMs, stat.ctimeMs);

const sendSignal = (processId: number, signal?: NodeJS.Signals) => {
  try {
    return process.kill(processId, signal ?? 0);
  } catch {
    return false;
  }
};

/**
 * Standard utilities for compiler
 */
export class CompilerUtil {
  /**
   * Get all expected output files for a primary output file
   */
  static getEmittedOutputs(outputFile: string): string[] {
    const baseOutput = ManifestModuleUtil.withoutOutputExtension(outputFile);
    return [
      outputFile,
      `${outputFile}${ManifestModuleUtil.MAP_EXT}`,
      `${baseOutput}${ManifestModuleUtil.TYPINGS_EXT}`,
      `${baseOutput}${ManifestModuleUtil.TYPINGS_EXT}${ManifestModuleUtil.MAP_EXT}`
    ];
  }

  /**
   * Resolve an emitted path to its final output location
   */
  static resolveEmittedFilePath(outputFile: string, emittedPath: string): { outputLocation: string } {
    const isMap = emittedPath.endsWith(ManifestModuleUtil.MAP_EXT);
    const isTypings = ManifestModuleUtil.isTypingsWithMapFile(emittedPath);

    const outputLocation = isTypings
      ? `${ManifestModuleUtil.withoutOutputExtension(outputFile)}${ManifestModuleUtil.TYPINGS_EXT}${isMap ? ManifestModuleUtil.MAP_EXT : ''}`
      : isMap
        ? `${outputFile}${ManifestModuleUtil.MAP_EXT}`
        : outputFile;

    return { outputLocation };
  }

  /**
   * Clear compiler output data
   */
  static async clearCaches(context: ManifestContext, deleteOutput = false): Promise<void> {
    if (deleteOutput && process.env.TRV_ROLE !== 'test') {
      const removeTree = async (target: string): Promise<void> => {
        const staged = `${target}.deleting.${process.pid}.${Date.now()}`;
        try {
          await fs.rename(target, staged);
          void fs.rm(staged, { recursive: true, force: true });
        } catch {
          await fs.rm(target, { recursive: true, force: true });
        }
      };

      const workspaces = context.workspace.mono ? await PackageUtil.resolveWorkspaces(context) : [];
      const roots = [context.workspace.path, ...workspaces.map(entry => entry.path)];
      const foldersToRemove: string[] = [];
      for (const root of roots) {
        foldersToRemove.push(path.resolve(root, 'dist'), path.resolve(root, '.trv/test'));
      }

      await Promise.all([
        ...foldersToRemove.map(folder => removeTree(path.resolve(context.workspace.path, folder))),
        fs.rm(ManifestUtil.getManifestLocation(context), { force: true }),
        fs.rm(path.resolve(context.workspace.path, '.trv/manifests'), { recursive: true, force: true }),
        fs.rm(path.resolve(context.workspace.path, '.trv/workspaces.json'), { force: true })
      ]);
    }
  }

  /**
   * Terminate processes by PID and wait for it to exit
   */
  static async killProcesses(processIds: (number | undefined)[], timeoutMilliseconds = 3000): Promise<void> {
    const start = Date.now();
    await Promise.all(
      processIds.map(async processId => {
        if (processId && processId > 0 && sendSignal(processId, 'SIGINT')) {
          while (sendSignal(processId) && Date.now() - start < timeoutMilliseconds) {
            await setTimeout(50);
          }
          sendSignal(processId, 'SIGKILL');
        }
      })
    );
  }

  /**
   * Consume all items of an async iterable. The caller is responsible for handling cancellation.
   */
  static async consumeAsyncIterable<T>(input: AsyncIterable<T>, handler: (item: T) => unknown): Promise<void> {
    for await (const event of input) {
      handler(event);
    }
  }

  /**
   * Compute startup delta by comparing tracked source files against emitted output files on disk
   */
  static async computeStartupDelta(index: ManifestIndex): Promise<StartupDeltaEvent[]> {
    const out: StartupDeltaEvent[] = [];
    const expectedByModule = new Map<string, Set<string>>();

    for (const entry of index.find({
      folder: folder => VALID_STARTUP_FOLDERS.has(folder),
      file: file => ManifestModuleUtil.isSourceType(file.type),
      sourceOnly: false
    })) {
      if (!index.getModule(entry.module)?.workspace || entry.outputFile === entry.sourceFile) {
        continue;
      }
      expectedByModule.getOrInsert(entry.module, new Set()).add(entry.outputFile);
      const [sourceStat, outputStat] = await Promise.all([
        fs.stat(entry.sourceFile, { throwIfNoEntry: false }),
        fs.stat(entry.outputFile, { throwIfNoEntry: false })
      ]);
      if (!outputStat) {
        out.push({ type: 'create', sourceFile: entry.sourceFile, outputFile: entry.outputFile });
      } else if (sourceStat && getNewestTimestamp(sourceStat) > getNewestTimestamp(outputStat)) {
        out.push({ type: 'update', sourceFile: entry.sourceFile, outputFile: entry.outputFile });
      }
    }

    for (const module of index.getManifestModules()) {
      const indexedModule = index.getModule(module.name)!;
      if (!indexedModule.workspace) {
        continue;
      }
      const expected = expectedByModule.get(indexedModule.name);
      const scanRoots = [indexedModule.outputPath, path.resolve(indexedModule.sourcePath, '.trv/test')];

      for (const scanRoot of scanRoots) {
        const scannedOutputs = await ManifestModuleUtil.scanFolder(index.manifest, scanRoot, true);
        for (const file of scannedOutputs) {
          if (!VALID_STARTUP_OUTPUT_TYPES.has(ManifestModuleUtil.getFileType(file))) {
            continue;
          }
          const outputFile = path.resolve(scanRoot, file);
          if (!expected?.has(outputFile)) {
            out.push({
              type: 'delete',
              sourceFile: path.resolve(indexedModule.sourcePath, file),
              outputFile
            });
          }
        }
      }
    }

    return out;
  }

  /**
   * Is the compiler server running?
   */
  static isServerRunning(info: CompilerServerInfo | undefined): info is CompilerServerInfo {
    return !!info && info.state !== 'closed';
  }
}
