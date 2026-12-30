// US-H6.1: comment threads on the docs' pages: a guide page, an API Reference page (API, tag folder, endpoint) or a
// notebook. Threads and comments live in the database only. A guide's or API Reference page's threads hang on the key its
// audience has (storage/audience.ts), a notebook's on its id, so a collection rename keeps them all.
// US-H6.2: a thread may be about a passage of the page (comments/anchor.ts), found again in the current text when listing.
// US-H6.3: a thread is resolved and reopened here; storage/threads.ts keeps it on its page when that moves or goes.
// US-H6.4: every call takes the caller's sight: a group reader reaches only the shared threads of the pages shared with one
// of their groups (AudienceStore.keyOf), never a notebook's; anything else answers them the 404 of a missing one.
// US-H6.5: a comment mentions users by id (`@[<id>]`); writing one notifies them and the thread's authors (./notifications).
import { randomUUID } from "node:crypto";
import { and, asc, count, eq, inArray, isNotNull, isNull, like, ne, or } from "drizzle-orm";
import { mentionedIn, plainOf } from "@beepost-hub/format";
import { endpointMarkdown } from "@beepost-hub/openapi";
import { anchorOf, reanchor, type Anchor, type PageText } from "../comments/anchor";
import type { Database } from "../db";
import type { ApiRefStore } from "./apiref";
import { ALL, targetOf, type AudienceStore, type CommentTree, type Sight, type Target } from "./audience";
import { HubError } from "./errors";
import { Locks } from "./files";
import { guidePath, type GuideStore } from "./guides";
import { stamp } from "./history";
import { requestOf, type NotificationStore, type Reader, type ThreadPlace } from "./notifications";
import { checkName, notebookPath } from "./paths";
import type { HubStore } from "./store";

/** AC5: the most characters (code points) a comment has. */
export const MAX_COMMENT_CHARS = 10_000;

/** The page a thread is on. */
export type CommentTarget = Target | { type: "notebook"; collection: string; file: string };

/** Who writes: the caller. */
export interface Author { id: string; name: string }
/** A comment as the endpoints answer it. A deleted first comment with replies has `deleted` true and no text (AC4). */
export interface CommentView {
  id: string;
  author: Author | null;
  /** Markdown, as it was written: whoever shows it renders it without raw HTML (AC5). */
  text: string;
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
  /** US-H6.5: the users `text` mentions, with their current names; left out when it mentions no one. */
  mentions?: Author[];
}
/** US-H6.3/AC1: who resolved a thread and when; both null when it isn't resolved. */
export interface Resolution { resolvedBy: Author | null; resolvedAt: string | null }
/**
 * state: "open", "outdated" when the anchor's quote is gone (US-H6.2/AC4), or "resolved" (US-H6.3/AC1). anchor: null on a
 * whole-page thread. visibility: "members", or "shared" with everyone who may comment on the page (US-H6.4/AC3).
 */
export interface ThreadView extends Resolution {
  id: string; createdAt: string; state: string; visibility: string; anchor: Anchor | null; comments: CommentView[];
}

/** US-H6.7/AC1: how many threads one page of the workspace comment list holds. */
export const INBOX_PAGE = 50;

/**
 * US-H6.7/AC2: a thread in the workspace's comment list, with its page's title and its last comment. target null: its page
 * is gone, so it is read here only, with all its `comments`; title is then what the page was called, null when unknown.
 */
export interface InboxThread extends Resolution {
  id: string; createdAt: string; state: string; visibility: string; anchor: Anchor | null;
  target: Record<string, string> | null;
  title: string | null;
  last: CommentView;
  comments?: CommentView[];
}

/** US-H6.2: a page that was written: a guide, a notebook, or a collection's notebooks and API Reference. */
export type SavedPage = { guide: string } | { collection: string; file?: string };

/** Where the pages' texts are read. */
export interface PageSources { guides: Pick<GuideStore, "get">; apiref: Pick<ApiRefStore, "endpoints" | "page">; store: Pick<HubStore, "getNotebook"> }

/** US-H6.2/AC2–AC4: a thread's state and anchor on its page's current text; only open and outdated depend on the text. */
function currentOf(row: { state: string; anchor: string | null }, text: PageText | undefined): { state: string; anchor: Anchor | null } {
  const anchor = row.anchor === null ? null : (JSON.parse(row.anchor) as Anchor);
  if (!anchor || text === undefined) return { state: row.state, anchor };
  const found = reanchor(anchor, text);
  const state = row.state === "open" || row.state === "outdated" ? (found ? "open" : "outdated") : row.state;
  return { state, anchor: found ?? anchor };
}

