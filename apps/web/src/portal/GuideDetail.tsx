// SCR-GUIDE-DETAIL — a guide in the docs portal (US-H2.1): the top tabs and the sidebar tree with the page highlighted
// and its groups unfolded (AC2), the rendered page with an anchor on every heading (AC4) and its api: links (AC7), and
// the On this page outline (AC3). An editor edits the page in place and saves it with its version; on a 409 the edit
// stays and the screen offers to reload or overwrite. A viewer sees no Edit button (AC5).
// UC-004: an editor outside a folder's groups gets no Edit and no Move… on its pages and on the folder.
// US-H5.2/AC5: the ⋯ menus of the page and of each folder open SCR-AUDIENCE-DIALOG and, for an editor, Move….
// US-H6.6: the page's comment button opens SCR-COMMENT-PANEL (which makes its own calls); the tree counts open threads.
// US-H7.3/AC5: the page's relative links open the pages the hub resolves them to.
// US-H7.4/AC2: its images and files next to it load through API-GUIDE-ASSET.
// A site in several languages has a tab for each space and links to its other languages, as on SCR-PUBLIC-DOCS
// (spaces.ts); the sidebar keeps the ⋯ menu of the language's folder and of the space's.
// Calls: API-GUIDE-TREE, API-GUIDE-GET, API-GUIDE-SAVE, API-GUIDE-ENDPOINTS, API-WORKSPACE-LIST, API-GUIDE-MOVE,
// API-GUIDE-LINKS, API-GUIDE-ASSET, API-COMMENT-COUNTS.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Components, Options } from "react-markdown";
import { Link, Navigate, useLocation, useNavigate, useParams } from "react-router-dom";
import { ApiError } from "../api";
import { PencilIcon } from "../Icon";
import { Markdown } from "../Markdown";
import { Screen } from "../Screen";
import { atLeast, messageOf, useLoad, useWorkspace } from "../util";
import { getGuide, getGuideTree, listEndpoints, moveGuide, saveGuide, type AudienceTarget, type Guide, type GuideGroup } from "./api";
import { AudienceDialog } from "./AudienceDialog";
import { MoreMenu, type MoreItem } from "./MoreMenu";
import { endpointKey, guideMarkdown } from "./markdown";
import { PageComments } from "./comments/CommentPanel";
import { useCommentCounts } from "./comments/useCommentCounts";
import { useThreadScroll } from "./comments/useThreadScroll";
import { CodeBlock } from "./code/CodeBlock";
import { Diagram } from "./code/Diagram";
import { CopyPage } from "./CopyPage";
import { PageFeedback } from "./PageFeedback";
import { usePageView } from "./usePageView";
import { Outline } from "./Outline";
import { PortalShell } from "./PortalShell";
import { AudienceMark, CommentCount, firstPage, guideUrl, isClosed, SideTree, trail } from "./SideTree";
import { pagesIn, spacesOf } from "./spaces";
import { useGuideLinks } from "./useGuideLinks";
import { InLink, ZoomImage } from "./ZoomImage";

interface HastNode { type: string; tagName?: string; value?: string; properties?: { className?: unknown }; children?: HastNode[] }
const hastText = (n: HastNode): string => n.value ?? (n.children ?? []).map(hastText).join("");

/** In-app links (an api: link's API Reference page) stay in the single-page app; a fenced block is a code box, and a
 *  ```mermaid one a diagram. An image opens SCR-IMAGE-PREVIEW, unless it is a link's. */
export const components: Components = {
  a: ({ href = "", children, node: _node, ...rest }) => {
    const content = <InLink.Provider value={true}>{children}</InLink.Provider>;
    // US-H7.4: a file next to the page (/api/…) is no screen of the app.
    return href.startsWith("/") && !href.startsWith("/api/") ? <Link to={href} {...rest}>{content}</Link> : <a href={href} {...rest}>{content}</a>;
  },
  img: ({ node: _node, ...rest }) => <ZoomImage {...rest} />,
  pre: ({ node, children }) => {
    const code = (node as unknown as HastNode | undefined)?.children?.find((c) => c.type === "element" && c.tagName === "code");
    if (!code) return <pre>{children}</pre>;
    const cn = code.properties?.className;
    const lang = (Array.isArray(cn) ? cn.map(String) : []).find((c) => c.startsWith("language-"))?.slice("language-".length);
    const text = hastText(code).replace(/\n$/, "");
    return lang === "mermaid" ? <Diagram source={text} /> : <CodeBlock code={text} lang={lang} />;
  },
};

