// HubStore (US-H1.2): workspaces → collections → notebooks. A notebook is a `.json` file under
// $HUB_DATA_DIR/<workspace>/<collection>/, written byte for byte as received; the database keeps its metadata.
import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { and, asc, eq, isNotNull, isNull, like, lt, type SQL } from "drizzle-orm";
import { editBeepostData, itemIdOf, notebookItem, notebookSchema, resolveFlowRefs, type BeeItem, type FlowRef, type NotebookFile, type NotebookKind } from "@beepost-hub/format";
import type { Database } from "../db";
import { cleanEnv, envProfiles, envVariables, infoOf, markSecret, MAX_SECRET_BYTES, refKey, refLabel, sameRef, secretRefs, type SecretInfo, type SecretRef, type SecretValue } from "../secrets/env";
import type { SecretService } from "../secrets/service";
import { HubError } from "./errors";
import { exists, Locks, readIfExists, versionOf, writeAtomic } from "./files";
import { checkName, GUIDES_DIR, inside, isName, notebookPath, SOURCES_DIR, TRASH_DIR } from "./paths";
import { dropThreads, orphanThreads, reopenThreads } from "./threads";

export interface WorkspaceInfo { name: string; createdAt: string }
export interface CollectionInfo { workspace: string; name: string; createdAt: string }
export interface NotebookMeta { id: string; file: string; kind: NotebookKind; name: string; version: string }
/** What an import or a save answers; an env also says how many secret values left the file (US-H1.4/AC3). */
export interface NotebookWrite extends NotebookMeta { secretsMoved?: number }
/** A collection's notebook as API-NOTEBOOK-LIST shows it (US-H1.6/AC2): updatedBy is who imported or saved it last. */
export interface NotebookListed extends NotebookMeta { updatedAt: string; updatedBy: { email: string; name: string } | null }
export interface NotebookRead extends NotebookMeta {
  notebook: NotebookFile;
  /** A flow's steps that name another notebook, and the ones no notebook of the collection has (AC7). */
  refs?: { resolved: FlowRef[]; missing: FlowRef[] };
}

/**
 * US-H3.2: a trashed item as API-TRASH-LIST shows it; `workspace` is its workspace's name. US-H4.6: a notebook's or
 * guide's `name` is its path, and it also has `path`, `deletedBy` and (a notebook) `collection`.
 */
export interface TrashItem {
  id: string;
  kind: "workspace" | "collection" | "notebook" | "guide";
  name: string;
  workspace: string;
  deletedAt: string;
  purgeAt: string;
  path?: string;
  collection?: string;
  deletedBy?: { email: string; name: string } | null;
}
/** The item, the ids of its workspace (whose members may restore or purge it) and collection, and whether it is an env notebook. */
export interface TrashEntry extends TrashItem { workspaceId: string; collectionId?: string; env?: boolean }
export const publicItem = ({ workspaceId: _ws, collectionId: _col, env: _env, ...item }: TrashEntry): TrashItem => item;

/** US-H3.5 (API-ENV-LIST): an env notebook as the workspace's env screen shows it; never a value. */
export interface EnvListed {
  collection: string;
  file: string;
  name: string;
  profiles: { id: string; name: string }[];
  vars: { name: string; profile?: string; secret: boolean; set: boolean }[];
  /** AC4: stored secrets whose variable the file no longer has. */
  stale: SecretInfo[];
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** A trashed row's name: `~` is never in a valid name, so it frees the old name and no lookup by name finds it. */
export const freedName = (id: string) => `~${id}`;
/** US-H4.6: a trashed notebook's file in its folder of the trash. */
const TRASHED_NOTEBOOK = "notebook.json";

/** US-H6.3/AC4: the comment threads on notebook `id`. */
const onNotebook = (id: string): [string, unknown[]] => ["target_kind = 'notebook' AND target_key = ?", [id]];
/** US-H6.3/AC4: those on collection `id`'s pages: its API Reference, and its notebooks but the ones trashed on their own. */
const inCollection = (id: string): [string, unknown[]] => [
  `(target_kind = 'notebook' AND target_key IN (SELECT id FROM notebooks WHERE collection_id = ? AND path NOT LIKE '~%'))
    OR (target_kind = 'apiref' AND (target_key = ? OR target_key LIKE ?))`,
  [id, id, `${id}/%`],
];

const now = () => new Date().toISOString();
const meta = (file: string, nb: NotebookFile, version: string): NotebookMeta => ({ id: itemIdOf(file), file, kind: nb.kind, name: nb.name, version });

/** US-H1.5: an env's beepost cell data with the secret values the store holds put back — for the runner only. */
function withSecrets(nb: NotebookFile, values: Map<string, string>): Record<string, unknown> {
  const data = structuredClone(nb.cells.find((c) => c.kind === "beepost")?.data ?? {}) as Record<string, unknown>;
  const put = (vars: unknown, profile: string) => {
    if (!Array.isArray(vars)) return;
    for (const v of vars as (Record<string, unknown> | null)[]) {
      const value = v && typeof v.key === "string" ? values.get(refKey({ profile, name: v.key })) : undefined;
      if (v && value !== undefined) v.value = value;
    }
  };
  put(data.vars, "");
  if (Array.isArray(data.profiles)) for (const p of data.profiles as (Record<string, unknown> | null)[]) if (p) put(p.vars, String(p.id ?? ""));
  return data;
}

/** The tag an If-Match header names: `"<sha>"`, `W/"<sha>"` or the bare sha. */
export const tagOf = (header?: string): string | undefined => header?.trim().replace(/^W\//, "").replace(/^"(.*)"$/, "$1") || undefined;

async function folders(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  return entries.filter((e) => e.isDirectory() && isName(e.name)).map((e) => e.name).sort();
}

/** The `.json` files under `root`, as `/`-separated relative paths; hidden files and folders (temp files) skipped. */
async function jsonFiles(root: string, prefix = ""): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(join(root, prefix), { withFileTypes: true })) {
    if (e.name.startsWith(".")) continue;
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...(await jsonFiles(root, rel)));
    else if (e.isFile() && e.name.endsWith(".json")) out.push(rel);
  }
  return out.sort();
}

/** 409 for a collection named as a folder the workspace keeps for itself: its guides (US-H2.1) and its repositories (H14.2). */
function checkNotReserved(name: string, extra?: Record<string, unknown>): void {
  const dir = name.toLowerCase();
  if (dir !== GUIDES_DIR && dir !== SOURCES_DIR) return;
  throw new HubError(409, `${dir} is the folder of the workspace's ${dir === GUIDES_DIR ? "guides" : "repositories"}: pick another collection name`, extra);
}

