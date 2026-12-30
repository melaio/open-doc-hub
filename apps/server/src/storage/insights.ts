// US-H9.3: what readers read and what they searched for in vain. A view of a guide or API Reference page adds one to
// its count of the day (API-INSIGHT-VIEW); a search in a workspace that finds nothing adds one to its query's count
// (API-SEARCH-QUERY, API-PUBLIC-SEARCH). Editors read the last days' numbers on SCR-MANAGE-OVERVIEW
// (API-INSIGHT-REPORT). Counts only, no reader is stored. Raw SQL over page_views and search_misses, on SQLite and
// Postgres alike.
import type { Database } from "../db";
import { HubError } from "./errors";
import { targetOf, type FeedbackKind, type FeedbackTarget } from "./feedback";
import type { HubStore } from "./store";

/** Shorter queries are mostly a search still being typed. */
export const MIN_MISS_CHARS = 3;
const MAX_QUERY = 200;
export const DEFAULT_DAYS = 30;
const MAX_DAYS = 365;
const TOP = 10;
const DAY_MS = 86_400_000;

export interface InsightReport {
  days: number;
  views: number;
  daily: { day: string; views: number }[];
  pages: { target: FeedbackTarget; views: number }[];
  misses: { query: string; count: number }[];
}

const dayOf = (at: Date): string => at.toISOString().slice(0, 10);

export function daysOf(value: unknown): number {
  if (value === undefined || value === "") return DEFAULT_DAYS;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > MAX_DAYS) throw new HubError(400, `days must be 1 to ${MAX_DAYS}`);
  return n;
}

/** AC2: the query as it is counted (lower case, single spaces), or undefined when too short to count. */
export function missOf(q: unknown): string | undefined {
  if (typeof q !== "string") return undefined;
  const text = q.trim().replace(/\s+/g, " ").toLowerCase().slice(0, MAX_QUERY);
  return text.length >= MIN_MISS_CHARS ? text : undefined;
}

export class InsightStore {
  constructor(readonly database: Database, readonly store: HubStore, private readonly now: () => Date = () => new Date()) {}

  /** Database.query takes `$1`… on Postgres; the statements here are written with `?`, as Database.batch takes them. */
  private sql(text: string): string {
    if (this.database.dialect !== "postgres") return text;
    let i = 0;
    return text.replace(/\?/g, () => `$${++i}`);
  }

  /** AC1 (API-INSIGHT-VIEW): one more view of a guide or API Reference page today. */
  async view(ws: unknown, body: Record<string, unknown> | undefined): Promise<void> {
    const target = targetOf(body?.target);
    const wsId = await this.store.workspaceId(ws);
    await this.database.batch([{
      sql: "INSERT INTO page_views (workspace_id, target_kind, target, day, views) VALUES (?, ?, ?, ?, 1) " +
        "ON CONFLICT (workspace_id, target_kind, target, day) DO UPDATE SET views = page_views.views + 1",
      params: [wsId, target.kind, target.path, dayOf(this.now())],
    }]);
  }

  /** AC2: one more search today that found nothing in the workspace; a query too short is not counted. */
  async miss(ws: string, q: unknown): Promise<void> {
    const term = missOf(q);
    if (!term) return;
    const wsId = await this.store.workspaceId(ws);
    await this.database.batch([{
      sql: "INSERT INTO search_misses (workspace_id, term, day, misses) VALUES (?, ?, ?, 1) " +
        "ON CONFLICT (workspace_id, term, day) DO UPDATE SET misses = search_misses.misses + 1",
      params: [wsId, term, dayOf(this.now())],
    }]);
  }

  /** AC3 (API-INSIGHT-REPORT): the last days' views, by day and the most read pages, and the most missed searches. */
  async report(ws: unknown, days?: unknown): Promise<InsightReport> {
    const n = daysOf(days);
    const wsId = await this.store.workspaceId(ws);
    const from = dayOf(new Date(this.now().getTime() - (n - 1) * DAY_MS));
    const daily = await this.database.query<{ day: string; total: unknown }>(this.sql(
      "SELECT day, SUM(views) AS total FROM page_views WHERE workspace_id = ? AND day >= ? GROUP BY day ORDER BY day",
    ), [wsId, from]);
    const pages = await this.database.query<{ kind: string; target: string; total: unknown }>(this.sql(
      "SELECT target_kind AS kind, target, SUM(views) AS total FROM page_views WHERE workspace_id = ? AND day >= ? " +
      `GROUP BY target_kind, target ORDER BY total DESC, target LIMIT ${TOP}`,
    ), [wsId, from]);
    const misses = await this.database.query<{ term: string; total: unknown }>(this.sql(
      "SELECT term, SUM(misses) AS total FROM search_misses WHERE workspace_id = ? AND day >= ? " +
      `GROUP BY term ORDER BY total DESC, term LIMIT ${TOP}`,
    ), [wsId, from]);
    const byDay = daily.map((r) => ({ day: r.day, views: Number(r.total) }));
    return {
      days: n,
      views: byDay.reduce((sum, d) => sum + d.views, 0),
      daily: byDay,
      pages: pages.map((r) => ({ target: { kind: r.kind as FeedbackKind, path: r.target }, views: Number(r.total) })),
      misses: misses.map((r) => ({ query: r.term, count: Number(r.total) })),
    };
  }
}