/**
 * US-H6.4: an anchor on an API's overview as a group reader gets it. Their overview lists fewer endpoints than a member's, so
 * the text around the quote comes from theirs, and a quote that isn't in it is left out.
 */
function asRead(anchor: Anchor | null, text: PageText | undefined): Anchor | null {
  if (!anchor || typeof text !== "string" || !text.startsWith(anchor.quote, anchor.offset)) return null;
  const end = anchor.offset + anchor.quote.length;
  return {
    ...anchor,
    prefix: text.slice(Math.max(0, anchor.offset - anchor.prefix.length), anchor.offset),
    suffix: text.slice(end, end + anchor.suffix.length),
  };
}

/**
 * US-H6.7/AC2: what a page that is gone was called: its path (`trashed`: those in the trash, by id), or a removed
 * endpoint's "METHOD /path"; null when nothing tells.
 */
function goneTitle(at: { kind: string; key: string }, trashed: ReadonlyMap<string, string>): string | null {
  const key = at.key.replace(/^~/, "");
  if (at.kind === "apiref") {
    const ops = key.indexOf("/ops/");
    return ops < 0 ? null : key.slice(ops + "/ops/".length);
  }
  // A guide whose file went without the hub still has its path as its key.
  return trashed.get(key) ?? (at.kind === "guide" && key === at.key ? key : null);
}

/** US-H6.4/AC3: a new thread's visibility: a member's is members-only unless they share it, a group reader's always shared. */
function visibilityOf(value: unknown, sight: Sight): string {
  if (value !== undefined && value !== "members" && value !== "shared") throw new HubError(400, "visibility is members or shared");
  return sight.all ? value ?? "members" : "shared";
}

/** US-H6.5: the most names API-MENTION-SUGGEST answers. */
export const MAX_SUGGESTIONS = 10;

/** US-H6.5: a comment's `mentions`, from its users' names. */
function mentionsOf(text: string, names: ReadonlyMap<string, string>): Pick<CommentView, "mentions"> {
  const mentions = mentionedIn(text).flatMap((id) => (names.has(id) ? [{ id, name: names.get(id)! }] : []));
  return mentions.length ? { mentions } : {};
}

/** A comment that was found, and where its thread hangs. */
type Found = ThreadPlace & { threadId: string; authorId: string; createdAt: string };

const objectOf = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? v : {}) as Record<string, unknown>;

/**
 * AC1: the page a request names: `{ kind: "guide", path }`, `{ kind: "apiref", api [, tag | endpoint] }` or
 * `{ kind: "notebook", collection, file }`; 400 otherwise.
 */
export function commentTargetOf(input: unknown): CommentTarget {
  const o = objectOf(input);
  if (o.kind === "guide") return { type: "page", path: guidePath(o.path) };
  if (o.kind === "apiref") return targetOf({ api: o.api, tag: o.tag, endpoint: o.endpoint });
  if (o.kind === "notebook") return { type: "notebook", collection: checkName("collection", o.collection), file: notebookPath(o.file) };
  throw new HubError(400, "a target's kind is guide, apiref or notebook");
}

/** US-H6.6/AC4: the tree of guides, or of one API's pages, that a request names. */
function treeOf(query: Record<string, unknown>): { api?: string } {
  if (query.kind === "guide") return {};
  if (query.kind === "apiref") return { api: checkName("collection", query.api) };
  throw new HubError(400, "a tree's kind is guide, apiref or notebook");
}

/** AC5: 400 for an empty or too long text. Postgres can't store a NUL character. */
function textOf(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new HubError(400, "a comment needs a text");
  if ([...value].length > MAX_COMMENT_CHARS) throw new HubError(400, `a comment has at most ${MAX_COMMENT_CHARS} characters`);
  if (value.includes("\0")) throw new HubError(400, "a comment can't hold a NUL character");
  return value;
}

export class CommentStore {
  /**
   * Per thread: a reply can't land in a thread its last comment's delete is removing. Per page: of two saves, the later
   * re-anchoring reads the later text.
   */
  private readonly locks = new Locks();

  constructor(
    readonly database: Database,
    private readonly audiences: Pick<AudienceStore, "keyOf" | "apiKeep" | "commentTree">,
    private readonly pages: PageSources,
    private readonly notifications: NotificationStore,
  ) {}

  private get db() { return this.database.db; }
  private get t() { return this.database.t; }