export class HubStore {
  private readonly locks = new Locks();
  /** US-H11.2: a workspace was deleted for good: its spec repositories' clones go too (set by app.ts). */
  workspacePurged?: () => Promise<void>;

  /** trashDays: US-H3.2 HUB_TRASH_DAYS, how long a trashed item can be restored. */
  constructor(readonly database: Database, readonly dataDir: string, readonly maxBytes: number, readonly secrets: SecretService, readonly trashDays = 30) {}

  private get db() { return this.database.db; }
  private get t() { return this.database.t; }

  // Workspaces and collections (AC1)

  async createWorkspace(name: unknown): Promise<WorkspaceInfo> {
    const ws = checkName("workspace", name);
    return this.locks.run(`workspace:${ws}`, async () => {
      if (await this.workspaceRow(ws)) throw new HubError(409, `workspace ${ws} already exists`);
      await mkdir(join(this.dataDir, ws), { recursive: true });
      const row = await this.addWorkspace(ws);
      return { name: row.name, createdAt: row.createdAt };
    });
  }

  async listWorkspaces(): Promise<WorkspaceInfo[]> {
    const rows = await this.db.select().from(this.t.workspaces).where(isNull(this.t.workspaces.deletedAt)).orderBy(asc(this.t.workspaces.name));
    return rows.map((r) => ({ name: r.name, createdAt: r.createdAt }));
  }

  async createCollection(wsName: unknown, name: unknown): Promise<CollectionInfo> {
    const ws = await this.workspace(wsName);
    const col = checkName("collection", name);
    checkNotReserved(col);
    return this.locks.run(`collection:${ws.id}/${col}`, async () => {
      if (await this.collectionRow(ws.id, col)) throw new HubError(409, `collection ${ws.name}/${col} already exists`);
      await mkdir(join(this.dataDir, ws.name, col), { recursive: true });
      const row = await this.addCollection(ws.id, col);
      return { workspace: ws.name, name: row.name, createdAt: row.createdAt };
    });
  }

  async listCollections(wsName: unknown): Promise<CollectionInfo[]> {
    const ws = await this.workspace(wsName);
    const rows = await this.db.select().from(this.t.collections)
      .where(and(eq(this.t.collections.workspaceId, ws.id), isNull(this.t.collections.deletedAt)))
      .orderBy(asc(this.t.collections.name));
    return rows.map((r) => ({ workspace: ws.name, name: r.name, createdAt: r.createdAt }));
  }

  /** US-H2.2: the collection's folder, where its OpenAPI document and sync record live; 404 when there is no collection. */
  async collectionDir(ws: unknown, col: unknown): Promise<string> {
    return (await this.collection(ws, col)).dir;
  }

  /**
   * US-H3.1/AC1, AC2 (API-WORKSPACE-UPDATE): the folder moves first, then the row; when the row can't be written the
   * folder moves back. A name that is taken (in the database or on disk) answers 409 and changes nothing. Everything
   * else (collections, notebooks, secrets, members, tokens) points at the workspace's id, so it stays attached.
   */
  async renameWorkspace(wsName: unknown, name: unknown): Promise<WorkspaceInfo & { from: string }> {
    const ws = await this.workspace(wsName);
    const next = checkName("workspace", name);
    const out = { name: next, createdAt: ws.createdAt, from: ws.name };
    if (next === ws.name) return out;
    return this.lockedBoth(`workspace:${ws.name}`, `workspace:${next}`, async () => {
      const current = await this.workspaceRow(ws.name);
      if (current?.id !== ws.id) throw new HubError(404, `no workspace ${ws.name}`);
      if (await this.workspaceRow(next)) throw new HubError(409, `workspace ${next} already exists`);
      await this.moveDir(join(this.dataDir, ws.name), join(this.dataDir, next), `workspace ${next}`, async () => {
        await this.db.update(this.t.workspaces).set({ name: next }).where(eq(this.t.workspaces.id, ws.id));
      });
      return out;
    });
  }

  /**
   * US-H3.1/AC3 (API-COLLECTION-UPDATE): as renameWorkspace, for one collection; its notebooks, env secrets and OpenAPI
   * sync record (a file in its folder) move with it.
   */
  async renameCollection(wsName: unknown, colName: unknown, name: unknown): Promise<CollectionInfo & { from: string }> {
    const ws = await this.workspace(wsName);
    const col = checkName("collection", colName);
    const next = checkName("collection", name);
    const row = await this.collectionRow(ws.id, col);
    if (!row) throw new HubError(404, `no collection ${ws.name}/${col}`);
    const out = { workspace: ws.name, name: next, createdAt: row.createdAt, from: col };
    if (next === col) return out;
    checkNotReserved(next);
    return this.lockedBoth(`collection:${ws.id}/${col}`, `collection:${ws.id}/${next}`, async () => {
      const current = await this.collectionRow(ws.id, col);
      if (current?.id !== row.id) throw new HubError(404, `no collection ${ws.name}/${col}`);
      if (await this.collectionRow(ws.id, next)) throw new HubError(409, `collection ${ws.name}/${next} already exists`);
      await this.moveDir(join(this.dataDir, ws.name, col), join(this.dataDir, ws.name, next), `collection ${ws.name}/${next}`, async () => {
        await this.db.update(this.t.collections).set({ name: next }).where(eq(this.t.collections.id, row.id));
      });
      return out;
    });
  }

  // Trash (US-H3.2)

  /**
   * AC1 (API-WORKSPACE-DELETE): the folder moves to .trash/<id>, then the row is marked deleted and its name freed; when
   * the row can't be written the folder moves back. Its rows (collections, notebooks, secrets, members) stay as they are.
   */
  async trashWorkspace(wsName: unknown): Promise<TrashEntry> {
    const ws = await this.workspace(wsName);
    return this.locks.run(`workspace:${ws.name}`, async () => {
      const current = await this.workspaceRow(ws.name);
      if (current?.id !== ws.id) throw new HubError(404, `no workspace ${ws.name}`);
      const deletedAt = now();
      await mkdir(join(this.dataDir, TRASH_DIR), { recursive: true });
      await this.moveDir(join(this.dataDir, ws.name), this.trashDir(ws.id), `the trash of ${ws.name}`, async () => {
        await this.db.update(this.t.workspaces).set({ name: freedName(ws.id), trashedName: ws.name, deletedAt }).where(eq(this.t.workspaces.id, ws.id));
      });
      return this.entry({ id: ws.id, kind: "workspace", name: ws.name, workspace: ws.name, workspaceId: ws.id, deletedAt });
    });
  }

