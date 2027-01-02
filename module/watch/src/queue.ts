/**
 * Async queue for buffering and streaming batched watch events
 */
export class AsyncEventQueue<T> implements AsyncIterator<T>, AsyncIterable<T> {
  #queue: T[] = [];
  #done = false;
  #error?: Error;
  #ready = Promise.withResolvers<void>();
  #signal?: AbortSignal;
  #onAbort = (): void => this.close();

  constructor(signal?: AbortSignal) {
    this.#signal = signal;
    if (signal?.aborted) {
      this.close();
    } else {
      signal?.addEventListener('abort', this.#onAbort, { once: true });
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return this;
  }

  async next(): Promise<IteratorResult<T>> {
    while (!this.#done && !this.#queue.length && !this.#error) {
      await this.#ready.promise;
      if (!this.#done && !this.#error) {
        this.#ready = Promise.withResolvers<void>();
      }
    }
    if (this.#error) {
      const error = this.#error;
      this.#error = undefined;
      throw error;
    }
    if (this.#queue.length) {
      return { value: this.#queue.shift()!, done: false };
    }
    return { value: undefined!, done: true };
  }

  add(item: T): void {
    if (!this.#done) {
      this.#queue.push(item);
      this.#ready.resolve();
    }
  }

  fail(error: unknown): void {
    if (!this.#done) {
      this.#signal?.removeEventListener('abort', this.#onAbort);
      this.#error = error instanceof Error ? error : new Error(`${error}`);
      this.#done = true;
      this.#ready.resolve();
    }
  }

  close(): void {
    this.#signal?.removeEventListener('abort', this.#onAbort);
    this.#done = true;
    this.#ready.resolve();
  }
}
