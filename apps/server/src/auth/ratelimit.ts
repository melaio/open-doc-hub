// US-H5.4/AC5: the public site's limit per IP, HUB_PUBLIC_RATE_LIMIT requests a minute (spec H5 NFR "Abuse"). In
// memory, so it counts per hub process. A limit of 0 is no limit, the public site's default.
export const PUBLIC_RATE_LIMIT = 0;

export class RateLimit {
  private readonly hits = new Map<string, { start: number; n: number }>();

  constructor(readonly limit: number, readonly windowMs = 60_000, private readonly now: () => number = Date.now) {}

  /** Counts a request from `key`: 0 when it may go on, else the seconds until its window starts again. */
  take(key: string): number {
    if (this.limit <= 0) return 0;
    const t = this.now();
    if (this.hits.size > 10_000) {
      for (const [k, h] of this.hits) if (t - h.start >= this.windowMs) this.hits.delete(k);
    }
    let h = this.hits.get(key);
    if (!h || t - h.start >= this.windowMs) {
      h = { start: t, n: 0 };
      this.hits.set(key, h);
    }
    h.n += 1;
    return h.n > this.limit ? Math.max(1, Math.ceil((h.start + this.windowMs - t) / 1000)) : 0;
  }
}