  /** AC1 (API-COLLECTION-DELETE): as trashWorkspace, for one collection. */
  async trashCollection(wsName: unknown, colName: unknown): Promise<TrashEntry> {
    const ws = await this.workspace(wsName);
    const col = checkName("collection", colName);
    const row = await this.collectionRow(ws.id, col);
    if (!row) throw new HubError(404, `no collection ${ws.name}/${col}`);
    return this.locks.run(`collection:${ws.id}/${col}`, async () => {
      const current = await this.collectionRow(ws.id, col);
      if (current?.id !== row.id) throw new HubError(404, `no collection ${ws.name}/${col}`);
      const deletedAt = now();
      await mkdir(join(this.dataDir, TRASH_DIR), { recursive: true });
      await this.moveDir(join(this.dataDir, ws.name, col), this.trashDir(row.id), `the trash of ${ws.name}/${col}`, async () => {
        await this.database.batch([
          { sql: "UPDATE collections SET name = ?, trashed_name = ?, deleted_at = ? WHERE id = ?", params: [freedName(row.id), col, deletedAt, row.id] },
          orphanThreads(...inCollection(row.id)),
        ]);
      });
      return this.entry({ id: row.id, kind: "collection", name: col, workspace: ws.name, workspaceId: ws.id, deletedAt });
    });
  }

  /**
   * US-H4.6/AC1, AC2 (API-NOTEBOOK-DELETE, delete_notebook): the file moves to .trash/<id>, then its row's path becomes
   * `~<id>`: the path is free, and the row keeps the notebook's secrets. With `ifMatch`, only when that is the current
   * version (409 otherwise, nothing moved). When the rows can't be written the file moves back.
   */
  async trashNotebook(ws: unknown, col: unknown, file: unknown, opts: { ifMatch?: string; user?: string } = {}): Promise<TrashEntry> {
    const at = await this.target(ws, col, file);
    return this.locks.run(at.abs, async () => {
      const current = await readIfExists(at.abs);
      const row = await this.notebookRow(at.collectionId, at.rel);
      if (!current && (!row || opts.ifMatch !== undefined)) throw new HubError(404, `no notebook ${at.rel}`);
      if (current && opts.ifMatch !== undefined) {
        const version = versionOf(current);
        if (version !== tagOf(opts.ifMatch)) throw new HubError(409, `${at.rel} has changed since version ${tagOf(opts.ifMatch) ?? "(none)"}`, { version });
      }
      const id = row?.id ?? randomUUID();
      const kept = join(this.trashDir(id), TRASHED_NOTEBOOK);
      await mkdir(this.trashDir(id), { recursive: true });
      if (current) await rename(at.abs, kept);
      try {
        await this.database.batch([
          {
            sql: "INSERT INTO trash_items (id, workspace_id, collection_id, kind, path, deleted_by, deleted_at) VALUES (?, ?, ?, 'notebook', ?, ?, ?)",
            params: [id, at.workspaceId, at.collectionId, at.rel, opts.user ?? null, now()],
          },
          { sql: "UPDATE notebooks SET path = ? WHERE id = ?", params: [freedName(id), id] },
          orphanThreads(...onNotebook(id)),
        ]);
      } catch (e) {
        if (current) await rename(kept, at.abs);
        throw e;
      }
      return (await this.trashEntry(id))!;
    });
  }

  /**
   * AC3: every trashed workspace, the trashed collections of live workspaces, and (US-H4.6) the trashed notebooks and
   * guides of live workspaces and collections, newest first (the route filters).
   */
  async listTrash(): Promise<TrashEntry[]> {
    const w = this.t.workspaces;
    const c = this.t.collections;
    const out = (await this.db.select().from(w).where(isNotNull(w.deletedAt))).map((r) => this.workspaceEntry(r));
    const cols = await this.db.select({ id: c.id, name: c.trashedName, deletedAt: c.deletedAt, workspaceId: w.id, workspace: w.name })
      .from(c).innerJoin(w, eq(w.id, c.workspaceId))
      .where(and(isNotNull(c.deletedAt), isNull(w.deletedAt)));
    for (const r of cols) {
      out.push(this.entry({ id: r.id, kind: "collection", name: r.name ?? r.id, workspace: r.workspace, workspaceId: r.workspaceId, deletedAt: r.deletedAt ?? "" }));
    }
    out.push(...(await this.trashedItems(and(isNull(w.deletedAt), isNull(c.deletedAt)))));
    return out.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  }

  /** One trashed item by id; undefined when there is none. */
  async trashEntry(id: string): Promise<TrashEntry | undefined> {
    const w = this.t.workspaces;
    const c = this.t.collections;
    const [ws] = await this.db.select().from(w).where(and(eq(w.id, id), isNotNull(w.deletedAt)));
    if (ws) return this.workspaceEntry(ws);
    const [col] = await this.db.select({ id: c.id, name: c.trashedName, deletedAt: c.deletedAt, workspaceId: w.id, workspace: w.name, workspaceWas: w.trashedName })
      .from(c).innerJoin(w, eq(w.id, c.workspaceId))
      .where(and(eq(c.id, id), isNotNull(c.deletedAt)));
    if (col) {
      return this.entry({
        id: col.id, kind: "collection", name: col.name ?? col.id, workspace: col.workspaceWas ?? col.workspace, workspaceId: col.workspaceId, deletedAt: col.deletedAt ?? "",
      });
    }
    return (await this.trashedItems(eq(this.t.trashItems.id, id)))[0];
  }

