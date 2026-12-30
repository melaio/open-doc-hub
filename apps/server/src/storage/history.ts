// US-H5.6: the publish history of a workspace: who changed which audience, page slug or site slug, when, and from what
// to what (modelled on secret_reveals, US-H3.8). An entry is written with the change it records (publishEntries) and
// read by API-PUBLISH-HISTORY, newest first, HISTORY_PAGE a page. Group ids are kept and named at read time, so a
// deleted group reads as one without a name; users are joined, so an offboarded (disabled) user keeps their name.
import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { Database, Statement } from "../db";
import { HubError } from "./errors";
import { checkName } from "./paths";

export type PublishKind = "audience" | "slug" | "site";
/** What changed: an audience target (storage/audience.ts), a slug target (storage/slugs.ts) or `{ type: "site" }`. */
export type PublishTarget = Record<string, string>;
/** A stored audience: its kind and group ids; null for none of its own (inherit). */
export type AudienceValue = { audience: string; groups: string[] };
/** A slug: the one in use and whether it is the target's own. */
export type SlugValue = { slug: string | null; own: boolean };
export type StoredValue = AudienceValue | SlugValue | null;
/** A value as API-PUBLISH-HISTORY shows it: groups with their names (null: the group was deleted). */
export type ShownValue = { audience: string; groups: { id: string; name: string | null }[] } | SlugValue | null;

/** API-PUBLISH-HISTORY (AC2): one change. */
export interface PublishEntry {
  at: string;
  user: { email: string; name: string; disabled: boolean } | null;
  kind: PublishKind;
  target: PublishTarget;
  old: ShownValue;
  new: ShownValue;
}

/** AC2: entries per page. */
export const HISTORY_PAGE = 50;

let last = 0;
/** A time that only goes up, so two changes in one millisecond keep their order. */
export function stamp(): string {
  last = Math.max(Date.now(), last + 1);
  return new Date(last).toISOString();
}

const parse = (text: string | null): unknown => {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
};
const isAudience = (v: unknown): v is AudienceValue =>
  !!v && typeof v === "object" && typeof (v as AudienceValue).audience === "string" && Array.isArray((v as AudienceValue).groups);
const isSlug = (v: unknown): v is SlugValue => !!v && typeof v === "object" && "slug" in v;

/** Whether two values say the same (a groups audience in any order). */
export function sameValue(a: StoredValue, b: StoredValue): boolean {
  const norm = (v: StoredValue) => (isAudience(v) ? { audience: v.audience, groups: [...v.groups].sort() } : isSlug(v) ? { slug: v.slug, own: v.own } : null);
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

/** AC1: the statement that records one change; none when the value stays the same. */
export function publishEntries(e: {
  workspaceId: string; userId: string | null; kind: PublishKind; target: PublishTarget; old: StoredValue; next: StoredValue;
}): Statement[] {
  if (sameValue(e.old, e.next)) return [];
  return [{
    sql: "INSERT INTO publish_events (id, workspace_id, user_id, kind, target, old_value, new_value, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    params: [randomUUID(), e.workspaceId, e.userId, e.kind, JSON.stringify(e.target), JSON.stringify(e.old), JSON.stringify(e.next), stamp()],
  }];
}

export class PublishHistory {
  constructor(readonly database: Database) {}

  /** AC2 (API-PUBLISH-HISTORY): page `pageIn` (from 1) of the workspace's entries, newest first; `next` is the following page. */
  async list(ws: unknown, pageIn: unknown): Promise<{ entries: PublishEntry[]; page: number; next: number | null }> {
    const page = pageIn === undefined || pageIn === "" ? 1 : Number(pageIn);
    if (!Number.isSafeInteger(page) || page < 1) throw new HubError(400, "page is a whole number from 1");
    const name = checkName("workspace", ws);
    const { db, t } = this.database;
    const { workspaces: w, publishEvents: p, users: u, userGroups: g } = t;
    const [wsRow] = await db.select({ id: w.id }).from(w).where(and(eq(w.name, name), isNull(w.deletedAt)));
    if (!wsRow) throw new HubError(404, `no workspace ${name}`);
    const rows = await db
      .select({ at: p.at, kind: p.kind, target: p.target, oldValue: p.oldValue, newValue: p.newValue, email: u.email, userName: u.name, disabledAt: u.disabledAt })
      .from(p).leftJoin(u, eq(u.id, p.userId))
      .where(eq(p.workspaceId, wsRow.id))
      .orderBy(desc(p.at), desc(p.id))
      .limit(HISTORY_PAGE + 1)
      .offset((page - 1) * HISTORY_PAGE);
    const shown = rows.slice(0, HISTORY_PAGE);
    const ids = [...new Set(shown.flatMap((r) => [parse(r.oldValue), parse(r.newValue)]).flatMap((v) => (isAudience(v) ? v.groups : [])))];
    const names = new Map(ids.length ? (await db.select({ id: g.id, name: g.name }).from(g).where(inArray(g.id, ids))).map((x) => [x.id, x.name]) : []);
    const show = (v: unknown): ShownValue => {
      if (isAudience(v)) return { audience: v.audience, groups: v.groups.map((id) => ({ id, name: names.get(id) ?? null })) };
      if (isSlug(v)) return { slug: v.slug ?? null, own: !!v.own };
      return null;
    };
    return {
      entries: shown.map((r) => ({
        at: r.at,
        user: r.email ? { email: r.email, name: r.userName ?? "", disabled: r.disabledAt !== null } : null,
        kind: r.kind as PublishKind,
        target: (parse(r.target) ?? {}) as PublishTarget,
        old: show(parse(r.oldValue)),
        new: show(parse(r.newValue)),
      })),
      page,
      next: rows.length > HISTORY_PAGE ? page + 1 : null,
    };
  }
}