export function GuideDetail() {
  const { ws = "", "*": path = "" } = useParams();
  const { hash } = useLocation();
  const workspace = useWorkspace(ws);
  const role = workspace.data?.role;
  const canEdit = atLeast(role, "editor");
  const tree = useLoad(() => getGuideTree(ws), [ws]);
  const endpoints = useLoad(() => listEndpoints(ws), [ws]);
  const [guide, setGuide] = useState<Guide>();
  const [draft, setDraft] = useState<string>();
  const [error, setError] = useState<string>();
  const [conflict, setConflict] = useState(false);
  const [saved, setSaved] = useState<string>();
  const [busy, setBusy] = useState(false);
  /** The next page is on its way: the one shown stays until it comes, so the layout doesn't jump. */
  const [loading, setLoading] = useState(false);
  const article = useRef<HTMLElement>(null);
  const navigate = useNavigate();
  /** US-H5.2/AC5: SCR-AUDIENCE-DIALOG, open on this target. */
  const [dialog, setDialog] = useState<{ target: AudienceTarget; title: string }>();
  const nodes = tree.data?.tree;
  /** UC-004: the page shown can be edited. Known once the tree is; without a tree, the hub still refuses the save. */
  const canEditPage = canEdit && (nodes !== undefined || tree.error !== undefined) && !isClosed(nodes ?? [], guide?.path ?? path);
  const counts = useCommentCounts(ws, { kind: "guide" });

  /** US-H5.2 (API-GUIDE-MOVE): asks for the new path, moves, then opens the page where it went. */
  async function move(from: string, kind: "page" | "folder") {
    const to = window.prompt(`Move or rename the ${kind} ${from} to (path, without .md)`, from)?.trim();
    if (!to || to === from) return;
    setError(undefined);
    try {
      await moveGuide(ws, from, to);
      tree.reload();
      if (kind === "page" && path === from) navigate(guideUrl(ws, to));
      else if (kind === "folder" && path.startsWith(`${from}/`)) navigate(guideUrl(ws, `${to}${path.slice(from.length)}`));
    } catch (e) {
      setError(messageOf(e));
    }
  }

  // US-H5.3/AC4: a group reader reads; audiences and Open in Melaio are for members.
  const member = role !== "reader";
  const folderMenu = (g: GuideGroup): MoreItem[] => [
    ...(member ? [{ label: "Who can read…", onSelect: () => setDialog({ target: { folder: g.path }, title: g.title }) }] : []),
    ...(canEdit && g.editable !== false ? [{ label: "Move…", onSelect: () => void move(g.path, "folder") }] : []),
  ];

  useEffect(() => {
    let live = true;
    setDraft(undefined);
    setConflict(false);
    setError(undefined);
    setSaved(undefined);
    if (!path) {
      setGuide(undefined);
      setLoading(false);
      return;
    }
    setLoading(true);
    getGuide(ws, path).then(
      (g) => { if (live) { setGuide(g); setLoading(false); } },
      (e: unknown) => { if (live) { setGuide(undefined); setLoading(false); setError(messageOf(e)); } },
    );
    return () => { live = false; };
  }, [ws, path]);

  const known = useMemo(() => new Set((endpoints.data ?? []).map((e) => endpointKey(e.method, e.path))), [endpoints.data]);
  const links = useGuideLinks(ws, guide?.path ?? "", guide?.body ?? "", endpoints.data || endpoints.error ? known : undefined);
  const plugins = useMemo<Options["remarkPlugins"]>(
    () => [[guideMarkdown, { ws, endpoints: known, editor: canEdit, links, pageUrl: (p: string) => guideUrl(ws, p), page: guide?.path }]],
    [ws, known, canEdit, links, guide?.path],
  );
  // The page is shown once the endpoints are known, so an api: link never shows as unknown while they load.
  const reading = guide !== undefined && draft === undefined && (endpoints.data !== undefined || endpoints.error !== undefined);

  // AC4: a URL with an anchor opens the page at that heading, once the page is rendered; without one a new page opens at
  // its top. Before paint, so the new page never shows at the old one's scroll.
  useLayoutEffect(() => {
    if (!reading) return;
    if (!hash) {
      window.scrollTo({ top: 0 });
      return;
    }
    let id = hash.slice(1);
    try {
      id = decodeURIComponent(id);
    } catch {
      // keep it as it is
    }
    document.getElementById(id)?.scrollIntoView();
  }, [reading, hash, guide?.path, guide?.version]);

  // US-H6.5/AC5: opened from a notification, at its thread's passage.
  useThreadScroll(ws, { kind: "guide", path }, article, reading && guide.path === path ? guide.path : undefined);
  // US-H9.3/AC1: the view counts once the page is shown.
  usePageView(ws, reading && guide.path === path ? { kind: "guide", path } : undefined);

  function edit() {
    if (!guide || loading) return;
    setDraft(guide.text);
    setSaved(undefined);
    window.scrollTo({ top: 0 });
  }

  /** AC5: the edit with the version it was made on; on an overwrite, with the latest version. */
  async function save(overwrite = false) {
    if (!guide || draft === undefined) return;
    setBusy(true);
    setError(undefined);
    setSaved(undefined);
    try {
      const on = overwrite ? await getGuide(ws, path) : guide;
      await saveGuide(ws, path, draft, on.version);
      setGuide(await getGuide(ws, path));
      setDraft(undefined);
      setConflict(false);
      setSaved("Saved.");
      tree.reload();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) setConflict(true);
      else setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function reloadTheirs() {
    setBusy(true);
    try {
      setGuide(await getGuide(ws, path));
      setDraft(undefined);
      setConflict(false);
      setError(undefined);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  if (!path && nodes) {
    const first = firstPage(nodes);
    if (first) return <Navigate to={guideUrl(ws, first)} replace />;
  }

  const spaces = nodes && spacesOf(nodes, path, pagesIn(nodes));
  const language = spaces?.language;
  const sideNodes = spaces ? (spaces.space ? [spaces.space] : spaces.language.children) : nodes ?? [];
  const crumbs = guide ? trail(language?.children ?? nodes ?? [], guide.path) : [];
  return (
    <Screen id="SCR-GUIDE-DETAIL">
      <PortalShell
        ws={ws}
        tab="guides"
        role={role}
        spaces={spaces}
        side={
          <>
            {language && (
              <div className="tree">
                <div className="api-title">
                  {language.title}
                  <AudienceMark audience={tree.data?.audiences?.[language.path]} />
                  {language.page !== undefined && <CommentCount count={counts?.[language.page]} />}
                  <MoreMenu label={`More actions for ${language.title}`} items={folderMenu(language)} />
                </div>
              </div>
            )}
            <SideTree ws={ws} tree={sideNodes} current={path} marks={tree.data?.audiences} counts={counts} folderMenu={folderMenu} />
          </>
        }
        outline={path ? (
          <Outline
            article={article}
            content={reading && guide ? `${guide.path}:${guide.version}:${known.size}:${canEdit}` : "not shown"}
            updatedAt={guide?.updatedAt}
            updatedBy={guide?.updatedBy}
            onEdit={canEditPage && draft === undefined ? edit : undefined}
          />
        ) : undefined}
      >
        <article className="doc" ref={article} aria-busy={loading || undefined}>
          {!path && nodes && (
            <>
              <h1>Guides</h1>
              <p className="muted">This workspace has no guides yet: add Markdown files to its guides folder.</p>
            </>
          )}
          {tree.error && <p className="error" role="alert">{tree.error}</p>}
          {error && <p className="error" role="alert">{error}</p>}
          {guide && (
            <>
              {crumbs.length > 0 && <div className="eyebrow">{crumbs.join(" › ")}</div>}
              <div className="head">
                <h1>{guide.title}</h1>
                {draft === undefined && (
                  <div className="inline">
                    {canEditPage && <button type="button" className="btn" disabled={loading} onClick={edit}><PencilIcon />Edit</button>}
                    <PageComments ws={ws} target={{ kind: "guide", path: guide.path }} role={role} article={article} source={guide.body} />
                    {/* US-H2.4/AC1: the guide's file as Markdown */}
                    <CopyPage ws={ws} title={guide.title} markdown={guide.text} canRun={member} />
                    {/* US-H5.2/AC5 */}
                    <MoreMenu
                      label={`More actions for ${guide.title}`}
                      items={[
                        ...(member ? [{ label: "Who can read…", onSelect: () => setDialog({ target: { page: guide.path }, title: guide.title }) }] : []),
                        ...(canEditPage ? [{ label: "Move…", onSelect: () => void move(guide.path, "page") }] : []),
                      ]}
                    />
                  </div>
                )}
              </div>
              {conflict && (
                <div className="banner warn" role="alert">
                  Someone saved this guide since you opened it (409). Your changes are kept.
                  <button type="button" className="btn small" disabled={busy} onClick={() => void reloadTheirs()}>Reload theirs</button>
                  <button type="button" className="btn small danger" disabled={busy} onClick={() => void save(true)}>Overwrite</button>
                </div>
              )}
              {saved && <p className="ok" role="status">{saved}</p>}
              {draft !== undefined ? (
                <div className="guide-edit">
                  <textarea aria-label="Guide Markdown" value={draft} spellCheck={false} onChange={(e) => setDraft(e.target.value)} />
                  <div className="inline">
                    <button type="button" className="btn primary" disabled={busy || draft === guide.text} onClick={() => void save()}>Save</button>
                    <button type="button" className="btn" disabled={busy} onClick={() => { setDraft(undefined); setConflict(false); }}>Cancel</button>
                  </div>
                </div>
              ) : reading ? (
                <>
                  <Markdown text={guide.body} remarkPlugins={plugins} components={components} />
                  {/* US-H9.1: members rate the page */}
                  {member && <PageFeedback ws={ws} target={{ kind: "guide", path: guide.path }} />}
                </>
              ) : (
                <p className="loading">Loading…</p>
              )}
            </>
          )}
        </article>
        {dialog && <AudienceDialog ws={ws} target={dialog.target} title={dialog.title} onClose={() => setDialog(undefined)} onSaved={() => tree.reload()} />}
      </PortalShell>
    </Screen>
  );
}