  /**
   * AC4 (API-TRASH-RESTORE): the folder moves back and the row is live again, under its old name or `name`; a taken name
   * answers 409 with `name`, and nothing changes. A collection whose workspace is in the trash waits for it (409).
   * US-H4.6/AC3: a notebook or guide goes back to its path, or to `name` as its new path; `guide` puts a guide back.
   */
  async restoreTrash(id: string, name: unknown, guide: (e: TrashEntry, path?: unknown) => Promise<TrashEntry>): Promise<TrashEntry> {
    return this.locks.run(`trash:${id}`, async () => {
      const e = await this.trashEntry(id);
      if (!e) throw new HubError(404, `no trashed item ${id}`);
      const other = name === null || name === "" ? undefined : name;
      if (e.kind === "notebook" || e.kind === "guide") {
        // By id: another workspace may have taken the name of one that is in the trash.
        const { name: workspace } = await this.liveWorkspace(e);
        return e.kind === "guide" ? guide({ ...e, workspace }, other) : this.restoreNotebook({ ...e, workspace }, other);
      }
      const next = other === undefined ? e.name : checkName(e.kind, other);
      const taken = (what: string) => new HubError(409, `${what} already exists: restore it under another name`, { name: next });
      if (e.kind === "workspace") {
        return this.locks.run(`workspace:${next}`, async () => {
          if ((await this.workspaceRow(next)) || (await exists(join(this.dataDir, next)))) throw taken(`workspace ${next}`);
          await this.moveDir(this.trashDir(id), join(this.dataDir, next), `workspace ${next}`, async () => {
            await this.db.update(this.t.workspaces).set({ name: next, trashedName: null, deletedAt: null }).where(eq(this.t.workspaces.id, id));
          });
          return { ...e, name: next, workspace: next };
        });
      }
      const ws = await this.liveWorkspace(e);
      checkNotReserved(next, { name: next });
      return this.locks.run(`collection:${ws.id}/${next}`, async () => {
        if ((await this.collectionRow(ws.id, next)) || (await exists(join(this.dataDir, ws.name, next)))) throw taken(`collection ${ws.name}/${next}`);
        await this.moveDir(this.trashDir(id), join(this.dataDir, ws.name, next), `collection ${ws.name}/${next}`, async () => {
          await this.database.batch([
            { sql: "UPDATE collections SET name = ?, trashed_name = NULL, deleted_at = NULL WHERE id = ?", params: [next, id] },
            reopenThreads(...inCollection(id)),
          ]);
        });
        return { ...e, name: next, workspace: ws.name };
      });
    });
  }

  /** AC5 (API-TRASH-PURGE): the item's rows and secrets go in one transaction, then its folder. */
  async purgeTrash(id: string): Promise<void> {
    await this.locks.run(`trash:${id}`, async () => {
      const e = await this.trashEntry(id);
      if (!e) throw new HubError(404, `no trashed item ${id}`);
      await this.purge(e);
    });
  }

  /** AC5: purges what has been in the trash longer than trashDays at `at` (start-up and the daily job); how many went. */
  async purgeExpired(at = Date.now()): Promise<number> {
    const cutoff = new Date(at - this.trashDays * DAY_MS).toISOString();
    const w = this.t.workspaces;
    const c = this.t.collections;
    let purged = 0;
    // Workspaces first: purging one takes its trashed collections with it.
    for (const r of await this.db.select({ id: w.id }).from(w).where(and(isNotNull(w.deletedAt), lt(w.deletedAt, cutoff)))) {
      await this.locks.run(`trash:${r.id}`, () => this.purgeWorkspace(r.id));
      purged++;
    }
    for (const r of await this.db.select({ id: c.id }).from(c).where(and(isNotNull(c.deletedAt), lt(c.deletedAt, cutoff)))) {
      await this.locks.run(`trash:${r.id}`, () => this.purgeCollection(r.id));
      purged++;
    }
    // US-H4.6/AC4: then the notebooks and guides deleted on their own.
    const i = this.t.trashItems;
    for (const r of await this.db.select({ id: i.id }).from(i).where(lt(i.deletedAt, cutoff))) {
      await this.locks.run(`trash:${r.id}`, () => this.purgeItem(r.id));
      purged++;
    }
    return purged;
  }

  // Notebooks

  /** US-H1.6/AC2 (API-NOTEBOOK-LIST): the collection's notebooks from the metadata, with who imported or saved each last. */
  async listNotebooks(wsName: unknown, colName: unknown): Promise<NotebookListed[]> {
    const c = await this.collection(wsName, colName);
    const n = this.t.notebooks;
    const u = this.t.users;
    const rows = await this.db
      .select({ path: n.path, kind: n.kind, name: n.name, sha: n.sha, updatedAt: n.updatedAt, email: u.email, userName: u.name })
      .from(n)
      .leftJoin(u, eq(u.id, n.updatedBy))
      // US-H4.6/AC4: not the trashed ones (path `~<id>`). Readers that open each row's file skip those: no file has that name.
      .where(and(eq(n.collectionId, c.id), like(n.path, "%.json")))
      .orderBy(asc(n.path));
    return rows.map((r) => ({
      id: itemIdOf(r.path),
      file: r.path,
      kind: r.kind as NotebookKind,
      name: r.name,
      version: r.sha,
      updatedAt: r.updatedAt,
      updatedBy: r.email ? { email: r.email, name: r.userName ?? "" } : null,
    }));
  }

  /**
   * AC2, AC3: validated with packages/format, then written unchanged, except an env's secret values: they go to the
   * secret store and the file keeps them empty (US-H1.4/AC3). Nothing is written when it is invalid.
   */
  async importNotebook(ws: unknown, col: unknown, file: unknown, bytes: Buffer, user?: string): Promise<NotebookWrite> {
    const at = await this.target(ws, col, file);
    const nb = this.parse(bytes);
    const out = this.kept(bytes, nb);
    return this.locks.run(at.abs, async () => {
      if ((await exists(at.abs)) || (await this.notebookRow(at.collectionId, at.rel))) {
        throw new HubError(409, `${at.rel} already exists: save it with its version instead`);
      }
      await writeAtomic(at.abs, out.bytes);
      const version = versionOf(out.bytes);
      const id = await this.putRow(at.collectionId, at.rel, nb, version, user);
      await this.secrets.put(id, out.moved, user);
      return this.written(at.rel, nb, version, out.moved.length);
    });
  }

  /** AC4: the file's bytes as they are on disk; an env's secret values always empty (US-H1.4/AC2, AC4). */
  async exportNotebook(ws: unknown, col: unknown, file: unknown): Promise<{ file: string; bytes: Buffer; version: string }> {
    const at = await this.target(ws, col, file);
    const bytes = await readIfExists(at.abs);
    if (!bytes) throw new HubError(404, `no notebook ${at.rel}`);
    return { file: at.rel, bytes: this.shown(bytes), version: versionOf(bytes) };
  }

  /** AC6, AC7: the parsed notebook, its id and version; a flow also gets the references no notebook has. */
  async getNotebook(ws: unknown, col: unknown, file: unknown): Promise<NotebookRead> {
    const at = await this.target(ws, col, file);
    const bytes = await readIfExists(at.abs);
    if (!bytes) throw new HubError(404, `no notebook ${at.rel}`);
    // US-H1.4/AC4, AC5: no read returns a secret value, whatever the caller's role.
    const nb = this.parse(this.shown(bytes));
    const out: NotebookRead = { ...meta(at.rel, nb, versionOf(bytes)), notebook: nb };
    if (nb.kind === "flow") {
      const rows = await this.db.select({ path: this.t.notebooks.path }).from(this.t.notebooks)
        .where(eq(this.t.notebooks.collectionId, at.collectionId));
      const flow = nb.cells.find((c) => c.kind === "beepost")?.data;
      const { resolved, missing } = resolveFlowRefs(flow, rows.map((r) => ({ id: itemIdOf(r.path) })));
      out.refs = { resolved: resolved.map(({ node, ref }) => ({ node, ref })), missing };
    }
    return out;
  }

