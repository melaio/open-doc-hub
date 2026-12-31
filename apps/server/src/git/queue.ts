// US-H7.6/AC4 (spec H7 NFR "One writer"): the git work of one key, a repository, runs one job at a time, in the order asked;
// that of another key doesn't wait for it (UC-003/RULE-02). Pulls are
// coalesced: a pull asked while another one still waits for its turn joins it, so a burst of calls runs the pull in
// progress and at most one more.
export class GitQueue {
  private readonly tails = new Map<string, Promise<unknown>>();
  /** Per key: the pull that waits for its turn (none once it has started). */
  private readonly waiting = new Map<string, Promise<unknown>>();

  /** Runs `task` after every job queued before it for `key`. */
  async run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    const next = previous.then(task);
    const tail = next.catch(() => undefined);
    this.tails.set(key, tail);
    try {
      return await next;
    } finally {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    }
  }

  /** A pull for `key`: the one already waiting, else a new one at the end of the queue. */
  pull<T>(key: string, task: () => Promise<T>): Promise<T> {
    const queued = this.waiting.get(key);
    if (queued) return queued as Promise<T>;
    const next = this.run(key, () => {
      this.waiting.delete(key);
      return task();
    });
    this.waiting.set(key, next);
    return next;
  }

  /** Resolves once no job is queued or running. */
  async idle(): Promise<void> {
    while (this.tails.size) await Promise.all([...this.tails.values()]);
  }
}

/** H14.5: runs at most `size` tasks at once; the others wait, in the order asked. */
export class Slots {
  private readonly waiting: (() => void)[] = [];
  private busy = 0;

  constructor(private readonly size: number) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.busy < this.size) this.busy++;
    else await new Promise<void>((resolve) => this.waiting.push(resolve));
    try {
      return await task();
    } finally {
      // The next one takes this slot over.
      const next = this.waiting.shift();
      if (next) next();
      else this.busy--;
    }
  }
}