  /**
   * AC2 (API-COMMENT-LIST): the page's threads and their comments, oldest first. US-H6.2: anchored in its current text.
   * US-H6.3/AC1: the resolved ones only with `resolved`. US-H6.4/AC3: a group reader's query has the shared ones only.
   */
  async list(ws: unknown, target: CommentTarget, sight: Sight, opts: { resolved?: boolean } = {}): Promise<ThreadView[]> {
    const at = await this.place(ws, target, sight);
    const { commentThreads: th, comments: c, users: u } = this.t;
    const rows = await this.db
      .select({
        thread: th.id, threadAt: th.createdAt, state: th.state, visibility: th.visibility, anchor: th.anchor,
        resolvedBy: th.resolvedBy, resolvedAt: th.resolvedAt,
        id: c.id, authorId: c.authorId, authorName: u.name, text: c.markdown, createdAt: c.createdAt, editedAt: c.editedAt, deletedAt: c.deletedAt,
      })
      .from(th)
      .innerJoin(c, eq(c.threadId, th.id))
      // An offboarded user keeps their row, so their comments keep their name.
      .leftJoin(u, eq(u.id, c.authorId))
      .where(and(
        eq(th.workspaceId, at.wsId), eq(th.targetKind, at.kind), eq(th.targetKey, at.key),
        opts.resolved ? undefined : ne(th.state, "resolved"),
        this.shown(sight),
      ))
      .orderBy(asc(th.createdAt), asc(th.id), asc(c.createdAt), asc(c.id));
    const text = rows.some((r) => r.anchor !== null) ? await this.pageText(ws, target, sight) : undefined;
    const names = await this.namesOf(rows.flatMap((r) => [...(r.resolvedBy === null ? [] : [r.resolvedBy]), ...mentionedIn(r.text)]));
    const threads: ThreadView[] = [];
    for (const r of rows) {
      let thread = threads.at(-1);
      if (thread?.id !== r.thread) {
        const by = r.resolvedBy === null ? undefined : names.get(r.resolvedBy);
        const { state, anchor } = currentOf(r, text);
        thread = {
          id: r.thread, createdAt: r.threadAt, state, visibility: r.visibility,
          anchor: sight.all || target.type !== "api" ? anchor : asRead(anchor, text),
          resolvedBy: by === undefined ? null : { id: r.resolvedBy!, name: by }, resolvedAt: r.resolvedAt, comments: [],
        };
        threads.push(thread);
      }
      thread!.comments.push({
        id: r.id,
        author: r.authorName === null ? null : { id: r.authorId, name: r.authorName },
        text: r.text,
        createdAt: r.createdAt,
        editedAt: r.editedAt,
        deleted: r.deletedAt !== null,
        ...mentionsOf(r.text, names),
      });
    }
    return threads;
  }

  /**
   * US-H6.6/AC4 (API-COMMENT-COUNTS): the open threads of each page of a tree, in one query over the threads `sight` sees.
   * It reads the stored states, so a page changed on disk counts as it was at its last save.
   */
  async counts(ws: unknown, query: Record<string, unknown>, sight: Sight): Promise<Record<string, number>> {
    const { wsId, kind, pageOf } = query.kind === "notebook" ? await this.notebookTree(ws, query.collection, sight)
      : await this.audiences.commentTree(ws, treeOf(query), sight);
    const th = this.t.commentThreads;
    const rows = await this.db.select({ key: th.targetKey, n: count() }).from(th)
      .where(and(eq(th.workspaceId, wsId), eq(th.targetKind, kind), eq(th.state, "open"), this.shown(sight)))
      .groupBy(th.targetKey);
    return Object.fromEntries(rows.flatMap((r) => {
      const page = pageOf(r.key);
      return page === undefined ? [] : [[page, r.n]];
    }));
  }

