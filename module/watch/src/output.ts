import type { Event as ParcelEvent } from '@parcel/watcher';

import { type ChangeEventType, type IndexedModule, ManifestIndex, ManifestModuleUtil, ManifestUtil, path } from '@travetto/manifest';

import { BaseWatcher } from './base.ts';
import type { OutputChangeEvent, OutputWatcherOptions } from './types.ts';
import { coalesceChange, coalesceParcelEvents, findOwningModule } from './util.ts';

const OUTPUT_IGNORES = ['node_modules', '.git', '**/node_modules/**', '**/.git/**'];

/**
 * Watches compiled workspace outputs (<pkg>/dist and <pkg>/.trv/test) with a sliding debounce
 */
export class OutputWatcher extends BaseWatcher<OutputChangeEvent> {
  #debounceMs: number;
  #workspaceModules: IndexedModule[] = [];
  #pending = new Map<string, ChangeEventType>();
  #timer?: ReturnType<typeof setTimeout>;

  constructor(options: OutputWatcherOptions = {}) {
    super(options);
    this.#debounceMs = options.debounceMs ?? 200;
  }

  async onStart(): Promise<void> {
    const manifest = await ManifestUtil.ensureManifest(this.context);
    this.#workspaceModules = new ManifestIndex(manifest).getWorkspaceModules();
    const { subscribe } = await import('@parcel/watcher');
    const subscription = await subscribe(
      this.context.workspace.path,
      (error, events) => {
        if (error) {
          this.fail(error);
          return;
        }
        this.#handleEvents(events);
      },
      { ignore: OUTPUT_IGNORES }
    );
    this.setSubscription(subscription);
  }

  #resolveOutputEvent(file: string, action: ChangeEventType): OutputChangeEvent | undefined {
    if (!file.endsWith(ManifestModuleUtil.OUTPUT_EXT)) {
      return undefined;
    }

    const owner = findOwningModule(this.#workspaceModules, file);
    if (!owner) {
      return undefined;
    }

    const distPrefix = `${owner.outputPath}/`;
    const testPrefix = `${path.resolve(owner.sourcePath, '.trv/test')}/`;

    let relativeFile: string | undefined;
    if (file.startsWith(distPrefix)) {
      relativeFile = file.slice(distPrefix.length);
    } else if (file.startsWith(testPrefix)) {
      relativeFile = file.slice(testPrefix.length);
    }

    if (!relativeFile) {
      return undefined;
    }

    return {
      module: owner.name,
      relativeFile,
      action,
      outputFile: file,
      import: `${owner.name}/${relativeFile}`
    };
  }

  #handleEvents(rawEvents: ParcelEvent[]): void {
    if (this.isClosed()) {
      return;
    }

    let matched = false;
    for (const [file, action] of coalesceParcelEvents(rawEvents)) {
      if (this.#resolveOutputEvent(file, action)) {
        coalesceChange(this.#pending, file, action);
        matched = true;
      }
    }

    if (!matched && !this.#pending.size) {
      return;
    }

    if (this.#timer) {
      clearTimeout(this.#timer);
    }
    this.#timer = setTimeout(() => {
      this.#flush();
    }, this.#debounceMs);
  }

  #flush(): void {
    this.#timer = undefined;
    if (this.isClosed() || !this.#pending.size) {
      return;
    }
    const batch: OutputChangeEvent[] = [];
    for (const [file, action] of this.#pending) {
      const event = this.#resolveOutputEvent(file, action);
      if (event) {
        batch.push(event);
      }
    }
    this.#pending.clear();
    this.enqueue(batch);
  }

  onClose(): void {
    if (this.#timer) {
      clearTimeout(this.#timer);
      this.#timer = undefined;
    }
    this.#pending.clear();
  }
}
