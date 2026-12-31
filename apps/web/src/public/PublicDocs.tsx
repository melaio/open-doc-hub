// SCR-PUBLIC-DOCS — a workspace's public docs for anyone (US-H5.4/AC7): the portal itself (PortalFrame, SideTree,
// ApiSide, DocSearch, Outline) over what is public, so it differs from the member's portal in visibility only: no Manage,
// no Who can read…, no comments or edits, no Run or Open in Melaio. A new portal part belongs in portal/, not here. A
// signed-out visitor gets Sign in, a signed-in user the way back to their workspaces: the page is the same for both.
// US-H5.5: links are the hub's slug URLs; an old URL moves to the page's canonical one.
// A guide has the portal's heading anchors and On this page outline; its links and images have the public URLs that
// API-PUBLIC-PAGE gives, and a link to a private page is plain text.
// A site in several languages has a tab for each space instead of Guides, and links to its other languages
// (portal/spaces.ts), as in the member's portal.
// Calls: API-PUBLIC-TREE, API-PUBLIC-PAGE, API-PUBLIC-SEARCH, API-PUBLIC-MARKDOWN (View as Markdown), API-PUBLIC-ASSET
// (images and files).
import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import type { Options } from "react-markdown";
import { Link, Navigate, useLocation, useParams } from "react-router-dom";
import { Markdown } from "../Markdown";
import { Screen } from "../Screen";
import { useSession } from "../session";
import { useLoad } from "../util";
import { ApiCategories, ApiNav } from "../portal/ApiReference";
import { ApiSide } from "../portal/apiref/ApiSide";
import { EndpointView, OverviewView } from "../portal/apiref/ApiRefPage";
import { CopyPage } from "../portal/CopyPage";
import { components } from "../portal/GuideDetail";
import { guideMarkdown } from "../portal/markdown";
import { Outline } from "../portal/Outline";
import { LanguageLinks, PortalFrame, type PortalTabLink } from "../portal/PortalShell";
import { DocSearch } from "../portal/search/SearchDialog";
import { firstPage, SideTree, trail } from "../portal/SideTree";
import { spacesOf } from "../portal/spaces";
import { getPublicPage, getPublicTree, publicApisUrl, publicApiUrl, publicEndpointUrl, publicGuideUrl, RESERVED_SITES, searchPublic, type PublicApi, type PublicPage } from "./api";

export const NOT_FOUND = "This page doesn't exist or isn't public.";
/** A 404 says only that; a 429 says when to try again. */
const errorText = (e: string): string => (/too many requests/i.test(e) ? e : NOT_FOUND);

const NO_ENDPOINTS: ReadonlySet<string> = new Set();

function GuideBody({ site, page }: { site: string; page: Extract<PublicPage, { kind: "guide" }> }) {
  const plugins = useMemo<Options["remarkPlugins"]>(
    () => [[guideMarkdown, { ws: site, endpoints: NO_ENDPOINTS, editor: false, urls: new Map(Object.entries(page.links ?? {})) }]],
    [site, page],
  );
  return <Markdown text={page.body} remarkPlugins={plugins} components={components} />;
}

function PageView({ site, page, crumbs, article }: { site: string; page: PublicPage; crumbs: string[]; article: RefObject<HTMLElement | null> }) {
  if (page.kind === "guide") {
    return (
      <article className="doc" ref={article}>
        {crumbs.length > 0 && <div className="eyebrow">{crumbs.join(" › ")}</div>}
        <div className="head">
          <h1>{page.title}</h1>
          <div className="inline"><CopyPage ws={site} title={page.title} markdown={page.markdown} canRun={false} /></div>
        </div>
        <GuideBody site={site} page={page} />
      </article>
    );
  }
  const p = page.page;
  return (
    <article className={`doc apiref${p.kind === "endpoint" ? " endpoint" : ""}`} ref={article}>
      {p.kind === "overview"
        ? <OverviewView api={page.api} page={p} markdown={page.markdown} canRun={false} />
        : <EndpointView ws={site} col={page.api.collection} api={page.api} page={p} notebook={null} markdown={page.markdown} canRun={false} />}
    </article>
  );
}

