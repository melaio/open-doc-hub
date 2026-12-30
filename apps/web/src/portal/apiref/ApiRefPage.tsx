// SCR-APIREF-OVERVIEW / SCR-APIREF-ENDPOINT — a collection's API Reference (US-H2.3), in the portal shell of US-H2.1.
// The overview: the API's description, base URLs, authentication and errors (AC2). An endpoint: method and path,
// authorizations, parameters (Path / Query / Header / Cookie / Body), responses with their schemas expanded and required
// fields marked (AC3), code samples and response examples in a panel beside the page (AC4) and Run in Beepost (AC5),
// which opens the request in SCR-BEEPOST-TOOL. Download OpenAPI and the sync time
// in the footer (AC6). Everything is built on the server from the stored document, never from the notebooks (AC7).
// US-H5.2/AC5: the sidebar marks audiences and its ⋯ menus open SCR-AUDIENCE-DIALOG (which makes its own calls).
// US-H6.6: the page's comment button opens SCR-COMMENT-PANEL (which makes its own calls); the sidebar counts open threads.
// Calls: API-APIREF-GET, API-APIREF-SPEC, API-WORKSPACE-LIST, API-COMMENT-COUNTS.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation, useParams } from "react-router-dom";
import { Markdown } from "../../Markdown";
import { Screen } from "../../Screen";
import { ago, useLoad, useWorkspace } from "../../util";
import { Outline } from "../Outline";
import { PortalShell } from "../PortalShell";
import { endpointOfRest, getApiPage, specUrl, type ApiInfo, type ApiOverview, type EndpointPage, type ParamIn } from "./api";
import { ApiSide } from "./ApiSide";
import { RunInBeepost } from "./RunInBeepost";
import { ResponseExamples, Samples } from "./Samples";
import { ParamList, Payload } from "./Schema";
import { CopyPage } from "../CopyPage";
import type { AudienceTarget, CommentTarget } from "../api";
import { AudienceDialog } from "../AudienceDialog";
import { PageComments } from "../comments/CommentPanel";
import { PageFeedback } from "../PageFeedback";
import { usePageView } from "../usePageView";
import { useCommentCounts } from "../comments/useCommentCounts";
import { useThreadScroll } from "../comments/useThreadScroll";

const PARAMS: [ParamIn, string][] = [["path", "Path"], ["query", "Query"], ["header", "Header"], ["cookie", "Cookie"]];

