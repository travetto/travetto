import type { Event as ParcelEvent } from '@parcel/watcher';

import { ManifestIndex, ManifestModuleUtil, ManifestUtil, PACKAGE_MANAGERS, path } from '@travetto/manifest';

import { BaseWatcher } from './base.ts';
import type { WorkspaceChangeEvent, WorkspaceWatcherOptions } from './types.ts';
import { coalesceParcelEvents, findOwningModule } from './util.ts';

const PACKAGE_META_FILES = new Set([
  'package.json',
  ...PACKAGE_MANAGERS.flatMap(manager => [manager.lock, ...(manager.workspaceFile ? [manager.workspaceFile] : [])])
]);
const WORKSPACE_IGNORES = ['node_modules', '.*/**', '**/node_modules/**', '**/.*/**'];

/**
 * Watches workspace source/asset folders, keeps manifest.json in sync, and emits WorkspaceChangeEvent batches
 */
export class WorkspaceWatcher extends BaseWatcher<WorkspaceChangeEvent> {
  #ignores: string[];
  #manifestIndex?: ManifestIndex;

  constructor(options: WorkspaceWatcherOptions = {}) {
    super(options);
    this.#ignores = [...WORKSPACE_IGNORES, ...(options.ignores ?? [])];
  }

  async onStart(): Promise<void> {
    const manifest = await this.ensureManifest();
    this.#manifestIndex = new ManifestIndex(manifest);
    const outputFolders = Object.values(manifest.modules)
      .filter(module => module.workspace)
      .flatMap(module => [module.outputFolder, `${module.outputFolder}/**`]);
    const ignores = [...new Set([...this.#ignores, ...outputFolders])];
    const { subscribe } = await import('@parcel/watcher');
    const subscription = await subscribe(
      this.context.workspace.path,
      (error, events) => {
        if (error) {
          this.fail(error);
          return;
        }
        void this.#handleEvents(events).catch(err => this.fail(err));
      },
      { ignore: ignores }
    );
    this.setSubscription(subscription);
  }

  async #handleEvents(rawEvents: ParcelEvent[]): Promise<void> {
    if (this.isClosed() || !this.#manifestIndex) {
      return;
    }

    const coalesced = coalesceParcelEvents(rawEvents);
    if (!coalesced.size) {
      return;
    }

    let rebuildManifest = false;
    let manifestDirty = false;
    const emitted: WorkspaceChangeEvent[] = [];
    const workspaceModules = this.#manifestIndex.getWorkspaceModules();

    for (const [file, action] of coalesced) {
      if (PACKAGE_META_FILES.has(path.basename(file))) {
        rebuildManifest = true;
        continue;
      }

      const owner = findOwningModule(workspaceModules, file);
      if (!owner) {
        continue;
      }

      const moduleFile = file.slice(owner.sourcePath.length + 1);
      if (!ManifestModuleUtil.isValidModuleFile(moduleFile, !!owner.main)) {
        continue;
      }

      const folder = ManifestModuleUtil.getFolderKey(moduleFile);
      if (action === 'create' || action === 'delete') {
        ManifestUtil.updateManifest(this.#manifestIndex.manifest, owner.name, moduleFile, action);
        manifestDirty = true;
      }
      emitted.push({ module: owner.name, file: moduleFile, action, sourceFilePath: file, folder });
    }

    if (rebuildManifest) {
      const rebuilt = await ManifestUtil.buildManifest(this.context);
      await ManifestUtil.writeManifest(rebuilt);
      await ManifestUtil.writeDependentManifests(rebuilt);
      this.#manifestIndex = new ManifestIndex(rebuilt);
    } else if (manifestDirty) {
      this.#manifestIndex.manifest.generated = Date.now();
      await ManifestUtil.writeManifest(this.#manifestIndex.manifest);
      await ManifestUtil.writeDependentManifests(this.#manifestIndex.manifest);
      this.#manifestIndex.init(this.#manifestIndex.manifest);
    }

    this.enqueue(emitted);
  }
}
