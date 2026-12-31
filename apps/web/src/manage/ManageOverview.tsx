// SCR-MANAGE-OVERVIEW — a workspace's dashboard, the first section of SCR-MANAGE-SHELL (US-H7.8): what it holds, a
// getting-started checklist, its APIs and its public site; US-H9.2/AC3: its broken links. (API-WORKSPACE-OVERVIEW,
// API-SITE-SLUG-GET, API-WORKSPACE-LIST, API-LINK-REPORT)
import type { ComponentType } from "react";
import { Link, useParams } from "react-router-dom";
import * as api from "../api";
import { AlertCircleIcon, BarChartIcon, BookOpenIcon, CheckIcon, CodeIcon, CommentIcon, ExternalLinkIcon, FileTextIcon, GlobeIcon, ListIcon, PlusIcon, TrashIcon, UsersIcon } from "../Icon";
import { Layout } from "../Layout";
import { guideUrl } from "../portal/SideTree";
import { Screen } from "../Screen";
import { ago, atLeast, useLoad, useWorkspace } from "../util";
import { feedbackUrl } from "./FeedbackScreen";

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

function Stat({ label, value, note, to, icon: Icon, tone = "brand" }: {
  label: string;
  value: number;
  note?: string;
  to: string;
  icon: ComponentType<{ className?: string }>;
  tone?: "brand" | "info" | "purple" | "warn" | "neutral";
}) {
  return (
    <li>
      <Link className="stat" to={to} aria-label={`${label}: ${value}`}>
        <span className="stat-top">
          <span className="stat-label">{label}</span>
          <span className={`stat-icon tone-${tone}`} aria-hidden="true"><Icon /></span>
        </span>
        <span className="stat-value">{value}</span>
        {note && <span className="stat-note">{note}</span>}
      </Link>
    </li>
  );
}