export function ApiRefPage() {
  const { ws = "", col = "", "*": rest = "" } = useParams();
  const { hash } = useLocation();
  const at = endpointOfRest(rest);
  const id = at ? `${at.method} ${at.path}` : undefined;
  const workspace = useWorkspace(ws);
  const page = useLoad(() => getApiPage(ws, col, id), [ws, col, id]);
  const article = useRef<HTMLElement>(null);
  const [dialog, setDialog] = useState<{ target: AudienceTarget; title: string }>();
  const data = page.data;
  // US-H5.3/AC4: a group reader reads the page; running it and its audience are for members.
  const member = workspace.data?.role !== "reader";
  // The last answer stays until the next one: show it only when it is the page asked for.
  const shown = data && (data.page.kind === "endpoint" ? data.page.id === id : !id) ? data : undefined;
  // US-H9.3/AC1: the view counts once the page is shown.
  usePageView(ws, shown ? { kind: "api", path: id ? `${col} ${id}` : col } : undefined);

  // An anchor (#authentication, #errors…) opens the page at that heading; another endpoint opens at the top.
  useEffect(() => {
    if (!shown) return;
    if (!hash) {
      window.scrollTo({ top: 0 });
      return;
    }
    let anchor = hash.slice(1);
    try {
      anchor = decodeURIComponent(anchor);
    } catch {
      // keep it as it is
    }
    document.getElementById(anchor)?.scrollIntoView();
  }, [shown, hash]);

  // US-H6.5/AC5: opened from a notification, at its thread's passage.
  const target: CommentTarget = { kind: "apiref", api: col, ...(id ? { endpoint: id } : {}) };
  useThreadScroll(ws, target, article, shown);
  const counts = useCommentCounts(ws, { kind: "apiref", api: col });
  const comments = shown && <PageComments ws={ws} target={target} role={workspace.data?.role} article={article} source={shown.markdown} />;

  return (
    <Screen id={id ? "SCR-APIREF-ENDPOINT" : "SCR-APIREF-OVERVIEW"}>
      <PortalShell
        ws={ws}
        tab="api"
        role={workspace.data?.role}
        side={<ApiSide ws={ws} col={col} api={data?.api} tree={data?.tree ?? []} current={id ?? ""} marks={data?.audiences} counts={counts} onAudience={member ? (target, title) => setDialog({ target, title }) : undefined} />}
        // An endpoint has its code panel beside it instead of the outline.
        outline={id ? undefined : shown ? <Outline article={article} content={shown} /> : null}
      >
        <article className={`doc apiref${id ? " endpoint" : ""}`} ref={article}>
          {page.error && <p className="error" role="alert">{page.error}</p>}
          {shown?.page.kind === "overview" && <OverviewView api={shown.api} page={shown.page} markdown={shown.markdown} canRun={member} comments={comments} />}
          {shown?.page.kind === "endpoint" && <EndpointView ws={ws} col={col} api={shown.api} page={shown.page} notebook={shown.page.notebook} markdown={shown.markdown} canRun={member} comments={comments} />}
          {/* US-H9.1: members rate the API's overview or the endpoint */}
          {shown && member && <PageFeedback ws={ws} target={{ kind: "api", path: id ? `${col} ${id}` : col }} />}
          {shown && (
            <footer className="apiref-foot muted small">
              <span>
                Synced <time dateTime={shown.api.syncedAt} title={new Date(shown.api.syncedAt).toLocaleString()}>{ago(shown.api.syncedAt)}</time>
                {` from ${shown.api.source ?? "an uploaded or pasted document"}`} · {shown.api.spec}
              </span>
              <a href={specUrl(ws, col)} download={shown.api.document}>Download OpenAPI</a>
            </footer>
          )}
        </article>
      </PortalShell>
      {dialog && <AudienceDialog ws={ws} target={dialog.target} title={dialog.title} onClose={() => setDialog(undefined)} onSaved={() => page.reload()} />}
    </Screen>
  );
}

/** comments: the page's comment button (US-H6.6); none on the public site, which has no comments. */
function Head({ ws, eyebrow, title, markdown, canRun, comments, children }: { ws: string; eyebrow: string; title: string; markdown: string; canRun: boolean; comments?: ReactNode; children?: ReactNode }) {
  return (
    <>
      <div className="eyebrow">{eyebrow}</div>
      <div className="head">
        <div className="title">
          <h1>{title}</h1>
          {children}
        </div>
        <div className="inline">
          {comments}
          {/* US-H2.4/AC1: the page as packages/openapi writes it in Markdown */}
          <CopyPage ws={ws} title={title} markdown={markdown} canRun={canRun} />
        </div>
      </div>
    </>
  );
}

