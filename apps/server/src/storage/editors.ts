// UC-004: the groups that may edit a guide folder (API-FOLDER-EDITORS-GET, API-FOLDER-EDITORS-SET); raw SQL over
// folder_editors, whose path is the folder's and `/`, as in doc_audiences. The nearest limited folder counts for every page
// below it. A limit only narrows: the workspace's editors in one of its groups, and its owners, edit there. One whose groups
// were all deleted stays, for owners only. GuideStore asks `check` before a write (checkEdit).
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { AuthService, Principal } from "../auth/service";
import type { Database, Statement } from "../db";
import { hasFolder, idsOf } from "./audience";
import { HubError } from "./errors";
import { folderOf, guidePath, type GuideNode, type GuideStore } from "./guides";
import { checkName } from "./paths";

export interface EditorGroup { id: string; name: string }
/** The folder's own groups (null: no limit of its own), the effective ones (null: every editor) and the folder those come from. */
export interface FolderEditorsView { folder: string; own: EditorGroup[] | null; effective: EditorGroup[] | null; from: string | null }

interface Limit { folder: string; groupIds: string[] }
/** A workspace's limits, by folder. */
type Limits = Map<string, Limit>;

/** The limit that counts in `folder`: its own, else the nearest one above. */
function limitOf(limits: Limits, folder: string): Limit | undefined {
  for (let at = folder; at; at = folderOf(at)) {
    const limit = limits.get(at);
    if (limit) return limit;
  }
  return undefined;
}

/** UC-004/E3: what takes deleted group `id` out of every limit, for GroupService's transaction; a limit left empty stays. */
export async function groupLeaves(database: Database, id: string): Promise<Statement[]> {
  const rows = await database.query<{ workspace_id: string; path: string; group_ids: string }>("SELECT workspace_id, path, group_ids FROM folder_editors");
  return rows.filter((r) => idsOf(r.group_ids).includes(id)).map((r) => ({
    sql: "UPDATE folder_editors SET group_ids = ? WHERE workspace_id = ? AND path = ?",
    params: [JSON.stringify(idsOf(r.group_ids).filter((g) => g !== id)), r.workspace_id, r.path],
  }));
}

export class FolderEditors {
  constructor(readonly database: Database, private readonly guides: GuideStore, private readonly auth: Pick<AuthService, "roleIn">) {}

  private get db() { return this.database.db; }
  private get t() { return this.database.t; }

  /** API-FOLDER-EDITORS-GET */
  async get(ws: unknown, folderIn: unknown): Promise<FolderEditorsView> {
    const { wsId, folder } = await this.locate(ws, folderIn);
    const limits = await this.limits(wsId);
    const own = limits.get(folder);
    const nearest = limitOf(limits, folder);
    return {
      folder,
      own: own ? await this.groups(own.groupIds) : null,
      effective: nearest ? await this.groups(nearest.groupIds) : null,
      from: nearest?.folder ?? null,
    };
  }

  /** API-FOLDER-EDITORS-SET: `groups` is a list of group ids (none: owners only), or null to remove the folder's limit. */
  async set(ws: unknown, folderIn: unknown, groups: unknown, user: string): Promise<FolderEditorsView> {
    const { wsId, folder } = await this.locate(ws, folderIn);
    if (groups === null) {
      await this.database.batch([{ sql: "DELETE FROM folder_editors WHERE workspace_id = ? AND path = ?", params: [wsId, `${folder}/`] }]);
      return this.get(ws, folder);
    }
    if (!Array.isArray(groups) || !groups.every((g): g is string => typeof g === "string")) {
      throw new HubError(400, "groups is a list of group ids, or null to remove the limit");
    }
    const ids = [...new Set(groups)];
    if ((await this.groups(ids)).length !== ids.length) throw new HubError(400, "one of the groups doesn't exist");
    await this.database.batch([{
      sql: "INSERT INTO folder_editors (workspace_id, path, group_ids, updated_by, updated_at) VALUES (?, ?, ?, ?, ?) " +
        "ON CONFLICT (workspace_id, path) DO UPDATE SET group_ids = excluded.group_ids, updated_by = excluded.updated_by, updated_at = excluded.updated_at",
      params: [wsId, `${folder}/`, JSON.stringify(ids), user, new Date().toISOString()],
    }]);
    return this.get(ws, folder);
  }

