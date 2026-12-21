/** Lets only a few calls read at once, and one large file at a time. */

const MAX_WORKERS = 4;

/** Agents open many files in parallel, so a call waits for its turn. More than these are refused. */
const MOST_WAITING = 32;

export const SMALL_INPUT_BYTES = 2 * 1024 * 1024;

/** Rejects when the call is aborted, also while it waits for its turn in the queue. */
function whenAborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
}

export class Queue {
  private active = 0;
  private large: Promise<unknown> = Promise.resolve();
  private readonly waiting: (() => void)[] = [];

  /** @param most How many calls may run at once. */
  constructor(private readonly most = MAX_WORKERS) {}

  /** Whether so many calls wait that one more is refused. */
  get isFull(): boolean {
    return this.waiting.length >= MOST_WAITING;
  }

  /** A call that ends hands its place to the next one. */
  release(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.active--;
  }

  async whenFree(signal: AbortSignal): Promise<void> {
    if (this.active < this.most) return void this.active++;
    const { promise, resolve } = Promise.withResolvers<void>();
    this.waiting.push(resolve);
    try {
      await Promise.race([promise, whenAborted(signal)]);
    } catch (error) {
      const place = this.waiting.indexOf(resolve);
      if (place < 0) this.release();
      else this.waiting.splice(place, 1);
      throw error;
    }
  }

  /**
   * Agents call tools in parallel, and several large files at once could fill the memory. A large file
   * is therefore read only once its turn has come. An aborted call leaves the queue at once, and
   * does not wait for the files before it.
   */
  inTurn<Result>(size: number, read: () => Promise<Result>, signal: AbortSignal) {
    if (size <= SMALL_INPUT_BYTES) return Promise.race([read(), whenAborted(signal)]);
    const turn = this.large.then(read);
    this.large = turn.catch(() => {});
    return Promise.race([turn, whenAborted(signal)]);
  }
}
