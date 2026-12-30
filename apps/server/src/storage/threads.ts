// US-H6.3: what happens to comment threads when their page moves, goes to the trash, comes back or is purged. These are
// statements only, so each change runs in the transaction that changes the page's own rows (storage/store.ts,
// storage/audience.ts). A trashed guide's threads wait under `~<id>`, as its audience does; a removed endpoint's under
// `~<collection id>/ops/<METHOD /path>`. Both are orphaned.
import { and, eq } from "drizzle-orm";
import type { Database, Statement } from "../db";

/** A thread resolved before its page went comes back resolved, any other one open. */
const BACK = "CASE WHEN resolved_at IS NULL THEN 'open' ELSE 'resolved' END";

/** The threads that match `where` lost their page. */
export const orphanThreads = (where: string, params: unknown[]): Statement => ({
  sql: `UPDATE comment_threads SET state = 'orphaned' WHERE ${where}`, params,
});

/** The orphaned threads that match `where` have their page again. */
export const reopenThreads = (where: string, params: unknown[]): Statement => ({
  sql: `UPDATE comment_threads SET state = ${BACK} WHERE state = 'orphaned' AND (${where})`, params,
});

/** The threads that match `where` go for good, with their comments. */
export const dropThreads = (where: string, params: unknown[]): Statement[] => [
  { sql: `DELETE FROM comments WHERE thread_id IN (SELECT id FROM comment_threads WHERE ${where})`, params },
  { sql: `DELETE FROM comment_threads WHERE ${where}`, params },
];

/** AC2, AC4: the threads of a moved guide page, or of every page in a moved folder; `~<id>` is a page's place in the trash. */
export function guideThreadsMoved(wsId: string, from: string, to: string, folder: boolean): Statement {
  const fromKey = folder ? `${from}/` : from;
  const toKey = folder ? `${to}/` : to;
  const state = to.startsWith("~") ? ", state = 'orphaned'" : from.startsWith("~") ? `, state = ${BACK}` : "";
  // Not LIKE: `_` is allowed in a guide's path, and SQLite's LIKE ignores case.
  const hit = folder ? `SUBSTR(target_key, 1, ${fromKey.length}) = ?` : "target_key = ?";
  return {
    sql: `UPDATE comment_threads SET target_key = ? || SUBSTR(target_key, ${fromKey.length + 1})${state} WHERE workspace_id = ? AND target_kind = 'guide' AND ${hit}`,
    params: [toKey, wsId, fromKey],
  };
}

/**
 * AC3: after an OpenAPI re-sync of collection `colId`, its endpoints' threads go to the operation `find` gives for their
 * operation key and "METHOD /path"; without one they are orphaned, until a later re-sync has the endpoint again.
 */
export async function threadsResynced(
  { db, t }: Database, wsId: string, colId: string,
  find: (opKey: string | null, id: string) => { key: string; method: string; path: string } | undefined,
): Promise<Statement[]> {
  const th = t.commentThreads;
  const ops = `${colId}/ops/`;
  const rows = await db.select({ id: th.id, key: th.targetKey, opKey: th.opKey }).from(th)
    .where(and(eq(th.workspaceId, wsId), eq(th.targetKind, "apiref")));
  return rows.flatMap((r): Statement[] => {
    const live = r.key.replace(/^~/, "");
    if (!live.startsWith(ops)) return [];
    const op = find(r.opKey, live.slice(ops.length));
    if (!op) return [{ sql: "UPDATE comment_threads SET target_key = ?, state = 'orphaned' WHERE id = ?", params: [`~${live}`, r.id] }];
    const key = `${ops}${op.method.toUpperCase()} ${op.path}`;
    if (key === r.key && op.key === r.opKey) return [];
    return [{
      sql: `UPDATE comment_threads SET target_key = ?, op_key = ?, state = CASE WHEN state = 'orphaned' THEN ${BACK} ELSE state END WHERE id = ?`,
      params: [key, op.key, r.id],
    }];
  });
}