  /** AC5: written only when `ifMatch` is the current version; else 409 and the file is left as it is. */
  async saveNotebook(ws: unknown, col: unknown, file: unknown, bytes: Buffer, ifMatch: string | undefined, user?: string): Promise<NotebookWrite> {
    const at = await this.target(ws, col, file);
    const expected = tagOf(ifMatch);
    if (!expected) throw new HubError(428, "send If-Match with the notebook's version");
    const nb = this.parse(bytes);
    // US-H1.4: as on import, an env's secret values go to the secret store, not into the file.
    const out = this.kept(bytes, nb);
    return this.locks.run(at.abs, async () => {
      const current = await readIfExists(at.abs);
      if (!current) throw new HubError(404, `no notebook ${at.rel}`);
      const version = versionOf(current);
      if (version !== expected) {
        throw new HubError(409, `${at.rel} has changed since version ${expected}`, { version });
      }
      await writeAtomic(at.abs, out.bytes);
      const next = versionOf(out.bytes);
      const id = await this.putRow(at.collectionId, at.rel, nb, next, user);
      await this.secrets.put(id, out.moved, user);
      return this.written(at.rel, nb, next, out.moved.length);
    });
  }

  /**
   * AC7: the file and its row go for good (an OpenAPI re-sync, US-H2.2); flows that named it report it missing. Its comment
   * threads are kept, orphaned (US-H6.3).
   */
  async deleteNotebook(ws: unknown, col: unknown, file: unknown): Promise<void> {
    const at = await this.target(ws, col, file);
    await this.locks.run(at.abs, async () => {
      const onDisk = await exists(at.abs);
      const row = await this.notebookRow(at.collectionId, at.rel);
      if (!onDisk && !row) throw new HubError(404, `no notebook ${at.rel}`);
      if (onDisk) await rm(at.abs);
      if (row) await this.database.batch([orphanThreads(...onNotebook(row.id)), { sql: "DELETE FROM notebooks WHERE id = ?", params: [row.id] }]);
    });
  }

  // Env secrets (US-H1.4)

  /** AC1, AC2: the value goes to the secret store, sealed; the file keeps the variable with value "" and secret: true. */
  async setSecret(ws: unknown, col: unknown, file: unknown, ref: SecretRef, value: string, user?: string): Promise<SecretInfo & { version: string }> {
    if (Buffer.byteLength(value) > MAX_SECRET_BYTES) throw new HubError(413, `a secret value is at most ${MAX_SECRET_BYTES} bytes`);
    const at = await this.target(ws, col, file);
    return this.locks.run(at.abs, async () => {
      const { bytes, nb } = await this.readEnv(at);
      const text = bytes.toString("utf8");
      const marked = editBeepostData(text, (d) => markSecret(d, ref));
      // A name marked secret is emptied everywhere (envForFile): the values it has elsewhere move to the store too.
      const clean = cleanEnv(marked, this.parse(Buffer.from(marked)));
      const next = clean ? clean.text : marked;
      const out = next === text ? bytes : Buffer.from(next);
      if (out !== bytes) await writeAtomic(at.abs, out);
      const version = versionOf(out);
      const id = await this.putRow(at.collectionId, at.rel, nb, version, user);
      await this.secrets.put(id, [...(clean?.moved ?? []).filter((m) => !sameRef(m, ref)), { ...ref, value }], user);
      return { ...infoOf(ref, true), version };
    });
  }

  /** AC4: the env's secret variables and whether each has a value; never a value. */
  async listSecrets(ws: unknown, col: unknown, file: unknown): Promise<SecretInfo[]> {
    const at = await this.target(ws, col, file);
    const { nb } = await this.readEnv(at);
    const row = await this.notebookRow(at.collectionId, at.rel);
    const stored = new Set((row ? await this.secrets.refs(row.id) : []).map(refKey));
    return secretRefs(nb).map((r) => infoOf(r, stored.has(refKey(r))));
  }

  /** AC5: a secret's value (the route logs who asked); 404 when none is stored. */
  async revealSecret(ws: unknown, col: unknown, file: unknown, ref: SecretRef): Promise<string> {
    const at = await this.target(ws, col, file);
    await this.readEnv(at);
    const row = await this.notebookRow(at.collectionId, at.rel);
    const value = row ? await this.secrets.reveal(row.id, ref) : undefined;
    if (value === undefined) throw new HubError(404, `no secret ${refLabel(ref)} in ${at.rel}`);
    return value;
  }

  /**
   * US-H1.5 (API-RUN-START): what the runner gets — the notebook, the collection's request notebooks a flow's steps
   * name (by their ids, repo:<file>), and the environment's data with its secret values put back from the secret
   * store. Only the runner sees the values; the result it answers has them masked (AC7).
   */
  async runInputs(ws: unknown, col: unknown, file: unknown, envFile?: string): Promise<{ target: BeeItem; items: BeeItem[]; env?: Record<string, unknown> }> {
    const at = await this.target(ws, col, file);
    const bytes = await readIfExists(at.abs);
    if (!bytes) throw new HubError(404, `no notebook ${at.rel}`);
    const nb = this.parse(bytes);
    if (nb.kind === "env") throw new HubError(422, `${at.rel} is an environment: run a request or a flow`);
    const target = notebookItem(nb, itemIdOf(at.rel));
    const items: BeeItem[] = [target];
    if (nb.kind === "flow") {
      const c = await this.collection(ws, col);
      const rows = await this.db.select({ path: this.t.notebooks.path, kind: this.t.notebooks.kind }).from(this.t.notebooks)
        .where(eq(this.t.notebooks.collectionId, at.collectionId));
      for (const r of rows) {
        if (r.kind !== "request") continue;
        const b = await readIfExists(inside(c.dir, r.path));
        try {
          if (b) items.push(notebookItem(this.parse(b), itemIdOf(r.path)));
        } catch {
          // not readable now: a step naming it says its request is gone
        }
      }
    }
    if (!envFile) return { target, items };
    const e = await this.target(ws, col, envFile);
    const { nb: envNb } = await this.readEnv(e);
    const row = await this.notebookRow(e.collectionId, e.rel);
    const values = new Map<string, string>();
    if (row) {
      for (const ref of secretRefs(envNb)) {
        const value = await this.secrets.reveal(row.id, ref);
        if (value !== undefined) values.set(refKey(ref), value);
      }
    }
    return { target, items, env: withSecrets(envNb, values) };
  }

  // Env screen and workspace variables (US-H3.5, US-H3.6)