  /**
   * US-H6.7/AC1 (API-COMMENT-INBOX): the workspace's threads `sight` may read, newest activity first, `INBOX_PAGE` a
   * page. `state` narrows to one of open, outdated, orphaned or resolved (default: every thread but resolved); `mine`
   * to the threads `caller` started, replied to or is mentioned in. US-H6.7/AC3: a group reader's holds the shared threads
   * of the pages shared with them only, with the anchors API-COMMENT-LIST gives them. It reads the stored states, as
   * `counts` does.
   */
  async inbox(ws: unknown, query: Record<string, unknown>, sight: Sight, caller: string): Promise<{ threads: InboxThread[]; more: boolean }> {
    const states = ["open", "outdated", "orphaned", "resolved"];
    if (query.state !== undefined && !states.includes(query.state as string)) throw new HubError(400, "state is open, outdated, orphaned or resolved");
    const state = query.state as string | undefined;
    const mine = query.mine === "1";
    const offset = Math.max(0, Math.trunc(Number(query.offset)) || 0);
    const name = checkName("workspace", ws);
    const { workspaces: w, commentThreads: th, comments: c, users: u } = this.t;

    const mineIds = mine
      ? new Set((await this.db.selectDistinct({ id: th.id }).from(th)
          .innerJoin(w, eq(w.id, th.workspaceId))
          .innerJoin(c, eq(c.threadId, th.id))
          .where(and(eq(w.name, name), isNull(w.deletedAt), or(eq(c.authorId, caller), like(c.markdown, `%@[${caller}]%`)))))
          .map((r) => r.id))
      : undefined;

    const rows = await this.db
      .select({
        thread: th.id, wsId: th.workspaceId, kind: th.targetKind, key: th.targetKey, state: th.state, visibility: th.visibility, anchor: th.anchor,
        threadAt: th.createdAt, resolvedBy: th.resolvedBy, resolvedAt: th.resolvedAt,
        commentId: c.id, authorId: c.authorId, authorName: u.name, text: c.markdown, createdAt: c.createdAt, editedAt: c.editedAt, deletedAt: c.deletedAt,
      })
      .from(th)
      .innerJoin(w, eq(w.id, th.workspaceId))
      .innerJoin(c, eq(c.threadId, th.id))
      .leftJoin(u, eq(u.id, c.authorId))
      .where(and(eq(w.name, name), isNull(w.deletedAt), this.shown(sight), state ? eq(th.state, state) : ne(th.state, "resolved")))
      .orderBy(asc(th.id), asc(c.createdAt), asc(c.id));

    interface Last { id: string; authorId: string; authorName: string | null; text: string; createdAt: string; editedAt: string | null; deletedAt: string | null }
    interface Built {
      wsId: string; kind: string; key: string; state: string; visibility: string; anchor: string | null; createdAt: string;
      resolvedBy: string | null; resolvedAt: string | null; comments: Last[];
    }
    const byThread = new Map<string, Built>();
    for (const r of rows) {
      if (mineIds && !mineIds.has(r.thread)) continue;
      const last: Last = { id: r.commentId, authorId: r.authorId, authorName: r.authorName, text: r.text, createdAt: r.createdAt, editedAt: r.editedAt, deletedAt: r.deletedAt };
      const had = byThread.get(r.thread);
      if (!had) {
        byThread.set(r.thread, {
          wsId: r.wsId, kind: r.kind, key: r.key, state: r.state, visibility: r.visibility, anchor: r.anchor,
          createdAt: r.threadAt, resolvedBy: r.resolvedBy, resolvedAt: r.resolvedAt, comments: [last],
        });
      } else {
        had.comments.push(last);
      }
    }
    const lastOf = (t: Built): Last => t.comments.at(-1)!;
    const sorted = [...byThread.entries()].sort(([, a], [, b]) => lastOf(b).createdAt.localeCompare(lastOf(a).createdAt));

    // Each page is checked once, and only the answered ones are read.
    const pages = new Map<string, CommentTarget | undefined>();
    const readable: { id: string; at: string; t: Built; page: CommentTarget | undefined }[] = [];
    for (const [id, t] of sorted) {
      const at = `${t.kind} ${t.key}`;
      if (!pages.has(at)) pages.set(at, await this.notifications.pageFor(ws, { wsId: t.wsId, kind: t.kind, key: t.key }, sight));
      const page = pages.get(at);
      if (page || sight.all) readable.push({ id, at, t, page });
    }
    const answered = readable.slice(offset, offset + INBOX_PAGE);
    const names = await this.namesOf(answered.flatMap(({ t }) => [
      ...(t.resolvedBy === null ? [] : [t.resolvedBy]), ...t.comments.flatMap((x) => mentionedIn(x.text)),
    ]));
    const trashed = await this.trashedPaths(answered.flatMap(({ t, page }) => (page ? [] : [t.key.replace(/^~/, "")])));
    const view = (x: Last): CommentView => ({
      id: x.id, author: x.authorName === null ? null : { id: x.authorId, name: x.authorName },
      text: x.text, createdAt: x.createdAt, editedAt: x.editedAt, deleted: x.deletedAt !== null,
      ...mentionsOf(x.text, names),
    });

    const titles = new Map<string, string | null>();
    const overviews = new Map<string, PageText | undefined>();
    const out: InboxThread[] = [];
    for (const { id, at, t, page } of answered) {
      if (!titles.has(at)) titles.set(at, page ? await this.titleOf(ws, page) : goneTitle(t, trashed));
      let { anchor } = currentOf(t, undefined);
      // As in `list`: the stored quote may name an endpoint hidden from a group reader.
      if (anchor && !sight.all && page?.type === "api") {
        if (!overviews.has(at)) overviews.set(at, await this.pageText(ws, page, sight));
        const text = overviews.get(at);
        anchor = asRead(currentOf(t, text).anchor, text);
      }
      const by = t.resolvedBy === null ? undefined : names.get(t.resolvedBy);
      out.push({
        id, createdAt: t.createdAt, state: t.state, visibility: t.visibility, anchor,
        target: page ? requestOf(page) : null, title: titles.get(at) ?? null,
        resolvedBy: by === undefined ? null : { id: t.resolvedBy!, name: by }, resolvedAt: t.resolvedAt,
        last: view(lastOf(t)),
        ...(page ? {} : { comments: t.comments.map(view) }),
      });
    }
    return { threads: out, more: readable.length > offset + INBOX_PAGE };
  }

