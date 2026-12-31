// SCR-PUBLISH-HISTORY — US-H5.6/AC3: in SCR-WORKSPACE-SETTINGS, an owner reads who changed which audience, page slug
// or site slug and when, from what to what, newest first, 50 a page (API-PUBLISH-HISTORY). A deleted group shows as
// "deleted group"; an offboarded user keeps their name.
import { useState } from "react";
import * as api from "../api";
import { Screen } from "../Screen";
import { useLoad } from "../util";

const AUDIENCE_LABEL: Record<string, string> = { members: "Members", public: "Public", groups: "Groups" };
const CHANGE_LABEL: Record<api.PublishEntry["kind"], string> = { audience: "Audience", slug: "Slug", site: "Site slug" };

/** Who made the change: their name (else email), marked when they were offboarded. */
export function whoOf(user: api.PublishEntry["user"]): string {
  if (!user) return "unknown user";
  return `${user.name || user.email}${user.disabled ? " (offboarded)" : ""}`;
}

/** What changed: the site, all guides, a guide page or folder, an API, one of its tag folders or endpoints. */
export function targetOf(t: Record<string, string>): string {
  switch (t.type) {
    case "site": return "Public site";
    case "guides": return "All guides";
    case "page": return `Page ${t.path}`;
    case "folder": return `Folder ${t.path}`;
    case "api": return `API ${t.api}`;
    case "tag": return `Tag folder ${t.path} of ${t.api}`;
    case "endpoint": return `${t.path} of ${t.api}`;
    default: return JSON.stringify(t);
  }
}

/** A value as the table shows it. */
export function valueOf(kind: api.PublishEntry["kind"], v: api.PublishEntry["old"]): string {
  if (!v) return kind === "audience" ? "No own setting" : "None";
  if ("audience" in v) {
    const label = AUDIENCE_LABEL[v.audience] ?? v.audience;
    return v.audience === "groups" ? `${label}: ${v.groups.map((g) => g.name ?? "deleted group").join(", ")}` : label;
  }
  if (!v.slug) return "None";
  return v.own ? v.slug : `${v.slug} (default)`;
}

export function PublishHistory({ ws }: { ws: string }) {
  const [page, setPage] = useState(1);
  const history = useLoad(() => api.publishHistory(ws, page), [ws, page]);
  const entries = history.data?.entries;
  return (
    <Screen id="SCR-PUBLISH-HISTORY">
      <section className="section-card" aria-label="Publish history">
        <div className="section-card-head">
          <div>
            <h2>Publish history</h2>
            <p>Who changed an audience, a page slug or the site slug, and when.</p>
          </div>
        </div>
        <div className="section-card-body">
          {history.error && <p className="error small" role="alert">{history.error}</p>}
          {entries?.length === 0 && (
            <div className="empty-state">
              <p className="muted">{page === 1 ? "No changes yet." : "No older changes."}</p>
            </div>
          )}
          {!!entries?.length && (
            <div className="table-wrap">
              <table aria-label="Publish history">
                <thead>
                  <tr><th>When</th><th>Who</th><th>Change</th><th>Target</th><th>From</th><th>To</th></tr>
                </thead>
                <tbody>
                  {entries.map((e, i) => (
                    <tr key={`${e.at}-${i}`}>
                      <td className="muted">{new Date(e.at).toLocaleString()}</td>
                      <td title={e.user?.email}>{whoOf(e.user)}</td>
                      <td><span className="pill">{CHANGE_LABEL[e.kind] ?? e.kind}</span></td>
                      <td>{targetOf(e.target)}</td>
                      <td>{valueOf(e.kind, e.old)}</td>
                      <td>{valueOf(e.kind, e.new)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {history.data && (page > 1 || history.data.next) && (
            <div className="inline">
              <button type="button" className="btn small" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Newer</button>
              <button type="button" className="btn small" disabled={!history.data.next} onClick={() => setPage((p) => p + 1)}>Older</button>
            </div>
          )}
        </div>
      </section>
    </Screen>
  );
}