  /**
   * US-H3.5/AC1, AC4 (API-ENV-LIST): every env notebook of the workspace's live collections, its profiles and variables
   * (name, secret or plain, set or not) and the stored secrets its file no longer names; never a value.
   */
  async envList(wsName: unknown): Promise<EnvListed[]> {
    const ws = await this.workspace(wsName);
    const c = this.t.collections;
    const n = this.t.notebooks;
    const rows = await this.db.select({ id: n.id, path: n.path, col: c.name }).from(n)
      .innerJoin(c, eq(c.id, n.collectionId))
      .where(and(eq(c.workspaceId, ws.id), isNull(c.deletedAt), eq(n.kind, "env")))
      .orderBy(asc(c.name), asc(n.path));
    const out: EnvListed[] = [];
    for (const r of rows) {
      const bytes = await readIfExists(inside(join(this.dataDir, ws.name, r.col), r.path));
      if (!bytes) continue;
      let nb: NotebookFile;
      try {
        nb = this.parse(bytes);
      } catch {
        continue; // not readable now: the env screen skips it
      }
      if (nb.kind !== "env") continue;
      const stored = await this.secrets.refs(r.id);
      const has = new Set(stored.map(refKey));
      const named = new Set(secretRefs(nb).map(refKey));
      out.push({
        collection: r.col,
        file: r.path,
        name: nb.name,
        profiles: envProfiles(nb),
        vars: envVariables(nb).map((v) => ({
          name: v.name, ...(v.profile ? { profile: v.profile } : {}), secret: v.secret, set: v.secret ? has.has(refKey(v)) : v.plainSet,
        })),
        stale: stored.filter((s) => !named.has(refKey(s))).map((s) => infoOf(s, true)),
      });
    }
    return out;
  }

  /** US-H3.5/AC2, AC4 (API-SECRET-DELETE): one stored value goes; the file keeps `secret: true` and "". 404 when none is stored. */
  async deleteSecret(ws: unknown, col: unknown, file: unknown, ref: SecretRef): Promise<void> {
    const at = await this.target(ws, col, file);
    await this.locks.run(at.abs, async () => {
      const row = await this.notebookRow(at.collectionId, at.rel);
      if (!row || !(await this.secrets.remove(row.id, ref))) throw new HubError(404, `no secret ${refLabel(ref)} in ${at.rel}`);
    });
  }

  /** US-H3.6, US-H3.8: a live workspace's id; 404 as any lookup by name. */
  async workspaceId(ws: unknown): Promise<string> {
    return (await this.workspace(ws)).id;
  }

  /** US-H3.6/AC3, AC4: the workspace's shared variables for a run, secret values opened (only the runner sees them). */
  async sharedEnv(ws: unknown): Promise<{ env: Record<string, string>; secrets: string[] }> {
    return this.secrets.sharedScope(await this.workspaceId(ws));
  }

  /**
   * On start-up: adds the workspaces, collections and notebook files found under the data folder that the
   * database doesn't have yet, so a folder of Melaio `.json` files can be dropped in. Invalid files are skipped.
   */
  async scan(warn: (message: string) => void = () => {}): Promise<number> {
    await mkdir(this.dataDir, { recursive: true });
    let added = 0;
    for (const wsName of await folders(this.dataDir)) {
      const ws = (await this.workspaceRow(wsName)) ?? (await this.addWorkspace(wsName));
      for (const colName of await folders(join(this.dataDir, wsName))) {
        if (colName === GUIDES_DIR) continue; // US-H2.1: the workspace's guides, not a collection
        const found = await this.collectionRow(ws.id, colName);
        // H14.2: the clones of its repositories, unless it is a collection from before the name was kept for them.
        if (colName === SOURCES_DIR && !found) continue;
        const col = found ?? (await this.addCollection(ws.id, colName));
        const dir = join(this.dataDir, wsName, colName);
        const known = new Set((await this.db.select({ path: this.t.notebooks.path }).from(this.t.notebooks)
          .where(eq(this.t.notebooks.collectionId, col.id))).map((r) => r.path));
        for (const rel of await jsonFiles(dir)) {
          if (known.has(rel)) continue;
          if (rel === "openapi.json") continue; // US-H2.2/AC6: the collection's OpenAPI document, not a notebook
          const bytes = await readFile(join(dir, ...rel.split("/")));
          try {
            await this.putRow(col.id, rel, this.parse(bytes), versionOf(bytes));
            added++;
          } catch (e) {
            warn(`skipped ${wsName}/${colName}/${rel}: ${e instanceof Error ? e.message : String(e)}`);
          }
        }
      }
    }
    return added;
  }

  // Helpers

  /** AC3: the notebook as packages/format reads it; 422 with its message when it isn't one. */
  private parse(bytes: Buffer): NotebookFile {
    if (bytes.length > this.maxBytes) throw new HubError(413, `a notebook file is at most ${this.maxBytes} bytes`);
    let value: unknown;
    try {
      value = JSON.parse(bytes.toString("utf8"));
    } catch (e) {
      throw new HubError(422, `not JSON: ${e instanceof Error ? e.message : String(e)}`);
    }
    const parsed = notebookSchema.safeParse(value);
    if (!parsed.success) throw new HubError(422, parsed.error.issues[0]?.message ?? "not a Melaio notebook");
    return parsed.data;
  }

  /** US-H1.4/AC3: the bytes to write (an env's secret values emptied, as envForFile writes them) and the values taken out. */
  private kept(bytes: Buffer, nb: NotebookFile): { bytes: Buffer; moved: SecretValue[] } {
    const clean = cleanEnv(bytes.toString("utf8"), nb);
    return { bytes: clean ? Buffer.from(clean.text) : bytes, moved: clean?.moved ?? [] };
  }

  /** US-H1.4/AC4, AC5: a file as reads show it, an env's secret values emptied, even in a file dropped into the folder. */
  private shown(bytes: Buffer): Buffer {
    let nb: NotebookFile;
    try {
      nb = this.parse(bytes);
    } catch {
      return bytes;
    }
    return this.kept(bytes, nb).bytes;
  }

  /** An env notebook's bytes and content; 404 when there is no file, 422 when it isn't an environment. */
  private async readEnv(at: { rel: string; abs: string }): Promise<{ bytes: Buffer; nb: NotebookFile }> {
    const bytes = await readIfExists(at.abs);
    if (!bytes) throw new HubError(404, `no notebook ${at.rel}`);
    const nb = this.parse(bytes);
    if (nb.kind !== "env") throw new HubError(422, `${at.rel} is not an environment`);
    return { bytes, nb };
  }

