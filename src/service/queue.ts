/**
 * Serializes asynchronous operations that share a key (e.g. a resolved Beads
 * database path) while allowing operations on independent keys to run in parallel.
 */
export class KeyedQueue {
  readonly #tails = new Map<string, Promise<unknown>>();

  enqueue<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.#tails.get(key) ?? Promise.resolve();
    let tail!: Promise<void>;
    const run = previous.then(task, task);
    const cleanup = (): void => {
      if (this.#tails.get(key) === tail) {
        this.#tails.delete(key);
      }
    };
    tail = run.then(cleanup, cleanup);
    this.#tails.set(key, tail);
    return run;
  }

  get activeCount(): number {
    return this.#tails.size;
  }
}
