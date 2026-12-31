// SCR-PUBLIC-DOCS — a workspace's public docs for anyone (US-H5.4/AC7): the portal itself (PortalFrame, SideTree,
// ApiSide, DocSearch, Outline) over what is public, so it differs from the member's portal in visibility only: no Manage,
// no Who can read…, no comments or edits, no Run or Open in Melaio. A new portal part belongs in portal/, not here. A
// signed-out visitor gets Sign in, a signed-in user the way back to their workspaces: the page is the same for both.
// US-H5.5: links are the hub's slug URLs; an old URL moves to the page's canonical one.
// A guide has the portal's heading anchors and On this page outline; its links and images have the public URLs that
// API-PUBLIC-PAGE gives, and a link to a private page is plain text.
// A site in several languages has a tab for each space instead of Guides, and links to its other languages
// (portal/spaces.ts), as in the member's portal.
// US-H12.1: a site that also has pages in no language shows one language at a time, the page's: its folder's pages in the
// menu beside those in none, and a switch to the same page in another one. A search is in the page's language on both.
// US-H12.5: on the site's own domain (`own`, from App.tsx) its URLs have no site slug, and nothing leads to the hub's app.
// Calls: API-PUBLIC-TREE, API-PUBLIC-PAGE, API-PUBLIC-SEARCH, API-PUBLIC-MARKDOWN (View as Markdown), API-PUBLIC-ASSET
// (images and files).
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { Options } from "react-markdown";
import { Link, Navigate, useLocation, useNavigate, useParams } from "react-router-dom";
import { Markdown } from "../Markdown";
import { Screen } from "../Screen";
import { useSession } from "../session";
import { useLoad } from "../util";
import type { GuideNode } from "../portal/api";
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
import { getPublicPage, getPublicTree, publicApisUrl, publicApiUrl, publicEndpointUrl, publicGuideUrl, RESERVED_SITES, searchPublic, type PublicApi, type PublicLanguage, type PublicPage } from "./api";

export const NOT_FOUND = "This page doesn't exist or isn't public.";
/** A 404 says only that; a 429 says when to try again. */
const errorText = (e: string): string => (/too many requests/i.test(e) ? e : NOT_FOUND);

/** The browser's first language that the site has (`en-US` finds `en`), else the site's first: as the hub picks for `/<site>`. */
function browserLanguage(languages: PublicLanguage[]): PublicLanguage | undefined {
  const primary = (tag: string) => tag.toLowerCase().split("-")[0];
  for (const want of navigator.languages ?? []) {
    const found = languages.find((l) => l.tag.toLowerCase() === want.toLowerCase()) ?? languages.find((l) => primary(l.tag) === primary(want));
    if (found) return found;
  }
  return languages[0];
}

/** US-H12.1/AC2: the menu in language `tag`: its folder's items in the folder's place, and what is in no language. */
const menuOf = (nodes: GuideNode[], languages: PublicLanguage[], tag: string): GuideNode[] => nodes.flatMap((n) => {
  if (n.kind === "page" || !languages.some((l) => l.tag === n.path)) return [n];
  if (n.path !== tag) return [];
  return n.page === undefined ? n.children : [{ kind: "page", path: n.page, title: n.title }, ...n.children];
});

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