  private written(rel: string, nb: NotebookFile, version: string, moved: number): NotebookWrite {
    return { ...meta(rel, nb, version), ...(nb.kind === "env" ? { secretsMoved: moved } : {}) };
  }

  /** The path is checked first (AC6), then the workspace and collection. */
  private async target(ws: unknown, col: unknown, file: unknown) {
    const rel = notebookPath(file);
    const c = await this.collection(ws, col);
    return { workspaceId: c.workspaceId, collectionId: c.id, rel, abs: inside(c.dir, rel) };
  }

  private async workspace(name: unknown) {
    const ws = checkName("workspace", name);
    const row = await this.workspaceRow(ws);
    if (!row) throw new HubError(404, `no workspace ${ws}`);
    return row;
  }

  private async collection(wsName: unknown, name: unknown) {
    const ws = await this.workspace(wsName);
    const col = checkName("collection", name);
    const row = await this.collectionRow(ws.id, col);
    if (!row) throw new HubError(404, `no collection ${ws.name}/${col}`);
    return { id: row.id, workspaceId: ws.id, dir: join(this.dataDir, ws.name, row.name) };
  }

  private trashDir(id: string): string {
    return join(this.dataDir, TRASH_DIR, id);
  }

  /** US-H3.2: the entry with its purge date. */
  private entry(e: Omit<TrashEntry, "purgeAt">): TrashEntry {
    return { ...e, purgeAt: new Date(Date.parse(e.deletedAt) + this.trashDays * DAY_MS).toISOString() };
  }

  private workspaceEntry(r: { id: string; name: string; trashedName: string | null; deletedAt: string | null }): TrashEntry {
    const name = r.trashedName ?? r.name;
    return this.entry({ id: r.id, kind: "workspace", name, workspace: name, workspaceId: r.id, deletedAt: r.deletedAt ?? "" });
  }

  /** US-H4.6: the trashed notebooks and guides that match `where`, with who deleted each. */
  private async trashedItems(where: SQL | undefined): Promise<TrashEntry[]> {
    const { trashItems: i, workspaces: w, collections: c, notebooks: n, users: u } = this.t;
    const rows = await this.db.select({
      id: i.id, kind: i.kind, path: i.path, deletedAt: i.deletedAt, workspaceId: w.id, workspace: w.name, workspaceWas: w.trashedName,
      collectionId: i.collectionId, collection: c.name, collectionWas: c.trashedName, notebookKind: n.kind, email: u.email, userName: u.name,
    }).from(i)
      .innerJoin(w, eq(w.id, i.workspaceId))
      .leftJoin(c, eq(c.id, i.collectionId))
      .leftJoin(n, eq(n.id, i.id))
      .leftJoin(u, eq(u.id, i.deletedBy))
      .where(where);
    return rows.map((r) => this.entry({
      id: r.id,
      kind: r.kind === "guide" ? "guide" : "notebook",
      name: r.path,
      path: r.path,
      workspace: r.workspaceWas ?? r.workspace,
      workspaceId: r.workspaceId,
      ...(r.collectionId ? { collectionId: r.collectionId, collection: r.collectionWas ?? r.collection ?? "" } : {}),
      deletedBy: r.email ? { email: r.email, name: r.userName ?? "" } : null,
      deletedAt: r.deletedAt,
      env: r.notebookKind === "env",
    }));
  }

  /** The live workspace a trashed item belongs to; 409 while that is in the trash itself. */
  private async liveWorkspace(e: TrashEntry) {
    const [ws] = await this.db.select().from(this.t.workspaces)
      .where(and(eq(this.t.workspaces.id, e.workspaceId), isNull(this.t.workspaces.deletedAt)));
    if (!ws) throw new HubError(409, `workspace ${e.workspace} is in the trash: restore it first`);
    return ws;
  }

  /** US-H4.6/AC3: the file and the row's path go back; 409 when the path is taken or the collection is in the trash. */
  private async restoreNotebook(e: TrashEntry, path?: unknown): Promise<TrashEntry> {
    const next = path === undefined ? e.name : notebookPath(path);
    const c = this.t.collections;
    const [col] = await this.db.select().from(c).where(and(eq(c.id, e.collectionId ?? ""), isNull(c.deletedAt)));
    if (!col) throw new HubError(409, `collection ${e.workspace}/${e.collection ?? ""} is in the trash: restore it first`);
    const abs = inside(join(this.dataDir, e.workspace, col.name), next);
    const kept = join(this.trashDir(e.id), TRASHED_NOTEBOOK);
    return this.locks.run(abs, async () => {
      if ((await exists(abs)) || (await this.notebookRow(col.id, next))) {
        throw new HubError(409, `${next} already exists: restore it under another name`, { name: next });
      }
      const had = await exists(kept);
      await mkdir(dirname(abs), { recursive: true });
      if (had) await rename(kept, abs);
      try {
        await this.database.batch([
          { sql: "UPDATE notebooks SET path = ? WHERE id = ?", params: [next, e.id] },
          reopenThreads(...onNotebook(e.id)),
          { sql: "DELETE FROM trash_items WHERE id = ?", params: [e.id] },
        ]);
      } catch (err) {
        if (had) await rename(abs, kept);
        throw err;
      }
      await rm(this.trashDir(e.id), { recursive: true, force: true });
      return { ...e, name: next, path: next, collection: col.name };
    });
  }

  private async purge(e: TrashEntry): Promise<void> {
    if (e.kind === "workspace") await this.purgeWorkspace(e.id);
    else if (e.kind === "collection") await this.purgeCollection(e.id);
    else await this.purgeItem(e.id);
  }

  /**
   * US-H4.6/AC4: a trashed notebook's row and secrets, or a trashed guide's audience, slug and redirects, then its folder;
   * US-H6.3/AC4: the comment threads of either too.
   * All are found by `~<id>`, so an item restored meanwhile is left alone.
   */
  private async purgeItem(id: string): Promise<void> {
    const key = freedName(id);
    await this.database.batch([
      ...dropThreads(
        "(target_kind = 'notebook' AND target_key IN (SELECT id FROM notebooks WHERE id = ? AND path = ?)) OR (target_kind = 'guide' AND target_key = ?)",
        [id, key, key],
      ),
      { sql: "DELETE FROM env_secrets WHERE notebook_id IN (SELECT id FROM notebooks WHERE id = ? AND path = ?)", params: [id, key] },
      { sql: "DELETE FROM notebooks WHERE id = ? AND path = ?", params: [id, key] },
      { sql: "DELETE FROM doc_audiences WHERE kind = 'guide' AND path = ?", params: [key] },
      { sql: "DELETE FROM doc_slugs WHERE kind = 'guide' AND path = ?", params: [key] },
      { sql: "DELETE FROM doc_redirects WHERE kind = 'guide' AND to_path = ?", params: [key] },
      { sql: "DELETE FROM trash_items WHERE id = ?", params: [id] },
    ]);
    await rm(this.trashDir(id), { recursive: true, force: true });
  }

