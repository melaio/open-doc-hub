// SCR-COMMENT-PANEL — a page's comment threads beside it (US-H6.6), on SCR-GUIDE-DETAIL, SCR-APIREF-OVERVIEW,
// SCR-APIREF-ENDPOINT and SCR-BEEPOST-TOOL. PageComments is the page's comment button with its count, the panel it opens
// (open threads; outdated and resolved ones behind filters), and the page's highlights (./Highlights). A page whose comments
// the caller doesn't read (404) has none of them. A link with ?thread=<id> opens the panel on that thread.
// Calls: API-COMMENT-LIST, API-COMMENT-CREATE, API-COMMENT-UPDATE, API-COMMENT-DELETE, API-COMMENT-RESOLVE,
// API-MENTION-SUGGEST (./Composer).
import { useEffect, useRef, useState, type MouseEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router-dom";
import { ApiError, type Access } from "../../api";
import { CommentIcon, XIcon } from "../../Icon";
import { Screen } from "../../Screen";
import { useSession } from "../../session";
import { ago, messageOf } from "../../util";
import {
  createComment, deleteComment, listComments, resolveThread, updateComment,
  type Comment, type CommentAnchor, type CommentTarget, type CommentThread, type ThreadVisibility,
} from "../api";
import { placeOf } from "./anchor";
import { CommentText } from "./CommentText";
import { Composer } from "./Composer";
import { Highlights, rootOf, type PageSource } from "./Highlights";
import { COMMENTS_CHANGED } from "./useCommentCounts";

interface PageCommentsProps {
  ws: string;
  target: CommentTarget;
  /** The caller's role in the workspace: what they may do here (the hub checks it again). */
  role?: Access | null;
  /** The element that shows the page's text. */
  article: RefObject<HTMLElement | null>;
  source: PageSource;
}
/** from: where it was picked; from the page, the panel goes to the thread. */
interface Focus { thread: string; from: "page" | "panel" }

/** Another page starts over: its own threads, and nothing typed for the last one. */
export function PageComments(props: PageCommentsProps) {
  return <OnePage key={JSON.stringify([props.ws, props.target])} {...props} />;
}

function OnePage({ ws, target, role, article, source }: PageCommentsProps) {
  const { search, key: visit } = useLocation();
  const [threads, setThreads] = useState<CommentThread[]>();
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState(false);
  const [focus, setFocus] = useState<Focus>();
  const [draft, setDraft] = useState<CommentAnchor>();
  const turn = useRef(0);
  const text = JSON.stringify(source);

  async function load() {
    const mine = ++turn.current;
    try {
      const found = await listComments(ws, target, true);
      if (mine !== turn.current) return;
      setThreads(found);
      setError(undefined);
    } catch (e) {
      if (mine !== turn.current) return;
      const unread = e instanceof ApiError && e.status === 404;
      if (unread) setThreads(undefined);
      setError(unread ? undefined : messageOf(e));
    }
  }

  // The page's text says where the anchors are, and which are outdated.
  useEffect(() => {
    void load();
    return () => { turn.current++; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  const linked = new URLSearchParams(search).get("thread");
  const loaded = threads !== undefined;
  useEffect(() => {
    if (linked && threads?.some((t) => t.id === linked)) pickOnPage(linked);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linked, visit, loaded]);

  async function changed() {
    await load();
    window.dispatchEvent(new Event(COMMENTS_CHANGED));
  }

  function pickOnPage(thread: string) {
    setOpen(true);
    setFocus({ thread, from: "page" });
  }

  function pickInPanel(t: CommentThread) {
    setFocus({ thread: t.id, from: "panel" });
    const root = t.anchor && article.current && rootOf(article.current, source, t.anchor);
    const place = t.anchor && root ? placeOf(root, t.anchor) : undefined;
    const fold = place?.closest("details");
    if (fold) fold.open = true;
    place?.scrollIntoView({ block: "center" });
  }

  if (!threads && !error) return null;
  const count = threads?.filter((t) => t.state === "open").length ?? 0;
  return (
    <>
      <button type="button" className="btn" aria-expanded={open} aria-label={count ? `Comments, ${count} open` : "Comments"} onClick={() => setOpen(!open)}>
        <CommentIcon />{count || "Comment"}
      </button>
      {threads && (
        <Highlights
          article={article}
          source={source}
          threads={threads}
          focused={open ? focus?.thread : undefined}
          onPick={pickOnPage}
          onComment={(anchor) => { setDraft(anchor); setOpen(true); }}
        />
      )}
      {open && createPortal(
        <Screen id="SCR-COMMENT-PANEL">
          <Panel
            ws={ws} target={target} role={role} threads={threads ?? []} error={error} focus={focus} draft={draft}
            onDraft={setDraft} onPick={pickInPanel} onChanged={changed}
            onPosted={async (thread) => { setDraft(undefined); await changed(); setFocus({ thread, from: "panel" }); }}
            onResolved={async () => { setFocus(undefined); await changed(); }}
            onClose={() => setOpen(false)}
          />
        </Screen>,
        document.body,
      )}
    </>
  );
}

function Panel({ ws, target, role, threads, error, focus, draft, onDraft, onPick, onPosted, onChanged, onResolved, onClose }: {
  ws: string;
  target: CommentTarget;
  role?: Access | null;
  threads: CommentThread[];
  error?: string;
  focus?: Focus;
  /** The selected passage the new thread will be about; undefined: the whole page. */
  draft?: CommentAnchor;
  onDraft(anchor: CommentAnchor | undefined): void;
  onPick(thread: CommentThread): void;
  onPosted(thread: string): Promise<void>;
  onChanged(): Promise<void>;
  onResolved(): Promise<void>;
  onClose(): void;
}) {
  const [filters, setFilters] = useState({ outdated: false, resolved: false });
  const [visibility, setVisibility] = useState<ThreadVisibility>("members");
  // A group reader's thread is always shared, so only a member chooses (US-H6.4/AC3).
  const member = !!role && role !== "reader";
  const asked = member ? { visibility } : {};
  const shown = threads.filter((t) => t.state === "open" || filters[t.state] || t.id === focus?.thread);

  async function post(text: string) {
    const { thread } = await createComment(ws, { target, ...(draft ? { anchor: draft } : {}), ...asked }, text);
    await onPosted(thread);
  }

  return (
    <section className="comment-panel" aria-label="Comments">
      <div className="cm-head">
        <b>Comments</b>
        <button type="button" className="btn ghost icon-btn" aria-label="Close comments" onClick={onClose}><XIcon /></button>
      </div>
      <Composer ws={ws} at={{ target, ...asked }} label={draft ? "Comment on the selected text" : "Comment on this page"} action="Comment" focusOn={draft} onSubmit={post}>
        {draft && (
          <div className="cm-draft">
            <blockquote>{draft.quote}</blockquote>
            <button type="button" className="btn ghost small" onClick={() => onDraft(undefined)}>Comment on the whole page instead</button>
          </div>
        )}
        {member && (
          <label className="cm-who small">
            Seen by
            <select aria-label="Seen by" value={visibility} onChange={(e) => setVisibility(e.target.value as ThreadVisibility)}>
              <option value="members">Members only</option>
              <option value="shared">Shared: members and group readers</option>
            </select>
          </label>
        )}
      </Composer>
      <div className="cm-filters small" role="group" aria-label="Show also">
        {(["outdated", "resolved"] as const).map((state) => (
          <label key={state}>
            <input type="checkbox" checked={filters[state]} onChange={(e) => setFilters({ ...filters, [state]: e.target.checked })} />
            {state === "outdated" ? "Outdated" : "Resolved"} ({threads.filter((t) => t.state === state).length})
          </label>
        ))}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {!error && !shown.length && <p className="muted">No open threads on this page.</p>}
      <ul className="cm-threads">
        {shown.map((t) => (
          <Thread key={t.id} ws={ws} thread={t} member={member} moderator={role === "owner"} focus={focus?.thread === t.id ? focus : undefined} onPick={() => onPick(t)} onChanged={onChanged} onResolved={onResolved} />
        ))}
      </ul>
    </section>
  );
}

function Thread({ ws, thread, member, moderator, focus, onPick, onChanged, onResolved }: {
  ws: string;
  thread: CommentThread;
  member: boolean;
  /** Deletes others' comments too: a workspace owner, or an org admin, whose role is owner everywhere. */
  moderator: boolean;
  focus?: Focus;
  onPick(): void;
  onChanged(): Promise<void>;
  onResolved(): Promise<void>;
}) {
  const { user } = useSession();
  const card = useRef<HTMLLIElement>(null);
  const [replying, setReplying] = useState(false);
  const [editing, setEditing] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const resolved = thread.state === "resolved";

  useEffect(() => {
    if (focus?.from === "page") card.current?.focus();
  }, [focus]);

  async function run(task: () => Promise<unknown>) {
    setBusy(true);
    setError(undefined);
    try {
      await task();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  function remove(c: Comment) {
    if (window.confirm("Delete this comment?")) void run(async () => { await deleteComment(ws, c.id); await onChanged(); });
  }

  /** A click on the thread, but on none of its controls, goes to its passage. */
  function onClick(e: MouseEvent) {
    if (window.getSelection()?.isCollapsed === false) return;
    if (!(e.target as Element).closest("a, button, textarea, [role=option]")) onPick();
  }

  return (
    <li ref={card} className={`cm-thread${focus ? " on" : ""}`} tabIndex={-1} aria-current={focus ? "true" : undefined} onClick={onClick}>
      {thread.anchor && <button type="button" className="cm-quote" title="Show it on the page" onClick={onPick}>{thread.anchor.quote}</button>}
      <div className="cm-tags">
        {thread.state !== "open" && <span className="pill">{thread.state}</span>}
        {member && thread.visibility === "shared" && <span className="pill" title="Group readers of this page see it too">shared</span>}
        {resolved && <small className="muted">{thread.resolvedBy ? `by ${thread.resolvedBy.name}, ` : ""}{ago(thread.resolvedAt ?? undefined)}</small>}
      </div>
      {thread.comments.map((c) => {
        const mine = !c.deleted && !!user && c.author?.id === user.id;
        if (editing === c.id) {
          return (
            <Composer key={c.id} ws={ws} at={{ thread: thread.id }} label="Edit your comment" action="Save" text={c.text} mentions={c.mentions} focusOn={c.id} onCancel={() => setEditing(undefined)}
              onSubmit={async (text) => { await updateComment(ws, c.id, text); await onChanged(); setEditing(undefined); }} />
          );
        }
        return (
          <article key={c.id} className="cm-comment" aria-label={`Comment by ${c.author?.name ?? "an unknown user"}`}>
            <div className="cm-by">
              <b>{c.author?.name ?? "Unknown user"}</b>
              <small className="muted" title={new Date(c.createdAt).toLocaleString()}>{ago(c.createdAt)}{c.editedAt && !c.deleted ? " · edited" : ""}</small>
              {mine && <button type="button" className="link" disabled={busy} onClick={() => setEditing(c.id)}>Edit</button>}
              {!c.deleted && (mine || moderator) && <button type="button" className="link" disabled={busy} onClick={() => remove(c)}>Delete</button>}
            </div>
            {c.deleted ? <p className="muted"><em>deleted</em></p> : <CommentText text={c.text} mentions={c.mentions} />}
          </article>
        );
      })}
      {error && <p className="error" role="alert">{error}</p>}
      {replying ? (
        <Composer ws={ws} at={{ thread: thread.id }} label="Reply" action="Reply" focusOn={thread.id} onCancel={() => setReplying(false)}
          onSubmit={async (text) => { await createComment(ws, { thread: thread.id }, text); await onChanged(); setReplying(false); }} />
      ) : (
        <div className="inline">
          <button type="button" className="btn ghost small" onClick={() => setReplying(true)}>Reply</button>
          <button type="button" className="btn ghost small" disabled={busy} onClick={() => void run(async () => { await resolveThread(ws, thread.id, !resolved); await onResolved(); })}>
            {resolved ? "Reopen" : "Resolve"}
          </button>
        </div>
      )}
    </li>
  );
}