export function ManageOverview() {
  const { ws = "" } = useParams();
  const workspace = useWorkspace(ws);
  const overview = useLoad(() => api.getOverview(ws), [ws]);
  const site = useLoad(() => api.getSite(ws).catch(() => null), [ws]);
  const links = useLoad(() => api.linkReport(ws), [ws]);
  const broken = links.data?.pages.reduce((n, p) => n + p.links.length, 0) ?? 0;
  const base = `/w/${api.enc(ws)}`;
  const role = workspace.data?.role;
  // US-H9.3/AC4: editors and owners read the insights.
  const insights = useLoad(() => (atLeast(role, "editor") ? api.insightReport(ws) : Promise.resolve(null)), [ws, role]);
  const o = overview.data;

  const steps = o
    ? [
        { done: o.guides.pages > 0, label: "Write the first guide page", hint: "Guides are Markdown pages in folders.", to: `${base}/manage/content` },
        { done: o.apis.length > 0, label: "Import an OpenAPI document", hint: "It builds the API Reference and its endpoints.", to: `${base}/manage/sources` },
        { done: o.members.total > 1, label: "Invite a teammate", hint: "Owners add members as viewer, editor or owner.", to: `${base}/manage/members` },
      ]
    : [];
  const done = steps.filter((s) => s.done).length;

  const maxViews = insights.data?.pages.reduce((m, p) => Math.max(m, p.views), 0) || 1;

  return (
    <Screen id="SCR-MANAGE-OVERVIEW">
      <Layout crumbs={[{ label: ws, to: `${base}/guides` }, { label: "Overview" }]} role={role}>
        <div className="head">
          <div>
            <h1>Overview</h1>
            <p className="muted">What {ws} holds and what is left to set up.</p>
          </div>
          <div className="inline">
            <Link className="btn" to={`${base}/guides`}><BookOpenIcon />Open the docs</Link>
            {atLeast(role, "editor") && <Link className="btn primary" to={`${base}/manage/content`}><PlusIcon />Write a page</Link>}
          </div>
        </div>
        {overview.error && <p className="error" role="alert">{overview.error}</p>}
        {!o && !overview.error && <p className="loading">Loading…</p>}
        {o && (
          <>
            <ul className="stats" aria-label="Workspace at a glance">
              <Stat label="Guide pages" value={o.guides.pages} note={plural(o.guides.folders, "folder")} to={`${base}/manage/content`} icon={FileTextIcon} tone="brand" />
              <Stat label="API sources" value={o.collections} note={`${o.apis.length} with an OpenAPI document`} to={`${base}/manage/sources`} icon={CodeIcon} tone="info" />
              <Stat label="Endpoints" value={o.endpoints} note={`in ${plural(o.apis.length, "API")}`} to={`${base}/api`} icon={ListIcon} tone="info" />
              <Stat label="Members" value={o.members.total} note={`${o.members.owner} owner · ${o.members.editor} editor · ${o.members.viewer} viewer`} to={`${base}/manage/members`} icon={UsersIcon} tone="purple" />
              <Stat label="Open feedback" value={o.feedback.open} note={`${o.feedback.up} helpful · ${o.feedback.down} not helpful`} to={`${base}/manage/feedback`} icon={CommentIcon} tone="warn" />
              <Stat label="In trash" value={o.trash} note="Restorable until purged" to={`${base}/manage/trash`} icon={TrashIcon} tone="neutral" />
            </ul>
            <div className="overview-grid">
              {done < steps.length && (
                <section className="card ov-card checklist" aria-labelledby="ov-start">
                  <div className="ov-card-head">
                    <h2 id="ov-start">Get started</h2>
                    <span className="pill">{done} of {steps.length} done</span>
                  </div>
                  <div className="progress" aria-hidden="true"><span style={{ width: `${(done / steps.length) * 100}%` }} /></div>
                  <ol>
                    {steps.map((s) => (
                      <li key={s.label} className={s.done ? "done" : undefined}>
                        <Link to={s.to}>
                          <span className="check">{s.done && <CheckIcon />}</span>
                          <span><b>{s.label}</b><small>{s.hint}</small></span>
                        </Link>
                      </li>
                    ))}
                  </ol>
                </section>
              )}
              <section className="card ov-card" aria-labelledby="ov-apis">
                <div className="ov-card-head">
                  <div className="ov-card-title"><CodeIcon className="icon ov-icon" /><h2 id="ov-apis">APIs</h2></div>
                  {o.apis.length > 0 && <span className="pill">{o.apis.length}</span>}
                </div>
                {o.apis.length === 0 ? (
                  <p className="muted">No OpenAPI document yet. <Link to={`${base}/manage/sources`}>Import one</Link> to build the API Reference.</p>
                ) : (
                  <ul className="ov-list">
                    {o.apis.map((a) => (
                      <li key={a.collection}>
                        <Link to={`${base}/c/${api.enc(a.collection)}/api`}>
                          <span className="ov-row-main"><b>{a.title}</b> <span className="pill mono">{a.version}</span></span>
                          <span className="muted small" title={new Date(a.syncedAt).toLocaleString()}>synced {ago(a.syncedAt)}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section className="card ov-card" aria-labelledby="ov-links">
                <div className="ov-card-head">
                  <div className="ov-card-title"><AlertCircleIcon className="icon ov-icon" /><h2 id="ov-links">Broken links</h2></div>
                  {links.data && <span className={`pill ${broken === 0 ? "ok-pill" : "bad-pill"}`}>{broken === 0 ? "Healthy" : broken}</span>}
                </div>
                {links.error ? (
                  <p className="error small" role="alert">{links.error}</p>
                ) : !links.data ? (
                  <p className="muted">Checking the links…</p>
                ) : broken === 0 ? (
                  <p className="muted">No broken link in {plural(links.data.checked, "page")}.</p>
                ) : (
                  <>
                    <p className="muted">{plural(broken, "broken link")} in {plural(links.data.pages.length, "page")} of {links.data.checked}.</p>
                    <ul className="ov-list link-list" aria-label="Pages with broken links">
                      {links.data.pages.slice(0, 10).map((p) => (
                        <li key={p.path}>
                          <Link to={guideUrl(ws, p.path)}>
                            <span className="ov-row-stack"><b>{p.title || p.path}</b><small className="muted">{p.links.join(", ")}</small></span>
                            <span className="pill bad-pill">{p.links.length}</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </section>
              {atLeast(role, "editor") && (
                <section className="card ov-card" aria-labelledby="ov-insights">
                  <div className="ov-card-head">
                    <div className="ov-card-title"><BarChartIcon className="icon ov-icon" /><h2 id="ov-insights">Insights</h2></div>
                    {insights.data && <span className="pill">{insights.data.days}d</span>}
                  </div>
                  {insights.error ? (
                    <p className="error small" role="alert">{insights.error}</p>
                  ) : !insights.data ? (
                    <p className="muted">Loading…</p>
                  ) : (
                    <>
                      <p className="muted">{plural(insights.data.views, "page view")} in the last {insights.data.days} days.</p>
                      {insights.data.pages.length > 0 && (
                        <ul className="ov-list link-list" aria-label="Most read pages">
                          {insights.data.pages.map((p) => (
                            <li key={`${p.target.kind}:${p.target.path}`}>
                              <Link to={feedbackUrl(ws, p.target)} className="insight-row">
                                <span className="ov-row-stack">
                                  <b>{p.target.path}</b>
                                  <small className="muted">{p.target.kind === "api" ? "API Reference" : "Guide"}</small>
                                  <span className="insight-bar" aria-hidden="true"><span style={{ width: `${Math.max(6, Math.round((p.views / maxViews) * 100))}%` }} /></span>
                                </span>
                                <span className="pill">{p.views}</span>
                              </Link>
                            </li>
                          ))}
                        </ul>
                      )}
                      <h3 className="ov-subhead">Searches with no result</h3>
                      {insights.data.misses.length === 0 ? (
                        <p className="muted small">None: every search in this workspace found something.</p>
                      ) : (
                        <ul className="ov-list link-list" aria-label="Searches with no result">
                          {insights.data.misses.map((m) => (
                            <li key={m.query} className="miss"><b>{m.query}</b><span className="pill">{m.count}</span></li>
                          ))}
                        </ul>
                      )}
                    </>
                  )}
                </section>
              )}
              <section className="card ov-card" aria-labelledby="ov-site">
                <div className="ov-card-head">
                  <div className="ov-card-title"><GlobeIcon className="icon ov-icon" /><h2 id="ov-site">Public site</h2></div>
                  {site.data && <span className={`pill ${site.data.publicDocs && site.data.url ? "ok-pill" : ""}`}>{site.data.publicDocs && site.data.url ? "Live" : "Off"}</span>}
                </div>
                {!site.data?.publicDocs ? (
                  <p className="muted">Public docs are off on this hub: only members and shared groups read these docs.</p>
                ) : site.data.url ? (
                  <p className="muted">Pages whose audience is Public are served at <a className="ov-site-url" href={site.data.url} target="_blank" rel="noreferrer">{site.data.url} <ExternalLinkIcon /></a></p>
                ) : (
                  <p className="muted">No site slug yet.</p>
                )}
                {role === "owner" && <div className="ov-card-foot"><Link className="btn small" to={`${base}/manage/settings`}>Site settings</Link></div>}
              </section>
            </div>
          </>
        )}
      </Layout>
    </Screen>
  );
}