export function PublicDocs() {
  const { site = "", "*": rest = "" } = useParams();
  const { pathname, hash, key } = useLocation();
  const { user } = useSession();
  const path = rest.replace(/\/+$/, "");
  const reserved = RESERVED_SITES.has(site.toLowerCase());
  const tree = useLoad(() => (reserved ? Promise.resolve(undefined) : getPublicTree(site)), [site, reserved]);
  // The last page stays until the next one comes, so each is kept with the address it was loaded for.
  const at = `${site}/${path}`;
  const picker = path === "api";
  const page = useLoad(async () => ({ at, page: reserved || !path || picker ? undefined : await getPublicPage(site, path) }), [site, path, reserved]);
  const article = useRef<HTMLElement>(null);
  const shown = page.data?.page;
  const current = page.data?.at === at;
  const reading = current && shown !== undefined;

  const siteName = tree.data?.brand?.title || site;
  useEffect(() => { document.title = shown && shown.title !== siteName ? `${shown.title} · ${siteName}` : siteName; }, [shown, siteName]);
  // As in SCR-GUIDE-DETAIL: a URL with an anchor opens the page at that heading, any other one at its top.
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
  }, [reading, hash, key, shown?.url]);

  if (reserved) return <Navigate to="/" replace />;
  if (!path && tree.data) {
    const first = firstPage(tree.data.guides);
    const api = tree.data.apis[0];
    const to = first ? tree.data.pages[first] ?? publicGuideUrl(tree.data.site, first) : api?.url;
    if (to) return <Navigate to={to} replace />;
  }
  // US-H5.5/AC3: an old URL (the hub followed its 301) moves to the page's canonical one.
  const same = (a: string, b: string) => decodeURIComponent(a.replace(/\/+$/, "")) === decodeURIComponent(b.replace(/\/+$/, ""));
  // Only for the page of this address: the one before it is still shown while this one loads.
  if (shown && current && !same(shown.url, pathname)) return <Navigate to={`${shown.url}${hash}`} replace />;

  const guides = tree.data?.guides ?? [];
  const apis = tree.data?.apis ?? [];
  const pageUrl = (p: string) => tree.data?.pages[p] ?? publicGuideUrl(site, p);
  const spaces = spacesOf(guides, shown?.kind === "guide" ? shown.path : path, tree.data?.pages ?? {});
  const home = spaces?.home ? pageUrl(spaces.home) : `/${encodeURIComponent(site)}`;
  const toApi = (a: PublicApi) => a.url;
  const slug = picker ? undefined : /^api\/([^/]+)/.exec(path)?.[1];
  const tab = picker || slug ? "api" : "guides";
  // As with Specs in the portal, a tab shows once there is something in it to read.
  const tabs: PortalTabLink[] = [
    ...(spaces
      ? spaces.tabs.map((t) => ({ id: t.id, label: t.label, to: pageUrl(t.page) }))
      : guides.length || !apis.length ? [{ id: "guides" as const, to: home }] : []),
    ...(apis.length ? [{ id: "api" as const, to: publicApisUrl(site) }] : []),
  ];
  const error = page.error ?? tree.error;
  const api = shown?.kind === "api" ? shown : undefined;
  // An endpoint has its code panel beside it instead of the outline.
  const outlined = !error && !picker && api?.page.kind !== "endpoint" ? shown : undefined;

  return (
    <Screen id="SCR-PUBLIC-DOCS">
      {/* US-H10.2/AC4: the site's logo, name and colour from API-PUBLIC-TREE. */}
      <PortalFrame
        brand={tree.data?.brand}
        name={site}
        home={home}
        search={<DocSearch site={{ search: (q, scope) => searchPublic(site, q, scope), guides: home, api: apis.length ? publicApisUrl(site) : undefined }} />}
        actions={
          <>
            <LanguageLinks spaces={spaces} pageUrl={pageUrl} />
            {user
              ? <Link to="/" className="btn ghost small">Your workspaces</Link>
              : <Link to="/login" state={{ from: pathname }} className="btn ghost small">Sign in</Link>}
          </>
        }
        tabs={tabs}
        tab={spaces && tab === "guides" ? spaces.current ?? "" : tab}
        side={tab === "guides" ? (
          <SideTree ws={site} tree={spaces?.side ?? guides} current={shown?.kind === "guide" ? shown.path : ""} pageUrl={pageUrl} />
        ) : slug && api ? (
          <ApiSide
            ws={site}
            col={api.api.collection}
            api={api.api}
            tree={api.tree}
            current={api.page.kind === "endpoint" ? api.page.id : ""}
            urls={{ all: publicApisUrl(site), api: publicApiUrl(site, slug), endpoint: (method, p) => publicEndpointUrl(site, slug, method, p) }}
          />
        ) : (
          <ApiNav apis={apis} to={toApi} />
        )}
        outline={outlined && <Outline article={article} content={outlined} />}
      >
        {error ? (
          <article className="doc"><p className="error" role="alert">{errorText(error)}</p></article>
        ) : picker && tree.data ? (
          <article className="doc">
            <h1>API Reference</h1>
            {apis.length ? <ApiCategories apis={apis} to={toApi} /> : <p className="muted">{NOT_FOUND}</p>}
          </article>
        ) : shown ? (
          <PageView site={site} page={shown} crumbs={shown.kind === "guide" ? trail(spaces?.language.children ?? guides, shown.path) : []} article={article} />
        ) : tree.data && !path ? (
          <article className="doc"><p className="muted">{NOT_FOUND}</p></article>
        ) : (
          <p className="loading">Loading…</p>
        )}
      </PortalFrame>
    </Screen>
  );
}
