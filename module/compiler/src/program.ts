import fs from 'node:fs';

import * as tss from 'typescript/sync';

import { type ManifestIndex, type ManifestRoot, path } from '@travetto/manifest';
import { TransformerManager } from '@travetto/transformer';

import { CommonUtil } from './common.ts';

/**
 * Manages the TypeScript 7.1 API process, incremental snapshots, and transformer pipeline
 */
export class CompilerProgram {
  #manifestIndex: ManifestIndex;
  #manifest: ManifestRoot;
  #outputPath: string;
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

  constructor(manifestIndex: ManifestIndex, outputPath: string) {
    this.#manifestIndex = manifestIndex;
    this.#manifest = manifestIndex.manifest;
    this.#outputPath = outputPath;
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
      fs.writeFileSync(tsconfigFile, JSON.stringify({ extends: '@travetto/compiler/tsconfig.trv.json' }, null, 2), 'utf8');
    }

    const { options } = this.#api!.parseConfigFile(tsconfigFile);

    return {
      ...options,
      noEmit: false,
      allowJs: true,
      sourceRoot: this.#manifest.workspace.path,
      rootDir: this.#manifest.workspace.path,
      moduleResolution: tss.ModuleResolutionKind.Bundler,
      module: tss.ModuleKind.ESNext,
      outDir: this.#outputPath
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

  /**
   * Create or incrementally update the TS 7.1 snapshot and return the active program
   */
  async getProgram(getRootFiles: () => string[], force = false): Promise<tss.Program> {
    if (force || !this.#program || !this.#snapshot) {
      await this.initialize();

      if (!this.#snapshot || !this.#program) {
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
      } else {
        const changed = [...this.#pendingChanged];
        const created = [...this.#pendingCreated];
        const deleted = [...this.#pendingDeleted];
        const hasNotifications = changed.length > 0 || created.length > 0 || deleted.length > 0;

        if (hasNotifications || this.#rootFilesDirty) {
          const previousSnapshot = this.#snapshot;
          const previousProgramId = this.#program.id;
          const nextSnapshot = previousSnapshot.update({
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
              : {})
          });
          previousSnapshot.dispose();
          this.#snapshot = nextSnapshot;
          this.#program = nextSnapshot.getProgram(previousProgramId);
          this.#project = this.#program?.getProject();
        }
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
    if (this.#snapshot && !this.#snapshot.isDisposed()) {
      this.#snapshot.dispose();
    }
    this.#snapshot = undefined;
    this.#project = undefined;
    this.#program = undefined;
    this.#api?.close();
    this.#api = undefined;
  }
}