  /**
   * AC1 (API-COMMENT-CREATE): `{ target, text }` opens a thread with its first comment; `{ thread, text }` replies.
   * US-H6.2/AC1: with `anchor`, the thread is about that passage of the page. US-H6.4/AC3: `visibility` says who sees it.
   * US-H6.5/AC2, AC3: in the same transaction, the notifications of who it mentions and, on a reply, of the thread's authors.
   */
  async create(ws: unknown, body: Record<string, unknown>, author: Author, sight: Sight): Promise<CommentView & { thread: string }> {
    const text = textOf(body.text);
    if ((body.target === undefined) === (body.thread === undefined)) throw new HubError(400, "send a target to open a thread, or a thread to reply to");
    const anchored = body.anchor !== undefined && body.anchor !== null;
    if (anchored && body.thread !== undefined) throw new HubError(400, "only a new thread has an anchor, not a reply");
    if (body.visibility !== undefined && body.thread !== undefined) throw new HubError(400, "only a new thread has a visibility, not a reply");
    const visibility = visibilityOf(body.visibility, sight);
    const comment = { id: randomUUID(), author: { id: author.id, name: author.name }, text, createdAt: stamp(), editedAt: null, deleted: false };
    const mentions = mentionsOf(text, await this.namesOf(mentionedIn(text)));
    const insert = (thread: string) => ({
      sql: "INSERT INTO comments (id, thread_id, author_id, markdown, created_at) VALUES (?, ?, ?, ?, ?)",
      params: [comment.id, thread, author.id, text, comment.createdAt],
    });
    if (body.thread !== undefined) {
      const thread = body.thread;
      if (typeof thread !== "string" || !thread) throw new HubError(400, "thread is a thread's id");
      await this.locks.run(thread, async () => {
        const at = await this.checkThread(ws, thread, sight);
        const c = this.t.comments;
        const authors = await this.db.selectDistinct({ id: c.authorId }).from(c).where(and(eq(c.threadId, thread), isNull(c.deletedAt)));
        const notices = await this.notifications.notices(ws, at, { id: comment.id, author: author.id, text }, authors.map((a) => a.id));
        await this.database.batch([insert(thread), ...notices]);
      });
      return { thread, ...comment, ...mentions };
    }
    const target = commentTargetOf(body.target);
    const at = await this.place(ws, target, sight);
    const anchor = anchored ? JSON.stringify(anchorOf(body.anchor, await this.pageText(ws, target, sight))) : null;
    const thread = randomUUID();
    await this.database.batch([
      {
        sql: "INSERT INTO comment_threads (id, workspace_id, target_kind, target_key, op_key, anchor, state, visibility, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        params: [thread, at.wsId, at.kind, at.key, at.opKey ?? null, anchor, "open", visibility, author.id, comment.createdAt],
      },
      insert(thread),
      ...(await this.notifications.notices(ws, { ...at, visibility }, { id: comment.id, author: author.id, text })),
    ]);
    return { thread, ...comment, ...mentions };
  }

  /**
   * US-H6.5/AC1 (API-MENTION-SUGGEST): who can be mentioned in `thread`, or in a new thread of `visibility` on the page the
   * query names: the users who may read it, but the caller, whose name or email starts with `q`. A group reader gets no emails.
   */
  async suggest(ws: unknown, query: Record<string, unknown>, caller: string, sight: Sight): Promise<(Author & { email?: string })[]> {
    const at = typeof query.thread === "string" && query.thread ? await this.checkThread(ws, query.thread, sight)
      : { ...(await this.place(ws, commentTargetOf(query), sight)), visibility: visibilityOf(query.visibility, sight) };
    const q = typeof query.q === "string" ? query.q.trim().toLowerCase() : "";
    const hit = (r: Reader) => r.id !== caller && [r.name, r.email].some((s) => s.toLowerCase().startsWith(q));
    return (await this.notifications.readers(ws, at)).filter(hit).slice(0, MAX_SUGGESTIONS)
      .map(({ id, name, email }) => (sight.all ? { id, name, email } : { id, name }));
  }

