// US-H6.5: in-hub notifications about comments: one for who a comment mentions, and one for the authors of a thread's
// earlier comments on each reply. A row says who, about which comment and why; its thread and page are read from the
// comment, and whether its owner may still read them is checked each time it is listed or marked read (spec H6 NFR "No leaks").
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, ne, or } from "drizzle-orm";
import { mentionedIn } from "@beepost-hub/format";
import type { Database, Statement } from "../db";
import { refTarget, type AudienceStore, type Sight } from "./audience";
import type { Author, CommentTarget } from "./comments";
import { HubError } from "./errors";
import { stamp } from "./history";

/** AC4: how many notifications API-NOTIFY-LIST answers; its unread count is over all of them. */
export const MAX_NOTIFICATIONS = 50;

/** Where a thread hangs (comment_threads) and who sees it. */
export interface ThreadPlace { wsId: string; kind: string; key: string; visibility: string }
/** Someone who may read a thread. */
export interface Reader { id: string; name: string; email: string }
/** A notification as API-NOTIFY-LIST answers it; target: the page, as API-COMMENT-CREATE takes it. */
export interface NotificationView {
  id: string;
  kind: "mention" | "reply";
  workspace: string;
  target: Record<string, string>;
  thread: string;
  comment: string;
  from: Author | null;
  createdAt: string;
  read: boolean;
}
/** The caller's sight in a workspace; undefined when they read nothing there. */
export type SightIn = (ws: string) => Promise<Sight | undefined>;

/** A page as a request names it: what commentTargetOf (./comments) reads. */
export function requestOf(t: CommentTarget): Record<string, string> {
  if (t.type === "notebook") return { kind: "notebook", collection: t.collection, file: t.file };
  if (!("api" in t)) return { kind: "guide", path: t.path };
  return { kind: "apiref", api: t.api, ...(t.type === "api" ? {} : { [t.type]: t.path }) };
}

export class NotificationStore {
  constructor(readonly database: Database, private readonly audiences: Pick<AudienceStore, "keyOf" | "readersOf">) {}

  private get db() { return this.database.db; }
  private get t() { return this.database.t; }

  /**
   * AC1, AC2: who may read a thread now, by name: the workspace's members and the org admins, and on a shared one the group
   * readers of its page. Never a disabled user.
   */
  async readers(ws: unknown, at: ThreadPlace): Promise<Reader[]> {
    const { users: u, members: m } = this.t;
    const page = at.visibility === "shared" ? await this.pageOf(at) : undefined;
    const outside = page && page.type !== "notebook" ? await this.audiences.readersOf(ws, page) : [];
    return this.db.select({ id: u.id, name: u.name, email: u.email }).from(u)
      .where(and(isNull(u.disabledAt), or(
        eq(u.orgRole, "admin"),
        inArray(u.id, this.db.select({ id: m.userId }).from(m).where(eq(m.workspaceId, at.wsId))),
        outside.length ? inArray(u.id, outside) : undefined,
      )))
      .orderBy(asc(u.name), asc(u.email));
  }

  /**
   * AC2, AC3: the rows a written comment adds, for the transaction that writes it: one for each user it mentions and each of
   * `earlier`, the thread's other authors, who may read the thread; never for its own author. A user gets one per comment,
   * however often it is edited.
   */
  async notices(ws: unknown, at: ThreadPlace, comment: { id: string; author: string; text: string }, earlier: string[] = []): Promise<Statement[]> {
    const mentioned = new Set(mentionedIn(comment.text));
    const wanted = new Set([...mentioned, ...earlier]);
    wanted.delete(comment.author);
    if (!wanted.size) return [];
    return (await this.readers(ws, at)).filter((r) => wanted.has(r.id)).map((r) => ({
      sql: "INSERT INTO notifications (id, user_id, comment_id, kind, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (user_id, comment_id) DO NOTHING",
      params: [randomUUID(), r.id, comment.id, mentioned.has(r.id) ? "mention" : "reply", stamp()],
    }));
  }

  /** AC4 (API-NOTIFY-LIST): the user's newest notifications, and how many of all of them are unread. */
  async list(userId: string, sightIn: SightIn): Promise<{ unread: number; notifications: NotificationView[] }> {
    const all = await this.readable(userId, sightIn);
    return { unread: all.filter((n) => !n.read).length, notifications: all.slice(0, MAX_NOTIFICATIONS) };
  }

