// The frame of every signed-in screen: top bar (logo, breadcrumb, the user's role, sign out) and a side bar.
import { createContext, useContext, type ReactNode } from "react";
import { Link, NavLink } from "react-router-dom";
import type { Access } from "./api";
import { MelaioLogo } from "./MelaioLogo";
import { GridIcon, TrashIcon, UsersIcon } from "./Icon";
import { NotifyBell } from "./NotifyBell";
import { ThemeToggle } from "./ThemeToggle";
import { DocSearch } from "./portal/search/SearchDialog";
import { useSession } from "./session";

export interface Crumb { label: string; to?: string }

/** US-H7.1: true inside SCR-MANAGE-SHELL, which has the top bar and the side bar: a screen's own Layout adds neither. */
export const InShell = createContext(false);

export function MainNav() {
  const { user } = useSession();
  return (
    <nav aria-label="Main">
      <NavLink to="/" end><GridIcon />Workspaces</NavLink>
      {/* US-H3.2: SCR-WORKSPACE-TRASH */}
      <NavLink to="/trash"><TrashIcon />Trash</NavLink>
      {user?.admin && <NavLink to="/admin/users"><UsersIcon />Admin · Users</NavLink>}
      {/* US-H5.1: SCR-ADMIN-GROUPS */}
      {user?.admin && <NavLink to="/admin/groups"><UsersIcon />Admin · Groups</NavLink>}
    </nav>
  );
}

export function Layout({ crumbs, role, side, children }: { crumbs: Crumb[]; role?: Access | null; side?: ReactNode; children: ReactNode }) {
  const { user, signOut } = useSession();
  const inShell = useContext(InShell);
  if (inShell) return <>{children}</>;
  return (
    <div className="app">
      <header className="topbar">
        <Link to="/" className="logo"><MelaioLogo className="logo-mark" />Open Doc Hub</Link>
        <nav className="crumbs" aria-label="Breadcrumb">
          {crumbs.map((c, i) => (
            <span key={i}>
              {i > 0 && <span className="sep">/</span>}
              {c.to ? <Link to={c.to}>{c.label}</Link> : <b>{c.label}</b>}
            </span>
          ))}
        </nav>
        <DocSearch />
        {role && <span className={`pill role-${role}`} title="Your role in this workspace">{role}</span>}
        <span className="grow" />
        <ThemeToggle />
        {user && <NotifyBell />}
        {user && <span className="who" title={user.email}>{user.name || user.email}</span>}
        {/* US-H3.4/AC4: every signed-in user reaches SCR-ACCOUNT-TOKENS from here. */}
        {user && <Link to="/account/tokens" className="btn ghost">API tokens</Link>}
        {/* US-H11.7: and SCR-ACCOUNT-FORGES. */}
        {user && <Link to="/account/forges" className="btn ghost">Git accounts</Link>}
        {/* Signed out, the router's guard sends the page to SCR-AUTH-LOGIN once; a second navigation would mount it twice. */}
        <button type="button" className="btn ghost" onClick={() => void signOut()}>Sign out</button>
      </header>
      <div className="body">
        <aside className="side">{side ?? <MainNav />}</aside>
        <main className="main">{children}</main>
      </div>
    </div>
  );
}