  /** AC3 (API-COMMENT-UPDATE): only the author changes a comment's text. US-H6.5: who it mentions now is notified once. */
  async update(ws: unknown, id: string, textIn: unknown, caller: Author, sight: Sight): Promise<CommentView & { thread: string }> {
    const text = textOf(textIn);
    return this.locked(ws, id, sight, async (row) => {
      if (row.authorId !== caller.id) throw new HubError(403, "only its author can edit a comment");
      const editedAt = stamp();
      await this.database.batch([
        { sql: "UPDATE comments SET markdown = ?, edited_at = ? WHERE id = ?", params: [text, editedAt, id] },
        ...(await this.notifications.notices(ws, row, { id, author: caller.id, text })),
      ]);
      const mentions = mentionsOf(text, await this.namesOf(mentionedIn(text)));
      return { thread: row.threadId, id, author: { id: caller.id, name: caller.name }, text, createdAt: row.createdAt, editedAt, deleted: false, ...mentions };
    });
  }

  /**
   * AC4 (API-COMMENT-DELETE): by the author or a moderator (a workspace owner or org admin). A first comment with replies
   * stays as deleted, without its text; a thread with no other comment left goes.
   */
  async remove(ws: unknown, id: string, caller: { id: string; moderator: boolean }, sight: Sight): Promise<void> {
    await this.locked(ws, id, sight, async (row) => {
      if (row.authorId !== caller.id && !caller.moderator) throw new HubError(403, "only its author or a workspace owner can delete a comment");
      const c = this.t.comments;
      const all = await this.db.select({ id: c.id, deletedAt: c.deletedAt }).from(c).where(eq(c.threadId, row.threadId)).orderBy(asc(c.createdAt), asc(c.id));
      if (all.every((x) => x.id === id || x.deletedAt !== null)) {
        await this.database.batch([
          { sql: "DELETE FROM comments WHERE thread_id = ?", params: [row.threadId] },
          { sql: "DELETE FROM comment_threads WHERE id = ?", params: [row.threadId] },
        ]);
      } else if (all[0]!.id === id) {
        await this.db.update(c).set({ markdown: "", deletedAt: stamp() }).where(eq(c.id, id));
      } else {
        await this.db.delete(c).where(eq(c.id, id));
      }
    });
  }

  /**
   * US-H6.3/AC1 (API-COMMENT-RESOLVE): resolves thread `id`, or reopens it; 409 for an orphaned one, whose page is gone. A
   * reopened thread whose quote is gone is listed as outdated again.
   */
  async resolve(ws: unknown, id: string, resolved: unknown, caller: Author, sight: Sight): Promise<Resolution & { id: string; state: string }> {
    if (typeof resolved !== "boolean") throw new HubError(400, "resolved is true or false");
    return this.locks.run(id, async () => {
      if ((await this.checkThread(ws, id, sight)).state === "orphaned") throw new HubError(409, "this thread's page is gone: it can't be resolved or reopened");
      const state = resolved ? "resolved" : "open";
      const resolvedAt = resolved ? stamp() : null;
      const th = this.t.commentThreads;
      // Not when its page went meanwhile.
      await this.db.update(th).set({ state, resolvedBy: resolved ? caller.id : null, resolvedAt }).where(and(eq(th.id, id), ne(th.state, "orphaned")));
      return { id, state, resolvedBy: resolved ? { id: caller.id, name: caller.name } : null, resolvedAt };
    });
  }

  /**
   * US-H6.2: stores where the anchors of a written page are now, so the next edit looks near the last place and not the
   * first one. A page that can't be read keeps what its threads had.
   */
  async saved(ws: string, page: SavedPage): Promise<void> {
    const targets: CommentTarget[] = "guide" in page ? [{ type: "page", path: page.guide }]
      : page.file !== undefined ? [{ type: "notebook", collection: page.collection, file: page.file }]
        : await this.anchoredIn(ws, page.collection);
    for (const target of targets) {
      try {
        await this.reanchorPage(ws, target);
      } catch (e) {
        if (!(e instanceof HubError)) throw e;
      }
    }
  }

  // Helpers

