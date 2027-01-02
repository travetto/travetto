import type { AsyncSubscription } from '@parcel/watcher';

import { getManifestContext, type ManifestContext, type ManifestRoot, ManifestUtil } from '@travetto/manifest';

import { AsyncEventQueue } from './queue.ts';
import type { WatcherOptions } from './types.ts';

/**
 * Shared base class for async-iterable workspace and output watchers
 */
export class BaseWatcher<T> implements AsyncIterable<T[]> {
  context: ManifestContext;
  #explicitContext: boolean;
  #filter?: (event: T) => boolean;
  #queue: AsyncEventQueue<T[]>;
  #signal?: AbortSignal;
  #onAbort = (): void => {
    void this.close();
  };
  #subscription?: AsyncSubscription;
  #started = false;
  #closed = false;

  constructor(options: WatcherOptions<T> = {}) {
    this.#explicitContext = !!options.context;
    this.context = options.context ?? getManifestContext();
    this.#filter = options.filter;
    this.#signal = options.signal;
    this.#queue = new AsyncEventQueue(options.signal);
    if (options.signal?.aborted) {
      this.#closed = true;
    } else {
      options.signal?.addEventListener('abort', this.#onAbort, { once: true });
    }
  }

  isClosed(): boolean {
    return this.#closed;
  }

  enqueue(batch: T[]): void {
    const filtered = this.#filter ? batch.filter(this.#filter) : batch;
    if (filtered.length) {
      this.#queue.add(filtered);
    }
  }

  fail(error: unknown): void {
    this.#queue.fail(error);
  }

  setSubscription(subscription: AsyncSubscription): void {
    if (this.#closed) {
      void subscription.unsubscribe();
      return;
    }
    this.#subscription = subscription;
  }

  async ensureManifest(): Promise<ManifestRoot> {
    const manifest = await ManifestUtil.ensureManifest(this.#explicitContext ? this.context : undefined);
    this.context = { ...this.context, build: manifest.build };
    return manifest;
  }

  async onStart(): Promise<void> {}

  onClose(): void {}

  async start(): Promise<void> {
    if (this.#started || this.#closed) {
      return;
    }
    this.#started = true;
    await this.onStart();
  }

  async close(): Promise<void> {
    if (this.#closed) {
      return;
    }
    this.#closed = true;
    this.#signal?.removeEventListener('abort', this.#onAbort);
    this.onClose();
    this.#queue.close();
    await this.#subscription?.unsubscribe();
    this.#subscription = undefined;
  }

  async *[Symbol.asyncIterator](): AsyncIterator<T[]> {
    await this.start();
    try {
      for await (const batch of this.#queue) {
        yield batch;
      }
    } finally {
      await this.close();
    }
  }

  /**
   * Consume emitted event batches until the watcher closes or aborts
   */
  async watchBatch(handler: (batch: T[]) => unknown | Promise<unknown>): Promise<void> {
    for await (const batch of this) {
      await handler(batch);
    }
  }

  /**
   * Consume individual emitted events until the watcher closes or aborts
   */
  async watch(handler: (event: T) => unknown | Promise<unknown>): Promise<void> {
    for await (const batch of this) {
      for (const event of batch) {
        await handler(event);
      }
    }
  }
}
