// The docs portal's one layout (US-H2.1/AC2), laid out as a docs site: a top bar with the logo, the ⌘K search and the
// reader, the Guides · API Reference tabs under it, then the sidebar, the page and the On this page outline (a page
// that passes no outline takes its column: an API endpoint, whose code samples sit beside it). Beepost on the web
// (SCR-BEEPOST-TOOL) uses it too, under the API Reference tab, opened by Run in Beepost. The page scrolls the window;
// the top bar, the sidebar and the outline stay in view (sticky, portal.css).
// PortalFrame is that layout alone: PortalShell fills it for members and SCR-PUBLIC-DOCS for visitors, so both look the
// same and differ only in what the reader may see.
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { enc, getBrand, listSpecRepos, type Access, type Brand } from "../api";
import { BrandMark, brandProps, useSiteFavicon } from "../brand";
import { NotifyBell } from "../NotifyBell";
import { ThemeToggle } from "../ThemeToggle";
import { guideUrl } from "./SideTree";
import type { Spaces } from "./spaces";
import { useSession } from "../session";
import { atLeast, useLoad } from "../util";
import "./portal.css";
import { DocSearch } from "./search/SearchDialog";

export type PortalTab = "guides" | "api" | "specs";

const GuidesIcon = () => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" aria-hidden="true">
    <path d="M2.5 3.5h3.75A1.75 1.75 0 0 1 8 5.25v8a1.5 1.5 0 0 0-1.5-1.5h-4zM13.5 3.5H9.75A1.75 1.75 0 0 0 8 5.25v8a1.5 1.5 0 0 1 1.5-1.5h4z" />
  </svg>
);

const ApiIcon = () => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5" />
  </svg>
);

const SpecsIcon = () => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3.5 2.5h9v11h-9zM5.75 8l1.5 1.5 3-3.25" />
  </svg>
);

/** One of the portal's own tabs, or a space's (spaces.ts), which has its own label. */
export type PortalTabLink = { id: PortalTab; to: string } | { id: string; to: string; label: string };

const TABS: Record<PortalTab, { label: string; icon: ReactNode }> = {
  guides: { label: "Guides", icon: <GuidesIcon /> },
  api: { label: "API Reference", icon: <ApiIcon /> },
  specs: { label: "Specs", icon: <SpecsIcon /> },
};

export function PortalFrame({ brand, name, home, search, actions, tabs, tab, side, outline, children }: {
  brand: Brand | null | undefined;
  /** The name beside the logo when the brand has none. */
  name: string;
  /** Where the logo leads. */
  home: string;
  search: ReactNode;
  /** The right end of the top bar, after the theme toggle. */
  actions: ReactNode;
  tabs: PortalTabLink[];
  /** The id of the open tab; no tab's on a page outside them all. */
  tab: string;
  side: ReactNode;
  /** The On this page outline; left out, the page takes its column. */
  outline?: ReactNode;
  children: ReactNode;
}) {
  // US-H10.3/AC4: the workspace's favicon, on its portal and public site.
  useSiteFavicon(brand?.favicon);
  return (
    <div {...brandProps(brand)}>
      <header className="portal-top">
        <div className="portal-bar">
          <Link to={home} className="logo"><BrandMark brand={brand} fallback={name} /></Link>
          <div className="portal-search">{search}</div>
          <div className="portal-user">
            <ThemeToggle />
            {actions}
          </div>
        </div>
        <nav className="topnav" aria-label="Docs">
          {tabs.map((t) => (
            <Link key={t.id} to={t.to} className={t.id === tab ? "on" : undefined} aria-current={t.id === tab ? "page" : undefined}>{"label" in t ? t.label : <>{TABS[t.id].icon}{TABS[t.id].label}</>}</Link>
          ))}
        </nav>
      </header>
      <div className={`portal-body${outline === undefined ? " no-otl" : ""}`}>
        <aside className="portal-side">{side}</aside>
        <main className="portal-doc">{children}</main>
        {outline !== undefined && <aside className="portal-outline">{outline}</aside>}
      </div>
    </div>
  );
}

/** The page being read in each other language of the site (spaces.ts), for the top bar. */
export function LanguageLinks({ spaces, pageUrl }: { spaces?: Spaces; pageUrl(path: string): string }) {
  return spaces?.others.map((l) => <Link key={l.code} to={pageUrl(l.page)} lang={l.code} hrefLang={l.code} className="btn ghost small">{l.name}</Link>);
}

export function PortalShell({ ws, tab, role, spaces, side, outline, children }: {
  ws: string;
  tab: PortalTab;
  role?: Access | null;
  /** The guides of a site in several languages: a tab for each space instead of Guides. */
  spaces?: Spaces;
  side: ReactNode;
  /** The On this page outline; left out, the page takes its column. */
  outline?: ReactNode;
  children: ReactNode;
}) {
  const { user, signOut } = useSession();
  const base = `/w/${enc(ws)}`;
  // US-H11.3/AC7 (API-SPECREPO-LIST): Specs is for members, once the workspace has a spec repository.
  const member = atLeast(role, "viewer");
  const specs = useLoad(async () => member && (await listSpecRepos(ws)).repos.length > 0, [ws, member]);
  const tabs: PortalTabLink[] = [
    ...(spaces ? spaces.tabs.map((t) => ({ id: t.id, label: t.label, to: guideUrl(ws, t.page) })) : [{ id: "guides" as const, to: `${base}/guides` }]),
    { id: "api", to: `${base}/api` },
    ...(member && specs.data ? [{ id: "specs" as const, to: `${base}/specs` }] : []),
  ];
  const who = user ? user.name || user.email : "";
  // US-H10.2/AC4 (API-BRAND-GET): the workspace's logo, name and colour; the hub's own when it has none or the call fails.
  const brand = useLoad(() => getBrand(ws).catch(() => null), [ws]);
  return (
    <PortalFrame
      brand={brand.data}
      name="Open Doc Hub"
      home={spaces?.home ? guideUrl(ws, spaces.home) : `${base}/guides`}
      search={<DocSearch ws={ws} />}
      tabs={tabs}
      tab={spaces && tab === "guides" ? spaces.current ?? "" : tab}
      side={side}
      outline={outline}
      actions={
        <>
          <LanguageLinks spaces={spaces} pageUrl={(p) => guideUrl(ws, p)} />
          {user && <NotifyBell />}
          {user && (
            <span className="who" title={role ? `${user.email} · ${role} in ${ws}` : user.email}>
              <span className="avatar" aria-hidden="true">{who.slice(0, 1).toUpperCase()}</span>
              <span className="who-name">{who}</span>
            </span>
          )}
          {role && <span className={`pill role-${role}`} title={`Your role in ${ws}`}>{role}</span>}
          {/* US-H7.1/AC5: SCR-MANAGE-SHELL, for every member; a viewer gets it read-only. */}
          {atLeast(role, "viewer") && <Link to={`${base}/manage`} className="btn ghost small" title="Content, sources, members and settings">Manage</Link>}
          <button type="button" className="btn ghost small" onClick={() => void signOut()}>Sign out</button>
        </>
      }
    >
      {children}
    </PortalFrame>
  );
}