  /**
   * 403 when a limit closes guide page `path` to `who`; for a folder (moved or deleted), also when one closes the folder itself
   * or a folder in it. That they are an editor at all is the access check's (ACCESS).
   */
  async check(who: Principal, ws: string, path: string, kind: "page" | "folder" = "page"): Promise<void> {
    const closed = await this.closedTo(who, ws);
    const folders = [folderOf(path)];
    if (kind === "folder") {
      const limits = await this.limits(await this.workspaceId(ws));
      folders.push(path, ...[...limits.keys()].filter((f) => f.startsWith(`${path}/`)));
    }
    const limit = folders.map((f) => closed(f)).find((l) => l !== undefined);
    if (!limit) return;
    const names = (await this.groups(limit.groupIds)).map((g) => g.name).join(", ");
    throw new HubError(403, `only ${names ? `${names} and ` : ""}owners edit ${limit.folder}`);
  }

  /** UC-004/AC12: the limits of a moved folder, and of the folders in it, go with it (one transaction). */
  async movedFolder(ws: string, from: string, to: string): Promise<void> {
    const wsId = await this.workspaceId(ws);
    const paths = [...(await this.limits(wsId)).keys()].map((f) => `${f}/`);
    // Limits left at the new place by a folder removed on disk go first, as for audiences.
    const statements: Statement[] = paths.filter((p) => p.startsWith(`${to}/`))
      .map((p) => ({ sql: "DELETE FROM folder_editors WHERE workspace_id = ? AND path = ?", params: [wsId, p] }));
    for (const p of paths.filter((p) => p.startsWith(`${from}/`))) {
      statements.push({ sql: "UPDATE folder_editors SET path = ? WHERE workspace_id = ? AND path = ?", params: [`${to}${p.slice(from.length)}`, wsId, p] });
    }
    if (statements.length) await this.database.batch(statements);
  }

  /** API-GUIDE-TREE: `editable: false` on the folders and pages a limit closes to an editor; anyone else's role says it all. */
  async mark(who: Principal, ws: string, tree: GuideNode[]): Promise<GuideNode[]> {
    if ((await this.auth.roleIn(who, ws)) !== "editor") return tree;
    const closed = await this.closedTo(who, ws);
    const walk = (nodes: GuideNode[]): GuideNode[] => nodes.map((n): GuideNode => {
      const mark = closed(n.kind === "group" ? n.path : folderOf(n.path)) ? { editable: false as const } : {};
      return n.kind === "group" ? { ...n, ...mark, children: walk(n.children) } : { ...n, ...mark };
    });
    return walk(tree);
  }

  /** The limit that closes a folder to `who`, if any. Their role (a token's own) and their groups are read at each call. */
  private async closedTo(who: Principal, ws: string): Promise<(folder: string) => Limit | undefined> {
    const limits = await this.limits(await this.workspaceId(ws));
    if (!limits.size || (await this.auth.roleIn(who, ws)) === "owner") return () => undefined;
    const m = this.t.userGroupMembers;
    const mine = new Set((await this.db.select({ id: m.groupId }).from(m).where(eq(m.userId, who.user.id))).map((r) => r.id));
    return (folder) => {
      const limit = limitOf(limits, folder);
      return limit?.groupIds.some((id) => mine.has(id)) ? undefined : limit;
    };
  }

  private async limits(wsId: string): Promise<Limits> {
    const param = this.database.dialect === "postgres" ? "$1" : "?";
    const rows = await this.database.query<{ path: string; group_ids: string }>(`SELECT path, group_ids FROM folder_editors WHERE workspace_id = ${param}`, [wsId]);
    return new Map(rows.map((r) => {
      const folder = r.path.slice(0, -1);
      return [folder, { folder, groupIds: idsOf(r.group_ids) }];
    }));
  }

  /** The groups of `ids` that exist, by name. */
  private async groups(ids: string[]): Promise<EditorGroup[]> {
    if (!ids.length) return [];
    const g = this.t.userGroups;
    return this.db.select({ id: g.id, name: g.name }).from(g).where(inArray(g.id, ids)).orderBy(g.nameKey);
  }

  /** 404 when the workspace or the folder doesn't exist. */
  private async locate(ws: unknown, folderIn: unknown): Promise<{ wsId: string; folder: string }> {
    const folder = guidePath(folderIn);
    const wsId = await this.workspaceId(checkName("workspace", ws));
    // H14: kindOf refuses a folder a repository is attached at, or in, as it can't move; its editors can be limited.
    if (!hasFolder(await this.guides.tree(ws), folder)) await this.guides.kindOf(ws, folder, "folder");
    return { wsId, folder };
  }

  private async workspaceId(ws: string): Promise<string> {
    const w = this.t.workspaces;
    const [row] = await this.db.select({ id: w.id }).from(w).where(and(eq(w.name, ws), isNull(w.deletedAt)));
    if (!row) throw new HubError(404, `no workspace ${ws}`);
    return row.id;
  }
}