export function OverviewView({ api, page, markdown, canRun, comments }: { api: ApiInfo; page: ApiOverview; markdown: string; canRun: boolean; comments?: ReactNode }) {
  return (
    <>
      <Head ws={api.workspace} eyebrow={`${api.category ? `${api.category} · ` : ""}${page.spec} · ${page.endpoints} endpoint${page.endpoints === 1 ? "" : "s"}`} title={page.title} markdown={markdown} canRun={canRun} comments={comments}>
        <span className="pill" title="Version">{page.version}</span>
      </Head>
      {page.description && <Markdown text={page.description} />}
      <h2 id="base-urls">Base URLs</h2>
      {page.servers.length ? (
        <ul className="servers">
          {page.servers.map((s) => <li key={s.url}><code>{s.url}</code>{s.description && <span className="muted"> — {s.description}</span>}</li>)}
        </ul>
      ) : <p className="muted">The document names no server.</p>}
      <h2 id="authentication">Authentication</h2>
      {page.auth.length ? (
        <table aria-label="Authentication">
          <thead><tr><th>Scheme</th><th>Type</th><th>Where</th><th>Default</th></tr></thead>
          <tbody>
            {page.auth.map((a) => (
              <tr key={a.scheme}>
                <td><code>{a.scheme}</code>{a.description && <div className="field-desc">{a.description}</div>}</td>
                <td>{a.type}</td>
                <td>{a.name ? <><code>{a.name}</code> {a.in}</> : a.in}</td>
                <td>{a.default ? "yes" : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="muted">No authentication.</p>}
      <h2 id="errors">Errors</h2>
      {page.errors.length ? (
        <table aria-label="Errors">
          <thead><tr><th>Status</th><th>Description</th><th>Endpoints</th></tr></thead>
          <tbody>
            {page.errors.map((e) => <tr key={e.status}><td><code>{e.status}</code></td><td>{e.description}</td><td>{e.endpoints}</td></tr>)}
          </tbody>
        </table>
      ) : <p className="muted">No error response is declared.</p>}
    </>
  );
}

export function EndpointView({ ws, col, api, page, notebook, markdown, canRun, comments }: { ws: string; col: string; api: ApiInfo; page: EndpointPage; notebook: string | null; markdown: string; canRun: boolean; comments?: ReactNode }) {
  const params = PARAMS.filter(([where]) => page.parameters[where].length);
  return (
    <div className="ep">
      <div className="ep-main">
        <Head ws={ws} eyebrow={page.folder.length ? page.folder.join(" / ") : api.title} title={page.name} markdown={markdown} canRun={canRun} comments={comments}>
          {page.deprecated && <span className="pill">deprecated</span>}
        </Head>
        {page.description && <Markdown text={page.description} />}
        <RunInBeepost ws={ws} col={col} notebook={notebook} method={page.method} path={page.path} servers={page.servers ?? []} canRun={canRun} />
        <h2 id="authorizations">Authorizations</h2>
        {page.authorizations.length ? (
          <ul className="schema">
            {page.authorizations.map((a) => (
              <li key={a.scheme} className="field">
                <div className="field-head">
                  <strong>{a.type}</strong>
                  {a.name && <> in the <code>{a.name}</code> {a.in}</>}{" "}
                  {a.required ? <span className="req">required</span> : <span className="muted small">optional</span>}
                  {!!a.scopes?.length && <span className="muted small"> · scopes: {a.scopes.join(", ")}</span>}
                </div>
                {a.description && <div className="field-desc">{a.description}</div>}
              </li>
            ))}
          </ul>
        ) : <p className="muted">No authorization.</p>}
        <h2 id="parameters">Parameters</h2>
        {!params.length && !page.body && <p className="muted">No parameters.</p>}
        {params.map(([where, label]) => (
          <section key={where} aria-label={`${label} parameters`}>
            <h3 id={`parameters-${where}`}>{label}</h3>
            <ParamList params={page.parameters[where]} />
          </section>
        ))}
        {page.body && (
          <section aria-label="Request body">
            <h3 id="parameters-body">Body</h3>
            <p>
              <span className="pill">{page.body.contentType}</span>
              {page.body.required && <> <span className="req">required</span></>}
            </p>
            {page.body.description && <p className="field-desc">{page.body.description}</p>}
            <Payload schema={page.body.schema} example={page.body.example} />
          </section>
        )}
        <h2 id="responses">Responses</h2>
        {page.responses.map((r) => (
          <section key={r.status} aria-label={`Response ${r.status}`}>
            <h3 id={`response-${r.status.toLowerCase()}`}><span className={`st st-${r.status.slice(0, 1)}`}>{r.status}</span>{r.description ? ` ${r.description}` : ""}</h3>
            {r.contentType && <p><span className="pill">{r.contentType}</span></p>}
            {/* The example sits in the code panel beside the page. */}
            <Payload schema={r.schema} />
          </section>
        ))}
      </div>
      <aside className="ep-code">
        <Samples samples={page.samples} />
        <ResponseExamples key={page.id} responses={page.responses} />
      </aside>
    </div>
  );
}
