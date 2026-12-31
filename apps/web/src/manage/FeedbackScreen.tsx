// SCR-MANAGE-FEEDBACK — readers' page feedback in SCR-MANAGE-SHELL (US-H9.1/AC3, AC4): each rated page with its 👍 and
// 👎, the most 👎 first, and the comments to act on, which an editor marks done or reopens. Viewers see why it is empty.
// (API-FEEDBACK-LIST, API-FEEDBACK-UPDATE, API-WORKSPACE-LIST)
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import * as api from "../api";
import { CommentIcon } from "../Icon";
import { Layout } from "../Layout";
import { apiUrl, endpointUrl } from "../portal/apiref/api";
import { guideUrl } from "../portal/SideTree";
import { Screen } from "../Screen";
import { ago, atLeast, messageOf, useLoad, useWorkspace } from "../util";

type Filter = "open" | "done" | "all";
const FILTERS: readonly { id: Filter; label: string }[] = [{ id: "open", label: "Open" }, { id: "done", label: "Done" }, { id: "all", label: "All" }];

/** Where a target's page is: a guide, an API's overview, or one of its endpoints ("billing GET /v1/carts"). */
export function feedbackUrl(ws: string, t: api.FeedbackTarget): string {
  if (t.kind === "guide") return guideUrl(ws, t.path);
  const [col = "", method, ...rest] = t.path.split(" ");
  return method && rest.length ? endpointUrl(ws, col, method, rest.join(" ")) : apiUrl(ws, col);
}

export function FeedbackScreen() {
  const { ws = "" } = useParams();
  const workspace = useWorkspace(ws);
  const canRead = atLeast(workspace.data?.role, "editor");
  const [filter, setFilter] = useState<Filter>("open");
  const feedback = useLoad(async () => (canRead ? api.listFeedback(ws, filter === "all" ? undefined : filter) : undefined), [ws, filter, canRead]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const data = feedback.data;

  async function mark(id: string, status: "open" | "done") {
    setBusy(id);
    setError(undefined);
    try {
      await api.setFeedbackStatus(ws, id, status);
      feedback.reload();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(undefined);
    }
  }

  const shown = error ?? feedback.error;
  return (
    <Screen id="SCR-MANAGE-FEEDBACK">
      <Layout crumbs={[{ label: ws, to: `/w/${api.enc(ws)}/guides` }, { label: "Feedback" }]} role={workspace.data?.role}>
        <div className="head">
          <div>
            <h1>Feedback</h1>
            <p className="muted">What readers say about the docs: each page's rating, and what they found missing or wrong.</p>
          </div>
        </div>
        {workspace.data && !canRead && (
          <div className="empty-state">
            <CommentIcon className="icon empty-icon" />
            <p className="muted">Only editors and owners read page feedback.</p>
          </div>
        )}
        {shown && <p className="error" role="alert">{shown}</p>}
        {data && (
          <div className="section-stack">
            <section className="section-card">
              <div className="section-card-head">
                <div>
                  <h2>Pages</h2>
                  <p>Pages ranked by reader ratings, with the most unhelpful first.</p>
                </div>
                {data.pages.length > 0 && <span className="pill">{data.pages.length}</span>}
              </div>
              <div className="section-card-body">
                {data.pages.length === 0 ? (
                  <div className="empty-state">
                    <p className="muted">No page has been rated yet: members rate a page at its end.</p>
                  </div>
                ) : (
                  <div className="table-wrap">
                    <table aria-label="Rated pages">
                      <thead>
                        <tr><th>Page</th><th>Helpful</th><th>Not helpful</th><th>Comments</th><th>Last</th></tr>
                      </thead>
                      <tbody>
                        {data.pages.map((p) => (
                          <tr key={`${p.target.kind}:${p.target.path}`}>
                            <td><Link to={feedbackUrl(ws, p.target)}>{p.target.path}</Link> <span className="pill">{p.target.kind}</span></td>
                            <td><span className="pill ok-pill">{p.up}</span></td>
                            <td><span className={`pill${p.down > 0 ? " bad-pill" : ""}`}>{p.down}</span></td>
                            <td>{p.comments}</td>
                            <td className="muted" title={new Date(p.last).toLocaleString()}>{ago(p.last)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </section>
            <section className="section-card">
              <div className="section-card-head">
                <div>
                  <h2>Comments</h2>
                  <p>Reader notes to review and mark done.</p>
                </div>
                <div className="tabs" role="tablist" aria-label="Show comments">
                  {FILTERS.map((f) => (
                    <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</button>
                  ))}
                </div>
              </div>
              <div className="section-card-body">
                {data.entries.length === 0 ? (
                  <div className="empty-state">
                    <p className="muted">No comments here.</p>
                  </div>
                ) : (
                  <ul className="fb-list" aria-label="Comments">
                    {data.entries.map((e) => (
                      <li key={e.id} className={`card fb-entry${e.status === "done" ? " done" : ""}`}>
                        <div className="fb-meta">
                          <span role="img" aria-label={e.helpful ? "Helpful" : "Not helpful"}>{e.helpful ? "👍" : "👎"}</span>
                          <Link to={feedbackUrl(ws, e.target)}><b>{e.target.path}</b></Link>
                          <span className="muted small" title={new Date(e.at).toLocaleString()}>{e.user ? e.user.name || e.user.email : "A removed user"} · {ago(e.at)}</span>
                          <span className="grow" />
                          <button type="button" className="btn small" disabled={busy === e.id} onClick={() => void mark(e.id, e.status === "open" ? "done" : "open")}>
                            {e.status === "open" ? "Mark done" : "Reopen"}
                          </button>
                        </div>
                        <p className="fb-text">{e.comment}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          </div>
        )}
      </Layout>
    </Screen>
  );
}
