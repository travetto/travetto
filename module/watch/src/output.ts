import type { AsyncSubscription, Event as ParcelEvent } from '@parcel/watcher';

import {
  type ChangeEventType,
  getManifestContext,
  type IndexedModule,
  type ManifestContext,
  ManifestIndex,
  ManifestModuleUtil,
  ManifestUtil,
  path
} from '@travetto/manifest';

import { AsyncEventQueue } from './queue.ts';
import type { OutputChangeEvent, OutputWatcherOptions } from './types.ts';
import { coalesceChange, coalesceParcelEvents, findOwningModule } from './util.ts';

const OUTPUT_IGNORES = ['node_modules', '.git', '**/node_modules/**', '**/.git/**'];

/**
 * Watches compiled workspace outputs (<pkg>/dist and <pkg>/.trv/test) with a sliding debounce
 */
export class OutputWatcher implements AsyncIterable<OutputChangeEvent[]> {
  #context: ManifestContext;
  #debounceMs: number;
  #queue: AsyncEventQueue<OutputChangeEvent[]>;
  #subscription?: AsyncSubscription;
  #workspaceModules: IndexedModule[] = [];
  #pending = new Map<string, ChangeEventType>();
  #timer?: ReturnType<typeof setTimeout>;
  #started = false;
  #closed = false;

  constructor(options: OutputWatcherOptions = {}) {
    this.#context = options.context ?? getManifestContext();
    this.#debounceMs = options.debounceMs ?? 200;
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
    this.#workspaceModules = new ManifestIndex(manifest).getWorkspaceModules();
    const { subscribe } = await import('@parcel/watcher');
    this.#subscription = await subscribe(
      this.#context.workspace.path,
      (error, events) => {
        if (error) {
          this.#queue.fail(error);
          return;
        }
        this.#handleEvents(events);
      },
      { ignore: OUTPUT_IGNORES }
    );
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
    if (this.#closed) {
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
    if (this.#closed || !this.#pending.size) {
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
    if (batch.length) {
      this.#queue.add(batch);
    }
  }

  async close(): Promise<void> {
    if (this.#closed) {
      return;
    }
    this.#closed = true;
    if (this.#timer) {
      clearTimeout(this.#timer);
      this.#timer = undefined;
    }
    this.#pending.clear();
    this.#queue.close();
    await this.#subscription?.unsubscribe();
    this.#subscription = undefined;
  }

  async *[Symbol.asyncIterator](): AsyncIterator<OutputChangeEvent[]> {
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
