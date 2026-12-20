import fs from 'node:fs';

import * as tss from 'typescript/sync';

import { DEFAULT_OUTPUT_FOLDER, type ManifestIndex, type ManifestRoot, path } from '@travetto/manifest';
import { TransformerManager } from '@travetto/transformer';

import { CommonUtil } from './common.ts';
import type { CompilerWatchOptions } from './types.ts';

const TRANSPORT_ERROR_CODES = new Set(['EBADF', 'EPIPE', 'ECONNRESET']);
const TRANSPORT_ERROR_MESSAGE_PATTERN = /Unexpected EOF|SyncRpcChannel is closed|Child process exited|bad file descriptor/i;

export interface ParsedWorkspaceConfig {
  options: tss.RawCompilerOptions;
  outputFolder: string;
  watchOptions: CompilerWatchOptions;
}

/**
 * Manages the TypeScript 7.1 API process, incremental snapshots, and transformer pipeline
 */
export class CompilerProgram {
  /**
   * Determine if an error came from a closed or crashed TypeScript RPC child process
   */
  static isTransportError(error: unknown): boolean {
    if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') {
      if (TRANSPORT_ERROR_CODES.has(error.code)) {
        return true;
      }
    }
    return error instanceof Error && TRANSPORT_ERROR_MESSAGE_PATTERN.test(error.message);
  }

  /**
   * Resolve a workspace-relative output folder from tsconfig outDir, falling back when unset or external
   */
  static resolveOutputFolder(workspacePath: string, outDir: string | undefined, fallback: string = DEFAULT_OUTPUT_FOLDER): string {
    if (!outDir) {
      return fallback;
    }
    const resolvedOutDir = path.resolve(workspacePath, outDir);
    const relative = path.toPosix(path.relative(workspacePath, resolvedOutDir));
    return !relative || relative.startsWith('..') || path.isAbsolute(relative) ? fallback : relative;
  }

  /**
   * Extract leaf watchOptions from parsed tsconfig raw JSON.
   * Note: TypeScript 7.1's parseConfigFile() does not populate parsed.watchOptions and raw only contains
   * the leaf tsconfig.json settings; inherited watchOptions across extends are intentionally not merged.
   */
  static extractWatchOptions(raw: unknown): CompilerWatchOptions {
    if (!raw || typeof raw !== 'object' || !('watchOptions' in raw)) {
      return {};
    }
    const watchOptions = raw.watchOptions;
    if (!watchOptions || typeof watchOptions !== 'object') {
      return {};
    }
    const excludeDirectories =
      'excludeDirectories' in watchOptions && Array.isArray(watchOptions.excludeDirectories)
        ? watchOptions.excludeDirectories.filter((entry): entry is string => typeof entry === 'string')
        : undefined;
    const excludeFiles =
      'excludeFiles' in watchOptions && Array.isArray(watchOptions.excludeFiles)
        ? watchOptions.excludeFiles.filter((entry): entry is string => typeof entry === 'string')
        : undefined;
    return {
      ...(excludeDirectories ? { excludeDirectories } : {}),
      ...(excludeFiles ? { excludeFiles } : {})
    };
  }

  /**
   * Parse workspace tsconfig.json and extract compiler options, output folder, and leaf watch options.
   * Throws an error TS5057 diagnostic if tsconfig.json does not exist.
   */
  static readWorkspaceConfig(workspacePath: string, fallbackOutputFolder: string = DEFAULT_OUTPUT_FOLDER): ParsedWorkspaceConfig {
    const tsconfigFile = path.resolve(workspacePath, 'tsconfig.json');
    if (!fs.existsSync(tsconfigFile)) {
      throw new Error(`error TS5057: Cannot find a tsconfig.json file at the specified directory: ${workspacePath}`);
    }
    const api = new tss.API({ cwd: workspacePath });
    try {
      const parsed = api.parseConfigFile(tsconfigFile);
      return {
        options: parsed.options,
        outputFolder: this.resolveOutputFolder(workspacePath, parsed.options.outDir, fallbackOutputFolder),
        watchOptions: this.extractWatchOptions(parsed.raw)
      };
    } finally {
      api.close();
    }
  }

  #manifestIndex: ManifestIndex;
  #manifest: ManifestRoot;
  #noEmit: boolean;
  #watchOptions: CompilerWatchOptions = {};
  #transformerManager?: TransformerManager;
  #compilerOptions?: tss.RawCompilerOptions;
  #api?: tss.API;
  #snapshot?: tss.Snapshot;
  #project?: tss.Project;
  #program?: tss.Program<tss.SyntheticProjectId>;
  #pendingChanged = new Set<string>();
  #pendingCreated = new Set<string>();
  #pendingDeleted = new Set<string>();
  #rootFilesDirty = false;

  constructor(manifestIndex: ManifestIndex, options: { noEmit?: boolean } = {}) {
    this.#manifestIndex = manifestIndex;
    this.#manifest = manifestIndex.manifest;
    this.#noEmit = !!options.noEmit;
  }

  get api(): tss.API {
    return this.#api!;
  }

  get compilerOptions(): tss.RawCompilerOptions {
    return this.#compilerOptions!;
  }

  get transformerManager(): TransformerManager {
    return this.#transformerManager!;
  }

  /**
   * Get the workspace-relative output folder derived from tsconfig outDir (falling back to manifest build outputFolder)
   */
  getOutputFolder(): string {
    return CompilerProgram.resolveOutputFolder(
      this.#manifest.workspace.path,
      this.#compilerOptions?.outDir,
      this.#manifest.build.outputFolder
    );
  }

  /**
   * Get leaf watchOptions read from tsconfig.json (inherited watchOptions across extends are not merged)
   */
  getWatchOptions(): CompilerWatchOptions {
    return this.#watchOptions;
  }

  /**
   * Return whether noEmitOnError is enabled in the resolved compiler options
   */
  getNoEmitOnError(): boolean {
    return !!this.#compilerOptions?.noEmitOnError;
  }

  /**
   * Get a FormatDiagnosticsHost backed by the active TS 7.1 program or API instance
   */
  getFormatDiagnosticsHost(): tss.FormatDiagnosticsHost {
    return (
      this.#program ??
      this.#api ?? {
        getCurrentDirectory: () => this.#manifest.workspace.path,
        getCanonicalFileName: fileName => fileName,
        getNewLine: () => '\n'
      }
    );
  }

  #initCompilerOptions(): tss.RawCompilerOptions {
    const tsconfigFile = CommonUtil.resolveWorkspace(this.#manifest, 'tsconfig.json');
    if (!fs.existsSync(tsconfigFile)) {
      throw new Error(`error TS5057: Cannot find a tsconfig.json file at the specified directory: ${this.#manifest.workspace.path}`);
    }

    const parsed = this.#api!.parseConfigFile(tsconfigFile);
    this.#watchOptions = CompilerProgram.extractWatchOptions(parsed.raw);
    const { options } = parsed;
    const workspacePaths: Record<string, string[]> = {};
    for (const module of this.#manifestIndex.getWorkspaceModules()) {
      const moduleRoot = path.resolve(this.#manifest.workspace.path, module.sourceFolder);
      const indexEntry = module.files.$index?.[0]?.sourceFile;
      if (indexEntry) {
        workspacePaths[module.name] = [indexEntry];
      }
      workspacePaths[`${module.name}/*`] = [path.resolve(moduleRoot, '*')];
    }

    return {
      ...options,
      paths: { ...(options.paths ?? {}), ...workspacePaths },
      noEmit: this.#noEmit,
      sourceRoot: this.#manifest.workspace.path,
      rootDir: this.#manifest.workspace.path,
      outDir: options.outDir ?? path.resolve(this.#manifest.workspace.path, this.#manifest.build.outputFolder)
    };
  }

  /**
   * Initialize the TS 7.1 API client, compiler options, and transformer manager
   */
  async initialize(): Promise<void> {
    if (!this.#api) {
      this.#api = new tss.API({ cwd: this.#manifest.workspace.path });
    }
    this.#compilerOptions ??= this.#initCompilerOptions();
    this.#transformerManager ??= await TransformerManager.create(this.#manifestIndex);
  }

  #resetSession(): void {
    if (this.#snapshot) {
      try {
        if (!this.#snapshot.isDisposed()) {
          this.#snapshot.dispose();
        }
      } catch {}
    }
    this.#snapshot = undefined;
    this.#project = undefined;
    this.#program = undefined;
    if (this.#api) {
      try {
        this.#api.close();
      } catch {}
    }
    this.#api = undefined;
  }

  #createFreshSnapshot(getRootFiles: () => string[]): void {
    const snapshot = this.#api!.createSnapshot({
      createPrograms: [
        {
          rootFiles: getRootFiles(),
          compilerOptions: this.#compilerOptions!
        }
      ]
    });
    this.#snapshot = snapshot;
    this.#program = snapshot.operation.createdPrograms[0];
    this.#project = this.#program?.getProject();
  }

  #recoverIfDisconnected(error: unknown): boolean {
    if (!CompilerProgram.isTransportError(error)) {
      return false;
    }
    this.#resetSession();
    return true;
  }

  /**
   * Create or incrementally update the TS 7.1 snapshot and return the active program
   */
  async getProgram(getRootFiles: () => string[], force = false): Promise<tss.Program> {
    if (force || !this.#program || !this.#snapshot) {
      await this.initialize();

      try {
        if (!this.#snapshot || !this.#program) {
          this.#createFreshSnapshot(getRootFiles);
        } else {
          const changed = [...this.#pendingChanged];
          const created = [...this.#pendingCreated];
          const deleted = [...this.#pendingDeleted];
          const hasNotifications = changed.length > 0 || created.length > 0 || deleted.length > 0;
          const previousSnapshot = this.#snapshot;
          const previousProgramId = this.#program.id;

          const updateParameters: tss.CreateSnapshotParams =
            hasNotifications || this.#rootFilesDirty
              ? {
                  ...(hasNotifications
                    ? {
                        fileNotifications: {
                          ...(changed.length ? { changed } : {}),
                          ...(created.length ? { created } : {}),
                          ...(deleted.length ? { deleted } : {})
                        }
                      }
                    : {}),
                  ...(this.#rootFilesDirty
                    ? {
                        reconfigurePrograms: [
                          {
                            id: previousProgramId,
                            rootFiles: getRootFiles(),
                            compilerOptions: this.#compilerOptions!
                          }
                        ]
                      }
                    : {}),
                  ensurePrograms: true
                }
              : {
                  fileNotifications: { invalidateAll: true },
                  ensurePrograms: true
                };

          const nextSnapshot = previousSnapshot.update(updateParameters);
          if (nextSnapshot !== previousSnapshot) {
            try {
              previousSnapshot.dispose();
            } catch {}
          }
          this.#snapshot = nextSnapshot;
          this.#program = nextSnapshot.getProgram(previousProgramId);
          this.#project = this.#program?.getProject();
        }
      } catch (error) {
        if (!this.#recoverIfDisconnected(error)) {
          throw error;
        }
        await this.initialize();
        this.#createFreshSnapshot(getRootFiles);
      }

      this.#pendingChanged.clear();
      this.#pendingCreated.clear();
      this.#pendingDeleted.clear();
      this.#rootFilesDirty = false;

      if (!this.#program || !this.#project) {
        throw new Error('Failed to create or update TypeScript 7.1 Program');
      }

      this.#transformerManager!.init(this.#project.checker, this.#program);
      await CommonUtil.queueMacroTask();
    }
    return this.#program;
  }

  /**
   * Run an operation against the active program, retrying once if the underlying RPC process disconnects
   */
  async withProgram<T>(getRootFiles: () => string[], force: boolean, action: (program: tss.Program) => T | Promise<T>): Promise<T> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const program = await this.getProgram(getRootFiles, attempt > 0 || force);
      try {
        return await action(program);
      } catch (error) {
        if (attempt === 0 && this.#recoverIfDisconnected(error)) {
          continue;
        }
        throw error;
      }
    }
    throw new Error('Failed to execute operation against TypeScript 7.1 Program');
  }

  markCreated(sourceFile: string): void {
    this.#pendingCreated.add(sourceFile);
    this.#pendingDeleted.delete(sourceFile);
    this.#rootFilesDirty = true;
  }

  markChanged(sourceFile: string): void {
    this.#pendingChanged.add(sourceFile);
  }

  markRootFilesDirty(): void {
    this.#rootFilesDirty = true;
  }

  markDeleted(sourceFile: string): void {
    this.#pendingDeleted.add(sourceFile);
    this.#pendingCreated.delete(sourceFile);
    this.#pendingChanged.delete(sourceFile);
    this.#rootFilesDirty = true;
  }

  clearNotifications(): void {
    this.#pendingChanged.clear();
    this.#pendingCreated.clear();
    this.#pendingDeleted.clear();
    this.#rootFilesDirty = false;
  }

  updateManifest(manifest: ManifestRoot): void {
    this.#manifest = manifest;
  }

  /**
   * Release TS 7.1 snapshot and close API server process
   */
  dispose(): void {
    this.#resetSession();
  }
}