export function PublicDocs({ own: ownSite }: { own?: string }) {
  const { site: named = "", "*": rest = "" } = useParams();
  const site = ownSite ?? named;
  const { pathname, hash, key } = useLocation();
  const navigate = useNavigate();
  const { user } = useSession();
  const path = rest.replace(/\/+$/, "");
  const reserved = ownSite === undefined && RESERVED_SITES.has(site.toLowerCase());
  const tree = useLoad(() => (reserved ? Promise.resolve(undefined) : getPublicTree(site)), [site, reserved]);
  // The last page stays until the next one comes, so each is kept with the address it was loaded for.
  const at = `${site}/${path}`;
  const picker = path === "api";
  const page = useLoad(async () => ({ at, page: reserved || !path || picker ? undefined : await getPublicPage(site, path) }), [site, path, reserved]);
  const article = useRef<HTMLElement>(null);
  const shown = page.data?.page;
  const current = page.data?.at === at;
  const languages = tree.data?.languages ?? [];
  // The page's language; on a page in none, the last one read or chosen, else the browser's.
  const [kept, setKept] = useState<string>();
  const own = shown?.kind === "guide" ? languages.find((l) => shown.path.startsWith(`${l.tag}/`))?.tag : undefined;
  const language = languages.find((l) => l.tag === (own ?? kept)) ?? browserLanguage(languages);
  const reading = current && shown !== undefined;

  const siteName = tree.data?.brand?.title || site;
  useEffect(() => { document.title = shown && shown.title !== siteName ? `${shown.title} · ${siteName}` : siteName; }, [shown, siteName]);
  useEffect(() => {
    if (!own) return;
    setKept(own);
    document.documentElement.lang = own;
    return () => { document.documentElement.lang = "en"; }; // index.html's: the app's own screens
  }, [own]);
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
    const to = language ? language.url : first ? tree.data.pages[first] ?? publicGuideUrl(tree.data.site, first) : api?.url;
    if (to) return <Navigate to={to} replace />;
  }
  // US-H5.5/AC3: an old URL (the hub followed its 301) moves to the page's canonical one.
  const same = (a: string, b: string) => decodeURIComponent(a.replace(/\/+$/, "")) === decodeURIComponent(b.replace(/\/+$/, ""));
  // Only for the page of this address: the one before it is still shown while this one loads.
  if (shown && current && !same(shown.url, pathname)) return <Navigate to={`${shown.url}${hash}`} replace />;

  /** US-H12.1/AC4: the same page in language `tag`, else its first page; a page in no language stays, with that menu. */
  function choose(tag: string) {
    const to = languages.find((l) => l.tag === tag);
    if (!to) return;
    setKept(tag);
    if (shown?.kind === "guide" && own) navigate(tree.data?.pages[`${tag}${shown.path.slice(own.length)}`] ?? to.url);
    else if (!shown) navigate(to.url);
  }

  const all = tree.data?.guides ?? [];
  const apis = tree.data?.apis ?? [];
  const pageUrl = (p: string) => tree.data?.pages[p] ?? publicGuideUrl(site, p);
  const slug = picker ? undefined : /^api\/([^/]+)/.exec(path)?.[1];
  const tab = picker || slug ? "api" : "guides";
  // The API Reference is in no language: its tabs and links stay in the last one read.
  const spaces = spacesOf(all, shown?.kind === "guide" ? shown.path : tab === "api" ? language?.tag ?? path : path, tree.data?.pages ?? {});
  const guides = language && !spaces ? menuOf(all, languages, language.tag) : all;
  const home = spaces?.home ? pageUrl(spaces.home) : ownSite === undefined ? `/${encodeURIComponent(site)}` : "/";
  const toApi = (a: PublicApi) => a.url;
  const apisUrl = ownSite === undefined ? publicApisUrl(site) : "/api";
  const apiUrl = apis.find((a) => a.slug === slug)?.url ?? publicApiUrl(site, slug ?? "");
  // As with Specs in the portal, a tab shows once there is something in it to read.
  const tabs: PortalTabLink[] = [
    ...(spaces
      ? spaces.tabs.map((t) => ({ id: t.id, label: t.label, to: pageUrl(t.page) }))
      : guides.length || !apis.length ? [{ id: "guides" as const, to: home }] : []),
    ...(apis.length ? [{ id: "api" as const, to: apisUrl }] : []),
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
        search={<DocSearch site={{ search: (q, scope) => searchPublic(site, q, scope, language?.tag), guides: home, api: apis.length ? apisUrl : undefined }} />}
        actions={
          <>
            <LanguageLinks spaces={spaces} pageUrl={pageUrl} />
            {language && !spaces && (
              <select aria-label="Language" value={language.tag} onChange={(e) => choose(e.target.value)}>
                {languages.map((l) => <option key={l.tag} value={l.tag} lang={l.tag}>{l.name}</option>)}
              </select>
            )}
            {ownSite === undefined && (user
              ? <Link to="/" className="btn ghost small">Your workspaces</Link>
              : <Link to="/login" state={{ from: pathname }} className="btn ghost small">Sign in</Link>)}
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
            urls={{ all: apisUrl, api: apiUrl, endpoint: (method, p) => publicEndpointUrl(apiUrl, method, p) }}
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
