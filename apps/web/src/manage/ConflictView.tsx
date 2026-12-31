// US-H7.7/AC3 — SCR-MANAGE-CONTENT's view of a save the git repository refused: someone changed the same lines there. The
// hub kept the repository's version and nothing was pushed; this shows that version beside the user's text, and saves the
// resolved text on the repository's version (API-GUIDE-SAVE).
// Calls: API-GUIDE-SAVE.
import { useState } from "react";
import { ApiError } from "../api";
import { saveGuide, type GuideConflict, type GuideSaved } from "../portal/api";
import { messageOf } from "../util";

/** The conflict an API-GUIDE-SAVE error carries; undefined for any other error (a stale version's 409 included). */
export function conflictOf(e: unknown): GuideConflict | undefined {
  if (!(e instanceof ApiError) || e.status !== 409) return undefined;
  const c = e.body.conflict;
  if (!c || typeof c !== "object") return undefined;
  const v = c as Record<string, unknown>;
  const text = (x: unknown): string | null => (typeof x === "string" ? x : null);
  return { path: text(v.path), remote: text(v.remote), mine: text(v.mine), version: text(v.version) };
}

interface ConflictProps {
  ws: string;
  path: string;
  conflict: GuideConflict;
  /** The resolved text was saved: the hub's answer and the text. */
  onResolved(saved: GuideSaved, text: string): void;
  /** The user's text is dropped: the editor shows the repository's version. */
  onDiscard(): void;
}

export function ConflictView({ ws, path, conflict, onResolved, onDiscard }: ConflictProps) {
  const [text, setText] = useState(conflict.mine ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function save() {
    if (conflict.version === null) return;
    setBusy(true);
    setError(undefined);
    try {
      onResolved(await saveGuide(ws, path, text, conflict.version), text);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card conflict" aria-label="Conflict">
      <p className="banner warn" role="alert">
        Someone changed the same lines in the repository. Nothing was pushed: the page now holds the repository's version.
        Resolve the text below and save it.
      </p>
      <div className="page-panes conflict-panes">
        <figure className="conflict-box">
          <figcaption>Repository's version</figcaption>
          <pre aria-label="Repository's version">{conflict.remote ?? "(deleted in the repository)"}</pre>
        </figure>
        <figure className="conflict-box">
          <figcaption>Your version</figcaption>
          <pre aria-label="Your version">{conflict.mine ?? ""}</pre>
        </figure>
      </div>
      <label className="conflict-field">
        <span>Resolved text</span>
        <textarea rows={12} value={text} disabled={busy} onChange={(e) => setText(e.target.value)} />
      </label>
      <div className="inline conflict-actions">
        <button type="button" className="btn small" disabled={busy || conflict.remote === null} onClick={() => setText(conflict.remote ?? "")}>Use theirs</button>
        <button type="button" className="btn small" disabled={busy} onClick={() => setText(conflict.mine ?? "")}>Use mine</button>
        <button type="button" className="btn primary" disabled={busy || conflict.version === null} onClick={() => void save()}>Save resolved</button>
        <button type="button" className="btn small danger" disabled={busy} onClick={onDiscard}>Discard mine</button>
      </div>
      {conflict.version === null && <p className="muted">The page was deleted in the repository: create it again to keep your text.</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
