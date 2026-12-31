// SCR-PUBLIC-DOCS — a workspace's public docs for anyone (US-H5.4/AC7): the portal's look with the site's public guides,
// its APIs and the current API's endpoints, a search over the public pages, the page itself with Copy page and View as
// Markdown; no Manage, no Who can read…, no Run or Open in Melaio. A signed-out visitor gets Sign in, a signed-in user
// the way back to their workspaces: the page is the same for both.
// US-H5.5: links are the hub's slug URLs; an old URL moves to the page's canonical one.
// A guide has the portal's heading anchors and On this page outline; its links and images have the public URLs that
// API-PUBLIC-PAGE gives, and a link to a private page is plain text.
// US-H12.1: a site with languages shows one at a time, the page's: its folder's pages in the menu beside those in no
// language, its results in the search, and a switch to the same page in another one.
// US-H12.5: on the site's own domain (`own`, from App.tsx) its URLs have no site slug, and nothing leads to the hub's app.
// Calls: API-PUBLIC-TREE, API-PUBLIC-PAGE, API-PUBLIC-SEARCH, API-PUBLIC-MARKDOWN (View as Markdown), API-PUBLIC-ASSET
// (images and files).
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type RefObject } from "react";
import type { Options } from "react-markdown";
import { Link, Navigate, NavLink, useLocation, useNavigate, useParams } from "react-router-dom";
import { Markdown } from "../Markdown";
import { BrandMark, brandProps } from "../brand";
import { ThemeToggle } from "../ThemeToggle";
import { Screen } from "../Screen";
import { useSession } from "../session";
import { messageOf, useLoad } from "../util";
import type { GuideNode } from "../portal/api";
import type { RefNode } from "../portal/apiref/api";
import { EndpointView, OverviewView } from "../portal/apiref/ApiRefPage";
import { CopyPage } from "../portal/CopyPage";
import { components } from "../portal/GuideDetail";
import { guideMarkdown } from "../portal/markdown";
import { Outline } from "../portal/Outline";
import { firstPage } from "../portal/SideTree";
import "../portal/portal.css";
import { getPublicPage, getPublicTree, publicApiUrl, publicEndpointUrl, publicGuideUrl, RESERVED_SITES, searchPublic, type PublicHit, type PublicLanguage, type PublicPage } from "./api";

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

function Guides({ site, nodes, pages }: { site: string; nodes: GuideNode[]; pages: Record<string, string> }) {
  return (
    <ul>
      {nodes.map((n) => (n.kind === "page" ? (
        <li key={n.path}><NavLink to={pages[n.path] ?? publicGuideUrl(site, n.path)} end>{n.title}</NavLink></li>
      ) : (
        <li key={n.path}>
          {n.page !== undefined
            ? <NavLink to={pages[n.page] ?? publicGuideUrl(site, n.page)} end>{n.title}</NavLink>
            : <span className="tree-group">{n.title}</span>}
          <Guides site={site} nodes={n.children} pages={pages} />
        </li>
      )))}
    </ul>
  );
}

function Endpoints({ api, nodes }: { api: string; nodes: RefNode[] }) {
  return (
    <ul>
      {nodes.map((n) => (n.kind === "group" ? (
        <li key={`g:${n.path}`}><span className="tree-group">{n.name}</span><Endpoints api={api} nodes={n.children} /></li>
      ) : (
        <li key={n.id}>
          <NavLink to={publicEndpointUrl(api, n.method, n.path)} end><span className={`mb ${n.method.toLowerCase()}`}>{n.method}</span>{n.name}</NavLink>
        </li>
      )))}
    </ul>
  );
}

const NO_ENDPOINTS: ReadonlySet<string> = new Set();

function GuideBody({ site, page }: { site: string; page: Extract<PublicPage, { kind: "guide" }> }) {
  const plugins = useMemo<Options["remarkPlugins"]>(
    () => [[guideMarkdown, { ws: site, endpoints: NO_ENDPOINTS, editor: false, urls: new Map(Object.entries(page.links ?? {})) }]],
    [site, page],
  );
  return <Markdown text={page.body} remarkPlugins={plugins} components={components} />;
}

