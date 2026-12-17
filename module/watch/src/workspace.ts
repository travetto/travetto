import type { AsyncSubscription, Event as ParcelEvent } from '@parcel/watcher';

import { getManifestContext, type ManifestContext, ManifestIndex, ManifestModuleUtil, ManifestUtil } from '@travetto/manifest';

import { AsyncEventQueue } from './queue.ts';
import type { WorkspaceChangeEvent, WorkspaceWatcherOptions } from './types.ts';
import { coalesceParcelEvents, findOwningModule } from './util.ts';

const PACKAGE_META_PATTERN = /(^|\/)(package\.json|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/;
const WORKSPACE_IGNORES = ['dist', 'node_modules', '.trv', '.git', '**/dist/**', '**/node_modules/**', '**/.trv/**', '**/.git/**'];

/**
 * Watches workspace source/asset folders, keeps manifest.json in sync, and emits WorkspaceChangeEvent batches
 */
export class WorkspaceWatcher implements AsyncIterable<WorkspaceChangeEvent[]> {
  #context: ManifestContext;
  #ignores: string[];
  #queue: AsyncEventQueue<WorkspaceChangeEvent[]>;
  #subscription?: AsyncSubscription;
  #manifestIndex?: ManifestIndex;
  #started = false;
  #closed = false;

  constructor(options: WorkspaceWatcherOptions = {}) {
    this.#context = options.context ?? getManifestContext();
    this.#ignores = [...WORKSPACE_IGNORES, ...(options.ignores ?? [])];
    this.#queue = new AsyncEventQueue(options.signal);
    options.signal?.addEventListener('abort', () => {
      void this.close();
    });
  }

  async start(): Promise<void> {
    if (this.#started || this.#closed) {
      return;
    }
    this.#started = true;
    const manifest = await ManifestUtil.ensureManifest(this.#context);
    this.#manifestIndex = new ManifestIndex(manifest);
    const { subscribe } = await import('@parcel/watcher');
    this.#subscription = await subscribe(
      this.#context.workspace.path,
      (error, events) => {
        if (error) {
          this.#queue.fail(error);
          return;
        }
        void this.#handleEvents(events).catch(err => this.#queue.fail(err));
      },
      { ignore: this.#ignores }
    );
  }

  async #handleEvents(rawEvents: ParcelEvent[]): Promise<void> {
    if (this.#closed || !this.#manifestIndex) {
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
      if (PACKAGE_META_PATTERN.test(file)) {
        rebuildManifest = true;
        continue;
      }

      const owner = findOwningModule(workspaceModules, file);
      if (!owner) {
        continue;
      }

      const relativeFile = file.slice(owner.sourcePath.length + 1);
      if (!ManifestModuleUtil.isValidModuleFile(relativeFile, !!owner.main)) {
        continue;
      }

      const folder = ManifestModuleUtil.getFolderKey(relativeFile);
      if (action === 'create' || action === 'delete') {
        ManifestUtil.updateManifest(this.#manifestIndex.manifest, owner.name, relativeFile, action);
        manifestDirty = true;
      }
      emitted.push({ module: owner.name, file: relativeFile, action, sourceFile: file, folder });
    }

    if (rebuildManifest) {
      const rebuilt = await ManifestUtil.buildManifest(this.#context);
      await ManifestUtil.writeManifest(rebuilt);
      await ManifestUtil.writeDependentManifests(rebuilt);
      this.#manifestIndex = new ManifestIndex(rebuilt);
    } else if (manifestDirty) {
      this.#manifestIndex.manifest.generated = Date.now();
      await ManifestUtil.writeManifest(this.#manifestIndex.manifest);
      await ManifestUtil.writeDependentManifests(this.#manifestIndex.manifest);
      this.#manifestIndex.init(this.#manifestIndex.manifest);
    }

    if (emitted.length) {
      this.#queue.add(emitted);
    }
  }

  async close(): Promise<void> {
    if (this.#closed) {
      return;
    }
    this.#closed = true;
    this.#queue.close();
    await this.#subscription?.unsubscribe();
    this.#subscription = undefined;
  }

  async *[Symbol.asyncIterator](): AsyncIterator<WorkspaceChangeEvent[]> {
    await this.start();
    try {
      for await (const batch of this.#queue) {
        yield batch;
      }
    } finally {
      await this.close();
    }
  }
}