  /** US-H3.2/AC5: a workspace's rows (and its collections', notebooks', secrets', members' and tokens') at once, then its folders. */
  private async purgeWorkspace(id: string): Promise<void> {
    const c = this.t.collections;
    const trashed = await this.db.select({ id: c.id }).from(c).where(and(eq(c.workspaceId, id), isNotNull(c.deletedAt)));
    const i = this.t.trashItems;
    const items = await this.db.select({ id: i.id }).from(i).where(eq(i.workspaceId, id));
    await this.database.batch([
      // US-H4.6: the notebooks and guides trashed before it.
      { sql: "DELETE FROM trash_items WHERE workspace_id = ?", params: [id] },
      { sql: "DELETE FROM env_secrets WHERE notebook_id IN (SELECT n.id FROM notebooks n JOIN collections c ON c.id = n.collection_id WHERE c.workspace_id = ?)", params: [id] },
      { sql: "DELETE FROM notebooks WHERE collection_id IN (SELECT id FROM collections WHERE workspace_id = ?)", params: [id] },
      { sql: "DELETE FROM collections WHERE workspace_id = ?", params: [id] },
      { sql: "DELETE FROM members WHERE workspace_id = ?", params: [id] },
      { sql: "DELETE FROM api_tokens WHERE workspace_id = ?", params: [id] },
      // US-H3.6, US-H3.8: its shared variables and reveal history go with it.
      { sql: "DELETE FROM workspace_env WHERE workspace_id = ?", params: [id] },
      { sql: "DELETE FROM secret_reveals WHERE workspace_id = ?", params: [id] },
      // US-H6.3: and its comment threads.
      ...dropThreads("workspace_id = ?", [id]),
      // US-H5.6: and its publish history.
      { sql: "DELETE FROM publish_events WHERE workspace_id = ?", params: [id] },
      // US-H11.2: and its spec repositories.
      { sql: "DELETE FROM spec_repos WHERE workspace_id = ?", params: [id] },
      { sql: "DELETE FROM workspaces WHERE id = ?", params: [id] },
    ]);
    for (const dir of [id, ...trashed.map((r) => r.id), ...items.map((r) => r.id)]) await rm(this.trashDir(dir), { recursive: true, force: true });
    await this.workspacePurged?.();
  }

  private async purgeCollection(id: string): Promise<void> {
    const i = this.t.trashItems;
    const items = await this.db.select({ id: i.id }).from(i).where(eq(i.collectionId, id));
    await this.database.batch([
      // US-H6.3/AC4: the threads on its notebooks and API Reference, those of endpoints removed earlier (`~<id>/ops/…`) included.
      ...dropThreads(
        `(target_kind = 'notebook' AND target_key IN (SELECT id FROM notebooks WHERE collection_id = ?))
          OR (target_kind = 'apiref' AND (target_key = ? OR target_key LIKE ? OR target_key LIKE ?))`,
        [id, id, `${id}/%`, `~${id}/%`],
      ),
      // US-H4.6: the notebooks trashed before it.
      { sql: "DELETE FROM trash_items WHERE collection_id = ?", params: [id] },
      { sql: "DELETE FROM env_secrets WHERE notebook_id IN (SELECT id FROM notebooks WHERE collection_id = ?)", params: [id] },
      { sql: "DELETE FROM notebooks WHERE collection_id = ?", params: [id] },
      { sql: "DELETE FROM collections WHERE id = ?", params: [id] },
    ]);
    for (const dir of [id, ...items.map((r) => r.id)]) await rm(this.trashDir(dir), { recursive: true, force: true });
  }

  /** Runs `task` holding two locks, always taken in the same order, so two renames the other way round can't deadlock. */
  private lockedBoth<T>(a: string, b: string, task: () => Promise<T>): Promise<T> {
    const [first, second] = a < b ? [a, b] : [b, a];
    return this.locks.run(first, () => this.locks.run(second, task));
  }

  /** US-H3.1: moves folder `from` to `to`, then runs `update`; when it throws, the folder moves back. */
  private async moveDir(from: string, to: string, what: string, update: () => Promise<void>): Promise<void> {
    // A case-only rename is the same folder on a case-insensitive disk: not a clash.
    if (from.toLowerCase() !== to.toLowerCase() && (await exists(to))) throw new HubError(409, `${what} already exists on disk`);
    const had = await exists(from);
    if (had) await rename(from, to);
    try {
      await update();
    } catch (e) {
      if (had) await rename(to, from);
      throw e;
    }
    if (!had) await mkdir(to, { recursive: true });
  }

  private async workspaceRow(name: string) {
    const [row] = await this.db.select().from(this.t.workspaces).where(and(eq(this.t.workspaces.name, name), isNull(this.t.workspaces.deletedAt)));
    return row;
  }

  private async collectionRow(workspaceId: string, name: string) {
    const [row] = await this.db.select().from(this.t.collections)
      .where(and(eq(this.t.collections.workspaceId, workspaceId), eq(this.t.collections.name, name), isNull(this.t.collections.deletedAt)));
    return row;
  }

  private async notebookRow(collectionId: string, path: string) {
    const [row] = await this.db.select().from(this.t.notebooks)
      .where(and(eq(this.t.notebooks.collectionId, collectionId), eq(this.t.notebooks.path, path)));
    return row;
  }

  private async addWorkspace(name: string) {
    const row = { id: randomUUID(), name, createdAt: now() };
    await this.db.insert(this.t.workspaces).values(row);
    return row;
  }

  private async addCollection(workspaceId: string, name: string) {
    const row = { id: randomUUID(), workspaceId, name, createdAt: now() };
    await this.db.insert(this.t.collections).values(row);
    return row;
  }

  /** The notebook's row, added or updated; its id (the key of its secrets, US-H1.4). */
  private async putRow(collectionId: string, path: string, nb: NotebookFile, sha: string, user?: string): Promise<string> {
    const values = { kind: nb.kind, name: nb.name, sha, updatedBy: user ?? null, updatedAt: now() };
    const row = await this.notebookRow(collectionId, path);
    if (row) {
      await this.db.update(this.t.notebooks).set(values).where(eq(this.t.notebooks.id, row.id));
      return row.id;
    }
    const id = randomUUID();
    await this.db.insert(this.t.notebooks).values({ id, collectionId, path, ...values });
    return id;
  }
}
