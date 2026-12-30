// SCR-NOTIFY-BELL — the header's bell (US-H6.5/AC5): how many notifications are unread, and the list of them; each opens its
// page at the thread (portal/comments/useThreadScroll.ts) and is then read. A click outside, or Escape, closes the list.
// Calls: API-NOTIFY-LIST, API-NOTIFY-READ.
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { listNotifications, readNotifications, type Notification } from "./api";
import { toolUrl } from "./beepost/url";
import { BellIcon } from "./Icon";
import { apiUrl, endpointUrl } from "./portal/apiref/api";
import type { CommentTarget } from "./portal/api";
import { guideUrl } from "./portal/SideTree";
import { Screen } from "./Screen";
import { ago, messageOf, useLoad } from "./util";

const POLL_MS = 60_000;
/** Sent once notifications are marked read: opening one may have put another page, with its own bell, in place of this one. */
const CHANGED = "hub:notifications";

function pageUrl(ws: string, t: CommentTarget): string {
  if (t.kind === "guide") return guideUrl(ws, t.path);
  if (t.kind === "notebook") return toolUrl(ws, t.collection, t.file);
  // A tag folder has no page of its own: its API's.
  if (!t.endpoint) return apiUrl(ws, t.api);
  const space = t.endpoint.indexOf(" ");
  return endpointUrl(ws, t.api, t.endpoint.slice(0, space), t.endpoint.slice(space + 1));
}

const pageName = (t: CommentTarget): string => (t.kind === "guide" ? t.path : t.kind === "notebook" ? t.file : t.endpoint ?? t.tag ?? t.api);

export function NotifyBell() {
  const inbox = useLoad(listNotifications, []);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  const box = useRef<HTMLDivElement>(null);
  const { reload } = inbox;
  const unread = inbox.data?.unread ?? 0;
  const list = inbox.data?.notifications ?? [];

  useEffect(() => {
    const timer = setInterval(reload, POLL_MS);
    window.addEventListener(CHANGED, reload);
    return () => {
      clearInterval(timer);
      window.removeEventListener(CHANGED, reload);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function toggle() {
    setError(undefined);
    if (!open) reload();
    setOpen(!open);
  }

  async function read(which: { id: string } | { all: true }) {
    try {
      await readNotifications(which);
      window.dispatchEvent(new Event(CHANGED));
    } catch (e) {
      setError(messageOf(e));
    }
  }

  const row = (n: Notification) => (
    <li key={n.id}>
      <Link
        to={`${pageUrl(n.workspace, n.target)}?thread=${encodeURIComponent(n.thread)}`}
        className={n.read ? undefined : "unread"}
        onClick={() => { setOpen(false); if (!n.read) void read({ id: n.id }); }}
      >
        <span><b>{n.from?.name ?? "Someone"}</b> {n.kind === "mention" ? "mentioned you" : "replied"} on {pageName(n.target)}</span>
        <small className="muted">{n.workspace} · {ago(n.createdAt)}</small>
      </Link>
    </li>
  );

  return (
    <div className="notify" ref={box}>
      <button type="button" className="btn ghost icon-btn" aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"} aria-expanded={open} onClick={toggle}>
        <BellIcon />
        {unread > 0 && <span className="notify-count" aria-hidden="true">{unread > 99 ? "99+" : unread}</span>}
      </button>
      {open && (
        <Screen id="SCR-NOTIFY-BELL">
          <section className="notify-panel" aria-label="Notifications">
            <div className="notify-head">
              <b>Notifications</b>
              {unread > 0 && <button type="button" className="btn ghost small" onClick={() => void read({ all: true })}>Mark all read</button>}
            </div>
            {(error ?? inbox.error) && <p className="error" role="alert">{error ?? inbox.error}</p>}
            {inbox.data && !list.length && <p className="muted">No notifications.</p>}
            <ul>{list.map(row)}</ul>
          </section>
        </Screen>
      )}
    </div>
  );
}