  /** US-H6.6/AC4: the notebooks of a collection, by id; for members only, as their comments are. */
  private async notebookTree(ws: unknown, collection: unknown, sight: Sight): Promise<CommentTree> {
    const name = checkName("collection", collection);
    const { workspaces: w, collections: c, notebooks: n } = this.t;
    const rows = !sight.all ? [] : await this.db.select({ wsId: w.id, id: n.id, file: n.path }).from(c)
      .innerJoin(w, eq(w.id, c.workspaceId))
      .leftJoin(n, eq(n.collectionId, c.id))
      .where(and(eq(w.name, checkName("workspace", ws)), isNull(w.deletedAt), eq(c.name, name), isNull(c.deletedAt)));
    if (!rows.length) throw new HubError(404, `no collection ${name}`);
    const files = new Map(rows.flatMap((r) => (r.id === null || r.file === null ? [] : [[r.id, r.file] as const])));
    return { wsId: rows[0]!.wsId, kind: "notebook", pageOf: (key) => files.get(key) };
  }

  /** US-H6.7/AC2: the title of a page a thread is on; its path or id when it can't be read. */
  private async titleOf(ws: unknown, page: CommentTarget): Promise<string> {
    try {
      if (page.type === "notebook") return (await this.pages.store.getNotebook(ws, page.collection, page.file)).name || page.file;
      if (!("api" in page)) return (await this.pages.guides.get(ws, page.path)).title;
      if (page.type === "tag") return page.path;
      const { api, ref } = await this.pages.apiref.endpoints(ws, page.api);
      return page.type === "api" ? api.title : ref.endpoint(page.path)?.name || page.path;
    } catch (e) {
      if (!(e instanceof HubError)) throw e;
      if (page.type === "notebook") return page.file;
      return page.type === "api" ? page.api : page.path;
    }
  }

  /** US-H6.7/AC2: where the guides and notebooks `ids` in the trash were, by id. */
  private async trashedPaths(ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const i = this.t.trashItems;
    const rows = await this.db.select({ id: i.id, path: i.path }).from(i).where(inArray(i.id, [...new Set(ids)]));
    return new Map(rows.map((r) => [r.id, r.path]));
  }