function PageView({ site, page, article }: { site: string; page: PublicPage; article: RefObject<HTMLElement | null> }) {
  if (page.kind === "guide") {
    return (
      <article className="doc" ref={article}>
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
    <article className={`doc apiref${p.kind === "endpoint" ? " endpoint" : ""}`}>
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
  const page = useLoad(async () => ({ at, page: reserved || !path ? undefined : await getPublicPage(site, path) }), [site, path, reserved]);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<PublicHit[]>();
  const [searchError, setSearchError] = useState<string>();
  const article = useRef<HTMLElement>(null);
  const shown = page.data?.page;
  const current = page.data?.at === at;
  const languages = tree.data?.languages ?? [];
  // The page's language; on a page in none, the last one read or chosen, else the browser's.
  const [kept, setKept] = useState<string>();
  const own = shown?.kind === "guide" ? languages.find((l) => shown.path.startsWith(`${l.tag}/`))?.tag : undefined;
  const language = languages.find((l) => l.tag === (own ?? kept)) ?? browserLanguage(languages);
  const reading = current && shown !== undefined && !hits;

  // Any navigation leaves the search results, to a heading of the same page too.
  useEffect(() => { setHits(undefined); }, [key]);
  useEffect(() => { document.title = shown ? `${shown.title} · ${site}` : site; }, [shown, site]);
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
    setHits(undefined);
    if (shown?.kind === "guide" && own) navigate(tree.data?.pages[`${tag}${shown.path.slice(own.length)}`] ?? to.url);
    else if (!shown) navigate(to.url);
  }

  async function find(e: FormEvent) {
    e.preventDefault();
    if (!q.trim()) return;
    setSearchError(undefined);
    try {
      setHits((await searchPublic(site, q, language?.tag)).groups.flatMap((g) => g.hits));
    } catch (err) {
      setSearchError(messageOf(err));
    }
  }

  const parts = path.split("/");
  const col = parts[0] === "api" ? parts[1] : undefined;
  const refTree = shown?.kind === "api" ? shown.tree : undefined;
  const error = page.error ?? tree.error;
  const guides = tree.data && language ? menuOf(tree.data.guides, languages, language.tag) : tree.data?.guides;
  const outlined = shown?.kind === "guide" && !hits && !error ? shown : undefined;

  return (
    <Screen id="SCR-PUBLIC-DOCS">
      {/* US-H10.2/AC4: the site's logo, name and colour from API-PUBLIC-TREE. */}
      <div {...brandProps(tree.data?.brand)}>
        <header className="portal-top">
          <div className="portal-bar">
            <Link to={ownSite === undefined ? `/${encodeURIComponent(site)}` : "/"} className="logo"><BrandMark brand={tree.data?.brand} fallback={site} /></Link>
            <form className="portal-search" role="search" onSubmit={(e) => void find(e)}>
              <input type="search" aria-label="Search these docs" placeholder="Search these docs" value={q} onChange={(e) => setQ(e.target.value)} />
            </form>
            <div className="portal-user">
              {language && (
                <select aria-label="Language" value={language.tag} onChange={(e) => choose(e.target.value)}>
                  {languages.map((l) => <option key={l.tag} value={l.tag} lang={l.tag}>{l.name}</option>)}
                </select>
              )}
              <ThemeToggle />
              {ownSite === undefined && (user
                ? <Link to="/" className="btn ghost small">Your workspaces</Link>
                : <Link to="/login" state={{ from: pathname }} className="btn ghost small">Sign in</Link>)}
            </div>
          </div>
        </header>
        <div className={`portal-body${outlined ? "" : " no-otl"}`}>
          <aside className="portal-side">
            <nav className="tree" aria-label="Public docs">
              {!!guides?.length && <Guides site={site} nodes={guides} pages={tree.data?.pages ?? {}} />}
              {!!tree.data?.apis.length && (
                <>
                  <div className="tree-group">API Reference</div>
                  <ul>
                    {tree.data.apis.map((a) => (
                      <li key={a.collection}>
                        <NavLink to={a.url ?? publicApiUrl(site, a.slug)} end>{a.title}</NavLink>
                        {col === a.slug && refTree && <Endpoints api={a.url ?? publicApiUrl(site, a.slug)} nodes={refTree} />}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </nav>
          </aside>
          <main className="portal-doc">
            {searchError && <p className="error" role="alert">{searchError}</p>}
            {hits ? (
              <section className="doc" aria-label="Search results">
                <h1>Search</h1>
                {!hits.length && <p className="muted">No public page matches “{q}”.</p>}
                <ul className="api-list">
                  {hits.map((h) => (
                    <li key={h.id}><Link to={h.url}>{h.title}</Link><div className="muted small">{h.breadcrumb}</div><div className="small">{h.snippet}</div></li>
                  ))}
                </ul>
                <button type="button" className="btn ghost small" onClick={() => setHits(undefined)}>Back to the page</button>
              </section>
            ) : error ? (
              <article className="doc"><p className="error" role="alert">{errorText(error)}</p></article>
            ) : shown ? (
              <PageView site={site} page={shown} article={article} />
            ) : tree.data && !path ? (
              <article className="doc"><p className="muted">{NOT_FOUND}</p></article>
            ) : (
              <p className="loading">Loading…</p>
            )}
          </main>
          {outlined && <aside className="portal-outline"><Outline article={article} content={outlined} /></aside>}
        </div>
      </div>
    </Screen>
  );
}
