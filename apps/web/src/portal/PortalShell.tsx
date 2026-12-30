// The docs portal's one layout (US-H2.1/AC2), laid out as a docs site: a top bar with the logo, the ⌘K search and the
// reader, the Guides · API Reference tabs under it, then the sidebar, the page and the On this page outline (a page
// that passes no outline takes its column: an API endpoint, whose code samples sit beside it). Beepost on the web
// (SCR-BEEPOST-TOOL) uses it too, under the API Reference tab, opened by Run in Beepost. The page scrolls the window;
// the top bar, the sidebar and the outline stay in view (sticky, portal.css).
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { enc, getBrand, listSpecRepos, type Access } from "../api";
import { BrandMark, brandProps } from "../brand";
import { NotifyBell } from "../NotifyBell";
import { ThemeToggle } from "../ThemeToggle";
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

export function PortalShell({ ws, tab, role, side, outline, children }: {
  ws: string;
  tab: PortalTab;
  role?: Access | null;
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
  const tabs: { id: PortalTab; label: string; icon: ReactNode; to: string }[] = [
    { id: "guides", label: "Guides", icon: <GuidesIcon />, to: `${base}/guides` },
    { id: "api", label: "API Reference", icon: <ApiIcon />, to: `${base}/api` },
    ...(member && specs.data ? [{ id: "specs" as const, label: "Specs", icon: <SpecsIcon />, to: `${base}/specs` }] : []),
  ];
  const who = user ? user.name || user.email : "";
  // US-H10.2/AC4 (API-BRAND-GET): the workspace's logo, name and colour; the hub's own when it has none or the call fails.
  const brand = useLoad(() => getBrand(ws).catch(() => null), [ws]);
  return (
    <div {...brandProps(brand.data)}>
      <header className="portal-top">
        <div className="portal-bar">
          <Link to={`${base}/guides`} className="logo"><BrandMark brand={brand.data} fallback="Open Doc Hub" /></Link>
          <div className="portal-search"><DocSearch ws={ws} /></div>
          <div className="portal-user">
            <ThemeToggle />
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
          </div>
        </div>
        <nav className="topnav" aria-label="Docs">
          {tabs.map((t) => (
            <Link key={t.id} to={t.to} className={t.id === tab ? "on" : undefined} aria-current={t.id === tab ? "page" : undefined}>{t.icon}{t.label}</Link>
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