  /** The names of users `ids`, by id. */
  private async namesOf(ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const u = this.t.users;
    const rows = await this.db.select({ id: u.id, name: u.name }).from(u).where(inArray(u.id, [...new Set(ids)]));
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  private async reanchorPage(ws: string, target: CommentTarget): Promise<void> {
    const at = await this.place(ws, target, ALL);
    await this.locks.run(`${at.wsId} ${at.kind} ${at.key}`, async () => {
      const th = this.t.commentThreads;
      const rows = await this.db.select({ id: th.id, state: th.state, anchor: th.anchor }).from(th)
        .where(and(eq(th.workspaceId, at.wsId), eq(th.targetKind, at.kind), eq(th.targetKey, at.key), isNotNull(th.anchor)));
      if (!rows.length) return;
      const text = await this.pageText(ws, target, ALL);
      const statements = rows.flatMap((r) => {
        const now = currentOf(r, text);
        const anchor = JSON.stringify(now.anchor);
        if (anchor === r.anchor && now.state === r.state) return [];
        // A state set meanwhile by someone else stays.
        return [{ sql: "UPDATE comment_threads SET anchor = ?, state = ? WHERE id = ? AND state = ?", params: [anchor, now.state, r.id, r.state] }];
      });
      if (statements.length) await this.database.batch(statements);
    });
  }

  /** The notebooks and API Reference pages of collection `col` that have anchored threads. */
  private async anchoredIn(ws: string, col: string): Promise<CommentTarget[]> {
    const { workspaces: w, collections: c, notebooks: n, commentThreads: th } = this.t;
    const rows = await this.db.selectDistinct({ kind: th.targetKind, key: th.targetKey, colId: c.id, file: n.path }).from(th)
      .innerJoin(w, eq(w.id, th.workspaceId))
      .innerJoin(c, eq(c.workspaceId, w.id))
      .leftJoin(n, and(eq(th.targetKind, "notebook"), eq(n.id, th.targetKey), eq(n.collectionId, c.id)))
      .where(and(eq(w.name, ws), isNull(w.deletedAt), eq(c.name, col), isNull(c.deletedAt), isNotNull(th.anchor)));
    return rows.flatMap((r): CommentTarget[] => {
      if (r.kind === "notebook") return r.file === null ? [] : [{ type: "notebook", collection: col, file: r.file }];
      if (r.kind !== "apiref") return [];
      const ops = `${r.colId}/ops/`;
      if (r.key === r.colId) return [{ type: "api", api: col }];
      return r.key.startsWith(ops) ? [{ type: "endpoint", api: col, path: r.key.slice(ops.length) }] : [];
    });
  }

  /**
   * US-H6.2: the text a page's anchors are in: a guide's body, an API's or endpoint's Markdown as API-APIREF-GET answers
   * it, a notebook's doc cells. undefined for a tag folder, which has no text of its own. US-H6.4: an API's overview names
   * only the endpoints `sight` reads, so no anchor tells a group reader of a hidden one.
   */
  private async pageText(ws: unknown, target: CommentTarget, sight: Sight): Promise<PageText | undefined> {
    if (target.type === "page") return plainOf((await this.pages.guides.get(ws, target.path)).body);
    if (target.type === "notebook") {
      const { notebook } = await this.pages.store.getNotebook(ws, target.collection, target.file);
      return notebook.cells.map((c) => (c.kind === "markdown" ? plainOf(c.text ?? "") : undefined));
    }
    if (target.type === "api") {
      const keep = await this.audiences.apiKeep(ws, target.api, sight);
      return plainOf((await this.pages.apiref.page(ws, target.api, undefined, keep)).markdown);
    }
    if (target.type !== "endpoint") return undefined;
    const { ref } = await this.pages.apiref.endpoints(ws, target.api);
    const page = ref.endpoint(target.path);
    return page && plainOf(endpointMarkdown(page));
  }

  /** US-H6.4/AC3: the threads `sight` sees on a page it comments on. */
  private shown(sight: Sight) {
    return sight.all ? undefined : eq(this.t.commentThreads.visibility, "shared");
  }

  /** US-H6.4/AC1: whether `sight` comments on the page a thread hangs on now; never on a notebook or a page that went (`~…`). */
  private async reaches(ws: unknown, at: { wsId: string; kind: string; key: string }, sight: Sight): Promise<boolean> {
    return sight.all || (await this.notifications.pageFor(ws, at, sight)) !== undefined;
  }

  /** Where a page's threads hang; 404 when the page is missing, or when `sight` has no comments there (US-H6.4/AC1). */
  private async place(ws: unknown, target: CommentTarget, sight: Sight): Promise<{ wsId: string; kind: string; key: string; opKey?: string | undefined }> {
    if (target.type !== "notebook") return this.audiences.keyOf(ws, target, sight);
    if (!sight.all) throw new HubError(404, `no notebook ${target.file}`);
    const { workspaces: w, collections: c, notebooks: n } = this.t;
    const [row] = await this.db.select({ wsId: w.id, key: n.id }).from(n)
      .innerJoin(c, eq(c.id, n.collectionId))
      .innerJoin(w, eq(w.id, c.workspaceId))
      .where(and(
        eq(w.name, checkName("workspace", ws)), isNull(w.deletedAt),
        eq(c.name, target.collection), isNull(c.deletedAt),
        eq(n.path, target.file),
      ));
    if (!row) throw new HubError(404, `no notebook ${target.file}`);
    return { ...row, kind: "notebook" };
  }

  /** Thread `id`'s stored state and place; 404 when workspace `ws` has no such thread or `sight` doesn't see it. */
  private async checkThread(ws: unknown, id: string, sight: Sight): Promise<ThreadPlace & { state: string }> {
    const { workspaces: w, commentThreads: th } = this.t;
    const [row] = await this.db.select({ state: th.state, wsId: th.workspaceId, kind: th.targetKind, key: th.targetKey, visibility: th.visibility }).from(th)
      .innerJoin(w, eq(w.id, th.workspaceId))
      .where(and(eq(th.id, id), eq(w.name, checkName("workspace", ws)), isNull(w.deletedAt), this.shown(sight)));
    if (!row || !(await this.reaches(ws, row, sight))) throw new HubError(404, `no thread ${id}`);
    return row;
  }

  /** Comment `id` of workspace `ws`; 404 for a missing or deleted one, and for one `sight` doesn't see. */
  private async find(ws: unknown, id: string, sight: Sight): Promise<Found> {
    const { workspaces: w, commentThreads: th, comments: c } = this.t;
    const [row] = await this.db
      .select({ threadId: c.threadId, authorId: c.authorId, createdAt: c.createdAt, wsId: th.workspaceId, kind: th.targetKind, key: th.targetKey, visibility: th.visibility })
      .from(c)
      .innerJoin(th, eq(th.id, c.threadId))
      .innerJoin(w, eq(w.id, th.workspaceId))
      .where(and(eq(c.id, id), isNull(c.deletedAt), eq(w.name, checkName("workspace", ws)), isNull(w.deletedAt), this.shown(sight)));
    if (!row || !(await this.reaches(ws, row, sight))) throw new HubError(404, `no comment ${id}`);
    return row;
  }

  /** Runs `task` on comment `id`, read again once its thread is locked. */
  private async locked<T>(ws: unknown, id: string, sight: Sight, task: (row: Found) => Promise<T>): Promise<T> {
    const { threadId } = await this.find(ws, id, sight);
    return this.locks.run(threadId, async () => task(await this.find(ws, id, sight)));
  }
}
