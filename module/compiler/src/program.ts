import fs from 'node:fs';

import * as tss from 'typescript/sync';

import { type ManifestIndex, type ManifestRoot, path } from '@travetto/manifest';
import { TransformerManager } from '@travetto/transformer';

import { CommonUtil } from './common.ts';

const TRANSPORT_ERROR_CODES = new Set(['EBADF', 'EPIPE', 'ECONNRESET']);
const TRANSPORT_ERROR_MESSAGE_PATTERN = /Unexpected EOF|SyncRpcChannel is closed|Child process exited|bad file descriptor/i;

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

  #manifestIndex: ManifestIndex;
  #manifest: ManifestRoot;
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

  constructor(manifestIndex: ManifestIndex) {
    this.#manifestIndex = manifestIndex;
    this.#manifest = manifestIndex.manifest;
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

  #initCompilerOptions(): tss.RawCompilerOptions {
    const tsconfigFile = CommonUtil.resolveWorkspace(this.#manifest, 'tsconfig.json');
    if (!fs.existsSync(tsconfigFile)) {
      fs.mkdirSync(path.dirname(tsconfigFile), { recursive: true });
      fs.writeFileSync(tsconfigFile, JSON.stringify({ extends: '@travetto/transformer/tsconfig.trv.json' }, null, 2), 'utf8');
    }

    const { options } = this.#api!.parseConfigFile(tsconfigFile);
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
      noEmit: false,
      allowJs: true,
      sourceRoot: this.#manifest.workspace.path,
      rootDir: this.#manifest.workspace.path,
      moduleResolution: tss.ModuleResolutionKind.Bundler,
      module: tss.ModuleKind.ESNext,
      outDir: options.outDir ?? path.resolve(this.#manifest.workspace.path, 'dist')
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