  /**
   * AC4 (API-NOTIFY-READ): marks `{ id }` or `{ all: true }` read. One whose page or thread the user can no longer read answers
   * the 404 of a missing one, and `all` leaves it as it is.
   */
  async markRead(userId: string, body: Record<string, unknown>, sightIn: SightIn): Promise<{ unread: number }> {
    if ((body.all === true) === (typeof body.id === "string")) throw new HubError(400, "send a notification's id, or all: true");
    const all = await this.readable(userId, sightIn);
    const picked = body.all === true ? all : all.filter((n) => n.id === body.id);
    if (body.all !== true && !picked.length) throw new HubError(404, `no notification ${String(body.id)}`);
    const ids = picked.filter((n) => !n.read).map((n) => n.id);
    if (ids.length) await this.db.update(this.t.notifications).set({ readAt: stamp() }).where(inArray(this.t.notifications.id, ids));
    return { unread: all.filter((n) => !n.read).length - ids.length };
  }

  /** The page a thread hangs on now, when `sight` may read its comments; undefined when it went or is hidden from them. */
  async pageFor(ws: unknown, at: Omit<ThreadPlace, "visibility">, sight: Sight): Promise<CommentTarget | undefined> {
    const page = await this.pageOf(at);
    // A notebook's comments are for members only.
    if (!page || page.type === "notebook") return sight.all ? page : undefined;
    try {
      await this.audiences.keyOf(ws, page, sight);
      return page;
    } catch (e) {
      if (e instanceof HubError) return undefined;
      throw e;
    }
  }

  /** The user's notifications whose page and thread they may read now, newest first. */
  private async readable(userId: string, sightIn: SightIn): Promise<NotificationView[]> {
    const { notifications: n, comments: c, commentThreads: th, workspaces: w, users: u } = this.t;
    const rows = await this.db
      .select({
        id: n.id, kind: n.kind, createdAt: n.createdAt, readAt: n.readAt, comment: c.id, authorId: c.authorId, authorName: u.name,
        thread: th.id, wsId: th.workspaceId, pageKind: th.targetKind, key: th.targetKey, visibility: th.visibility, workspace: w.name,
      })
      .from(n)
      .innerJoin(c, eq(c.id, n.commentId))
      .innerJoin(th, eq(th.id, c.threadId))
      .innerJoin(w, eq(w.id, th.workspaceId))
      .leftJoin(u, eq(u.id, c.authorId))
      .where(and(eq(n.userId, userId), isNull(c.deletedAt), ne(th.state, "orphaned"), isNull(w.deletedAt)))
      .orderBy(desc(n.createdAt), desc(n.id));
    // Each workspace and each page is checked once.
    const sights = new Map<string, Sight | undefined>();
    const pages = new Map<string, CommentTarget | undefined>();
    const out: NotificationView[] = [];
    for (const r of rows) {
      if (!sights.has(r.wsId)) sights.set(r.wsId, await sightIn(r.workspace));
      const sight = sights.get(r.wsId);
      if (!sight || (!sight.all && r.visibility !== "shared")) continue;
      const at = `${r.wsId} ${r.pageKind} ${r.key}`;
      if (!pages.has(at)) pages.set(at, await this.pageFor(r.workspace, { wsId: r.wsId, kind: r.pageKind, key: r.key }, sight));
      const page = pages.get(at);
      if (!page) continue;
      out.push({
        id: r.id, kind: r.kind === "mention" ? "mention" : "reply", workspace: r.workspace, target: requestOf(page), thread: r.thread, comment: r.comment,
        from: r.authorName === null ? null : { id: r.authorId, name: r.authorName }, createdAt: r.createdAt, read: r.readAt !== null,
      });
    }
    return out;
  }

  /** The page whose key a thread has; undefined for one that went (`~…`) or whose collection did. */
  private async pageOf(at: Omit<ThreadPlace, "visibility">): Promise<CommentTarget | undefined> {
    if (at.key.startsWith("~")) return undefined;
    if (at.kind === "guide") return { type: "page", path: at.key };
    const { collections: c, notebooks: n } = this.t;
    if (at.kind === "notebook") {
      const [row] = await this.db.select({ collection: c.name, file: n.path }).from(n).innerJoin(c, eq(c.id, n.collectionId))
        .where(and(eq(n.id, at.key), eq(c.workspaceId, at.wsId), isNull(c.deletedAt)));
      return row && !row.file.startsWith("~") ? { type: "notebook", ...row } : undefined;
    }
    const colId = at.key.split("/")[0]!;
    const [col] = await this.db.select({ name: c.name }).from(c).where(and(eq(c.id, colId), eq(c.workspaceId, at.wsId), isNull(c.deletedAt)));
    return col && refTarget(col.name, colId, at.key);
  }
}
