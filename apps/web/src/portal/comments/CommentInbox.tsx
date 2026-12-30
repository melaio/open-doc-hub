// SCR-COMMENT-INBOX — the workspace's comment threads in one list (US-H6.7): by state (open, outdated, orphaned,
// resolved; default: every thread but resolved) and by mine (threads the caller started, replied to or is @mentioned
// in), newest activity first, 50 a page. Each row has the page's title, the thread's quote if it has one, and its last
// comment, and opens the page at the thread; an orphaned thread, whose page is gone, opens in the list instead, with all
// its comments, read-only.
// Calls: API-COMMENT-INBOX.
import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { toolUrl } from "../../beepost/url";
import { Screen } from "../../Screen";
import { ago, messageOf, useWorkspace } from "../../util";
import { listInbox, type CommentTarget, type InboxThread, type ThreadState } from "../api";
import { apiUrl, endpointUrl } from "../apiref/api";
import { PortalShell } from "../PortalShell";
import { guideUrl } from "../SideTree";
import { CommentText } from "./CommentText";

const STATES: { value: ThreadState | ""; label: string }[] = [
  { value: "", label: "Open, outdated and orphaned" },
  { value: "open", label: "Open" },
  { value: "outdated", label: "Outdated" },
  { value: "orphaned", label: "Orphaned" },
  { value: "resolved", label: "Resolved" },
];

function pageUrl(ws: string, t: CommentTarget): string {
  if (t.kind === "guide") return guideUrl(ws, t.path);
  if (t.kind === "notebook") return toolUrl(ws, t.collection, t.file);
  // A tag folder has no page of its own: its API's.
  if (!t.endpoint) return apiUrl(ws, t.api);
  const space = t.endpoint.indexOf(" ");
  return endpointUrl(ws, t.api, t.endpoint.slice(0, space), t.endpoint.slice(space + 1));
}

function Row({ ws, thread }: { ws: string; thread: InboxThread }) {
  const [open, setOpen] = useState(false);
  const title = thread.title ?? "A page that was removed";
  const comments = open && thread.comments ? thread.comments : [thread.last];
  return (
    <li className="ci-row cm-thread">
      <div className="ci-row-head">
        {thread.target
          ? <Link to={`${pageUrl(ws, thread.target)}?thread=${encodeURIComponent(thread.id)}`}>{title}</Link>
          : <button type="button" className="link" aria-expanded={open} onClick={() => setOpen(!open)}>{title}</button>}
        {thread.state !== "open" && <span className="pill">{thread.state}</span>}
        {!thread.target && <small className="muted">Its page is gone: read-only</small>}
      </div>
      {thread.anchor && <blockquote className="cm-quote">{thread.anchor.quote}</blockquote>}
      {comments.map((c) => (
        <div key={c.id} className="cm-comment">
          <div className="cm-by">
            <b>{c.author?.name ?? "Unknown user"}</b>
            <small className="muted">{ago(c.createdAt)}</small>
          </div>
          {c.deleted ? <p className="muted"><em>deleted</em></p> : <CommentText text={c.text} mentions={c.mentions} />}
        </div>
      ))}
    </li>
  );
}

export function CommentInbox() {
  const { ws = "" } = useParams();
  const workspace = useWorkspace(ws);
  const role = workspace.data?.role;
  const [state, setState] = useState<ThreadState | "">("");
  const [mine, setMine] = useState(false);
  const [threads, setThreads] = useState<InboxThread[]>();
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const turn = useRef(0);

  async function load(offset: number, append: boolean) {
    const mark = ++turn.current;
    setBusy(true);
    try {
      const found = await listInbox(ws, { state: state || undefined, mine, offset });
      if (mark !== turn.current) return;
      setThreads((prev) => (append ? [...(prev ?? []), ...found.threads] : found.threads));
      setMore(found.more);
      setError(undefined);
    } catch (e) {
      if (mark !== turn.current) return;
      setError(messageOf(e));
    } finally {
      if (mark === turn.current) setBusy(false);
    }
  }

  useEffect(() => {
    setThreads(undefined);
    void load(0, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ws, state, mine]);

  return (
    <Screen id="SCR-COMMENT-INBOX">
      <PortalShell ws={ws} tab="guides" role={role} side={<p className="muted">This workspace's comment threads, by state.</p>}>
        <section className="comment-inbox" aria-label="Comments">
          <h1>Comments</h1>
          <div className="ci-filters" role="group" aria-label="Filter">
            <label>
              State
              <select aria-label="State" value={state} onChange={(e) => setState(e.target.value as ThreadState | "")}>
                {STATES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </label>
            <label>
              <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />
              Mine: I started it, replied, or am mentioned
            </label>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          {threads && !threads.length && <p className="muted">No threads.</p>}
          <ul className="ci-threads cm-threads">
            {threads?.map((t) => <Row key={t.id} ws={ws} thread={t} />)}
          </ul>
          {more && (
            <button type="button" className="btn" disabled={busy} onClick={() => void load(threads?.length ?? 0, true)}>
              Load more
            </button>
          )}
        </section>
      </PortalShell>
    </Screen>
  );
}
