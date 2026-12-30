// US-H9.1: readers' page feedback: was this guide or API Reference page helpful, and an optional comment. One row per
// member and page (a new vote replaces theirs); editors read it and mark comments done (SCR-MANAGE-FEEDBACK). Raw SQL
// over page_feedback, on SQLite and Postgres alike.
import { randomUUID } from "node:crypto";
import type { Database } from "../db";
import { HubError } from "./errors";
import type { HubStore } from "./store";

export const FEEDBACK_KINDS = ["guide", "api"] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];
export const FEEDBACK_STATUSES = ["open", "done"] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];
export const MAX_FEEDBACK_CHARS = 2000;
const MAX_PATH = 500;

/** A guide page's path, or an API ("billing") or one of its endpoints ("billing GET /v1/carts"). */
export interface FeedbackTarget { kind: FeedbackKind; path: string }
export interface FeedbackEntry {
  id: string;
  target: FeedbackTarget;
  helpful: boolean;
  comment: string | null;
  status: FeedbackStatus;
  at: string;
  user: { email: string; name: string } | null;
}
export interface FeedbackPage { target: FeedbackTarget; up: number; down: number; comments: number; last: string }
export interface FeedbackCounts { up: number; down: number; open: number }

interface PageRow { kind: string; target: string; up: number | string; down: number | string; comments: number | string; last: string }
interface EntryRow { id: string; kind: string; target: string; helpful: number | string; comment: string; status: string; at: string; email: string | null; name: string | null }

const isOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === "string" && (list as readonly string[]).includes(v);

export function targetOf(value: unknown): FeedbackTarget {
  const t = (value ?? {}) as Record<string, unknown>;
  if (!isOf(FEEDBACK_KINDS, t.kind)) throw new HubError(400, "target.kind must be guide or api");
  const path = typeof t.path === "string" ? t.path.trim() : "";
  if (!path || path.length > MAX_PATH) throw new HubError(400, `target.path must be 1 to ${MAX_PATH} characters`);
  return { kind: t.kind, path };
}

export function statusOf(value: unknown): FeedbackStatus {
  if (!isOf(FEEDBACK_STATUSES, value)) throw new HubError(400, "status must be open or done");
  return value;
}

export class FeedbackStore {
  constructor(readonly database: Database, readonly store: HubStore) {}

  /** Database.query takes `$1`… on Postgres; the statements here are written with `?`, as Database.batch takes them. */
  private sql(text: string): string {
    if (this.database.dialect !== "postgres") return text;
    let i = 0;
    return text.replace(/\?/g, () => `$${++i}`);
  }

  /**
   * AC1, AC2 (API-FEEDBACK-SEND): the caller's vote on a page, with an optional comment; it replaces their earlier one.
   * The vote gets a new id each time, so marking the earlier comment done can't touch the new one.
   */
  async send(ws: unknown, userId: string, body: Record<string, unknown> | undefined): Promise<{ id: string }> {
    const target = targetOf(body?.target);
    if (typeof body?.helpful !== "boolean") throw new HubError(400, "helpful must be true or false");
    const raw = body.comment;
    if (raw !== undefined && raw !== null && typeof raw !== "string") throw new HubError(400, "comment must be text");
    const comment = typeof raw === "string" && raw.trim() ? raw.trim() : null;
    if (comment && comment.length > MAX_FEEDBACK_CHARS) throw new HubError(400, `comment must be at most ${MAX_FEEDBACK_CHARS} characters`);
    const wsId = await this.store.workspaceId(ws);
    const id = randomUUID();
    await this.database.batch([
      {
        sql: "INSERT INTO page_feedback (id, workspace_id, target_kind, target, user_id, helpful, comment, status, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) " +
          "ON CONFLICT (workspace_id, target_kind, target, user_id) DO UPDATE SET id = excluded.id, helpful = excluded.helpful, " +
          "comment = excluded.comment, status = excluded.status, at = excluded.at",
        params: [id, wsId, target.kind, target.path, userId, body.helpful ? 1 : 0, comment, "open", new Date().toISOString()],
      },
    ]);
    return { id };
  }

  /**
   * AC3 (API-FEEDBACK-LIST): each rated page with its votes, the most 👎 first, and the comments (of one status, or all),
   * newest first.
   */
  async list(ws: unknown, status?: unknown): Promise<{ pages: FeedbackPage[]; entries: FeedbackEntry[] }> {
    const only = status === undefined || status === "" ? undefined : statusOf(status);
    const wsId = await this.store.workspaceId(ws);
    const pages = await this.database.query<PageRow>(this.sql(
      "SELECT target_kind AS kind, target AS target, SUM(CASE WHEN helpful = 1 THEN 1 ELSE 0 END) AS up, " +
      "SUM(CASE WHEN helpful = 0 THEN 1 ELSE 0 END) AS down, COUNT(comment) AS comments, MAX(at) AS last " +
      "FROM page_feedback WHERE workspace_id = ? GROUP BY target_kind, target ORDER BY down DESC, last DESC",
    ), [wsId]);
    const entries = await this.database.query<EntryRow>(this.sql(
      "SELECT f.id AS id, f.target_kind AS kind, f.target AS target, f.helpful AS helpful, f.comment AS comment, f.status AS status, " +
      "f.at AS at, u.email AS email, u.name AS name FROM page_feedback f LEFT JOIN users u ON u.id = f.user_id " +
      `WHERE f.workspace_id = ? AND f.comment IS NOT NULL${only ? " AND f.status = ?" : ""} ORDER BY f.at DESC`,
    ), only ? [wsId, only] : [wsId]);
    return {
      pages: pages.map((r) => ({
        target: { kind: r.kind as FeedbackKind, path: r.target }, up: Number(r.up), down: Number(r.down), comments: Number(r.comments), last: r.last,
      })),
      entries: entries.map((r) => ({
        id: r.id, target: { kind: r.kind as FeedbackKind, path: r.target }, helpful: Number(r.helpful) === 1, comment: r.comment,
        status: r.status as FeedbackStatus, at: r.at, user: r.email ? { email: r.email, name: r.name ?? "" } : null,
      })),
    };
  }

  /** AC4 (API-FEEDBACK-UPDATE): marks a comment done, or open again. */
  async setStatus(ws: unknown, id: string, value: unknown): Promise<{ id: string; status: FeedbackStatus }> {
    const status = statusOf(value);
    const wsId = await this.store.workspaceId(ws);
    const found = await this.database.query(this.sql("SELECT id FROM page_feedback WHERE id = ? AND workspace_id = ?"), [id, wsId]);
    if (!found.length) throw new HubError(404, "no such feedback");
    await this.database.batch([{ sql: "UPDATE page_feedback SET status = ? WHERE id = ?", params: [status, id] }]);
    return { id, status };
  }

  /** AC5: SCR-MANAGE-OVERVIEW's numbers: every 👍 and 👎, and the comments still open. */
  async counts(ws: unknown): Promise<FeedbackCounts> {
    const [r] = await this.database.query<{ up: unknown; down: unknown; open_count: unknown }>(this.sql(
      "SELECT SUM(CASE WHEN helpful = 1 THEN 1 ELSE 0 END) AS up, SUM(CASE WHEN helpful = 0 THEN 1 ELSE 0 END) AS down, " +
      "SUM(CASE WHEN status = 'open' AND comment IS NOT NULL THEN 1 ELSE 0 END) AS open_count FROM page_feedback WHERE workspace_id = ?",
    ), [await this.store.workspaceId(ws)]);
    return { up: Number(r?.up ?? 0), down: Number(r?.down ?? 0), open: Number(r?.open_count ?? 0) };
  }
}
