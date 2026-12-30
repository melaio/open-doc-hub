// The Approve button of SCR-SPEC-PULL (US-H11.8) with its confirmation: marks the pull request's draft specs approved and approves
// it, with the member's own forge account. (API-SPECPULL-APPROVE, API-FORGE-LIST, API-FORGE-CONNECT)
import { useEffect, useId, useState, type FormEvent } from "react";
import { useLocation } from "react-router-dom";
import { ApiError, connectForgeUrl, listForges } from "../api";
import { messageOf, useLoad } from "../util";
import { approveSpecPull, type SpecApproval, type SpecPullSpec, type SpecPullView } from "./api";

export const FORGE: Record<SpecPullView["forge"], string> = { github: "GitHub", gitlab: "GitLab" };

/** What the last try left to say; of a refused approval also the commit that was read. */
type Outcome = { error: string } | { moved: string } | (SpecApproval & { read: string });

/** AC6: what no account can change. */
function closedTo(pull: SpecPullView): string | undefined {
  if (pull.fork) return "It comes from a fork, and the hub can't write to a fork's branch.";
  if (pull.state !== "open") return `It is ${pull.state}.`;
  return undefined;
}

export function Approve({ ws, repo, pull, reload }: { ws: string; repo: string; pull: SpecPullView; reload(): void }) {
  const forges = useLoad(listForges, []);
  const { pathname, search } = useLocation();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>();
  const why = useId();
  const forge = FORGE[pull.forge];

  // A newly read page answers what was said about the one before, but for an approval its commit still waits for.
  useEffect(() => setOutcome((o) => (o && "refused" in o && [o.commit, o.read].includes(pull.commit) ? o : undefined)), [pull]);

  async function approve(commit: string, specs: string[]) {
    setBusy(true);
    try {
      const done = await approveSpecPull(ws, repo, String(pull.number), commit, specs);
      setOutcome(done.refused === null ? undefined : { ...done, read: pull.commit });
      reload();
    } catch (e) {
      const { moved, written } = e instanceof ApiError ? e.body : {};
      const kept = typeof written === "string" ? ` The hub's commit ${written.slice(0, 7)} is on the branch.` : "";
      setOutcome(moved ? { moved: `${messageOf(e)}${kept} Reload to read what is new.` } : { error: messageOf(e) });
      // The forge may have just refused the account.
      forges.reload();
    } finally {
      setBusy(false);
      setAsking(false);
    }
  }

  const here = forges.data?.forges.find((f) => f.kind === pull.forge);
  const account = here?.account && !here.account.disconnected ? here.account : undefined;
  const never = closedTo(pull);
  if (!never && forges.error) return <p className="error" role="alert">{forges.error}</p>;
  if (!never && !forges.data) return null;
  const reason = never
    ?? (!here ? `${forge} isn't set up on this hub: ask an org admin.` : undefined)
    ?? (pull.forge === "github" && account?.login.toLowerCase() === pull.author.toLowerCase() ? "It is your own, and GitHub doesn't let its author approve it." : undefined);
  const refused = outcome && "refused" in outcome ? outcome : undefined;

  return (
    <>
      {outcome && "error" in outcome && <p className="error" role="alert">{outcome.error}</p>}
      {outcome && "moved" in outcome && (
        <div className="banner warn" role="alert">
          <span>{outcome.moved}</span>
          <button type="button" className="btn" onClick={reload}>Reload</button>
        </div>
      )}
      {refused && (
        <p className="error" role="alert">
          {`${refused.written ? `Commit ${refused.commit.slice(0, 7)} marks the specs approved, but ` : ""}${forge} refused the approval: ${refused.refused}`}
        </p>
      )}
      <div className="inline">
        {!reason && !account && <a className="btn primary" href={connectForgeUrl(pull.forge, `${pathname}${search}`)}>Connect {forge}</a>}
        {!reason && !account && <span className="muted">to approve in your own name.</span>}
        {!reason && account && refused && (
          // The drafts are approved in that commit: only the approval is left (AC5).
          <button type="button" className="btn primary" disabled={busy} onClick={() => void approve(refused.commit, [])}>Approve again</button>
        )}
        {(reason || (account && !refused)) && (
          <button type="button" className="btn primary" disabled={!!reason || busy} aria-describedby={reason && why} onClick={() => setAsking(true)}>Approve</button>
        )}
        {reason && <span id={why} className="muted">{reason}</span>}
      </div>
      {asking && account && (
        <Confirm pull={pull} login={account.login} busy={busy} onClose={() => setAsking(false)} onApprove={(specs) => void approve(pull.commit, specs)} />
      )}
    </>
  );
}

/** AC2: the drafts to mark approved, all selected at first. */
function Confirm({ pull, login, busy, onClose, onApprove }: {
  pull: SpecPullView; login: string; busy: boolean; onClose(): void; onApprove(specs: string[]): void;
}) {
  const [drafts] = useState<SpecPullSpec[]>(() => pull.specs.filter((s) => s.change !== "removed" && s.status === "draft"));
  const [left, setLeft] = useState<string[]>([]);
  const picked = drafts.map((s) => s.path).filter((p) => !left.includes(p));
  const title = `Approve #${pull.number} on ${FORGE[pull.forge]}`;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, busy]);

  function submit(e: FormEvent) {
    e.preventDefault();
    onApprove(picked);
  }
  return (
    <div className="search-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <form className="audience-dialog" role="dialog" aria-modal="true" aria-label={title} onSubmit={submit}>
        <h2>{title}</h2>
        {drafts.length > 0 && (
          <fieldset disabled={busy}>
            <legend>These specs become approved</legend>
            {drafts.map((s) => (
              <label key={s.path} className="choice">
                <input
                  type="checkbox"
                  checked={!left.includes(s.path)}
                  onChange={(e) => { const on = e.target.checked; setLeft((l) => (on ? l.filter((p) => p !== s.path) : [...l, s.path])); }}
                /> {[s.id, s.title].filter(Boolean).join(" — ")}
              </label>
            ))}
          </fieldset>
        )}
        <p className="muted">
          {picked.length
            ? `One commit on ${pull.source} changes their status, then the pull request is approved, both as ${login}.`
            : `No spec changes its status: only the pull request is approved, as ${login}.`}
        </p>
        <div className="inline actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? "Approving…" : "Approve"}</button>
        </div>
      </form>
    </div>
  );
}
