/**
 * An asynchronous queue
 */
export class AsyncQueue<X> implements AsyncIterator<X>, AsyncIterable<X> {
  #buffer: X[] = [];
  #done = false;
  #error?: Error;
  #ready = Promise.withResolvers<void>();
  #signal?: AbortSignal;
  #onAbort = (): void => this.close();

  /**
   * Initial set of items
   */
  constructor(initial: Iterable<X> = [], signal?: AbortSignal) {
    this.#buffer.push(...initial);
    this.#signal = signal;
    if (signal?.aborted) {
      this.close();
    } else {
      signal?.addEventListener('abort', this.#onAbort, { once: true });
    }
  }

  // Allow for iteration
  [Symbol.asyncIterator](): AsyncIterator<X> {
    return this;
  }

  /**
   * Wait for next event to fire
   */
  async next(): Promise<IteratorResult<X>> {
    while (!this.#done && !this.#buffer.length && !this.#error) {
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
    if (this.#buffer.length) {
      return { value: this.#buffer.shift()!, done: false };
    }
    return { value: undefined!, done: true };
  }

  /**
   * Queue next event to fire
   * @param {boolean} immediate Determines if item(s) should be append or prepended to the queue
   */
  add(item: X | X[], immediate = false): void {
    const items = Array.isArray(item) ? item : [item];
    this.#buffer[immediate ? 'unshift' : 'push'].apply(this.#buffer, items);
    this.#ready.resolve();
  }

  /**
   * Close the iterator
   */
  close(): void {
    this.#signal?.removeEventListener('abort', this.#onAbort);
    this.#done = true;
    this.#ready.resolve();
  }

  /**
   * Throw an error from the queue, rejecting and terminating immediately
   */
  async throw(error?: Error): Promise<IteratorResult<X>> {
    this.#signal?.removeEventListener('abort', this.#onAbort);
    this.#done = true;
    this.#error = error;
    this.#ready.resolve();
    return { value: undefined!, done: this.#done };
  }
}
