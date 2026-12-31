// The frame of every signed-in screen: top bar (logo, breadcrumb, the user's role, sign out) and a side bar.
import { createContext, useContext, type ReactNode } from "react";
import { Link, NavLink } from "react-router-dom";
import type { Access } from "./api";
import { HubMark } from "./brand";
import { ChevronRightIcon, GitBranchIcon, GridIcon, ImageIcon, KeyIcon, LogOutIcon, TrashIcon, UserIcon, UsersIcon } from "./Icon";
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
    <nav aria-label="Main" className="main-nav">
      <div className="nav-group-label" aria-hidden="true">Workspace</div>
      <NavLink to="/" end><GridIcon />Workspaces</NavLink>
      {/* US-H3.2: SCR-WORKSPACE-TRASH */}
      <NavLink to="/trash"><TrashIcon />Trash</NavLink>
      {user?.admin && (
        <>
          <div className="nav-group-label" aria-hidden="true">Organization</div>
          <NavLink to="/admin/users"><UserIcon />Admin · Users</NavLink>
          {/* US-H5.1: SCR-ADMIN-GROUPS */}
          <NavLink to="/admin/groups"><UsersIcon />Admin · Groups</NavLink>
          {/* US-H10.3: SCR-ADMIN-BRANDING */}
          <NavLink to="/admin/branding"><ImageIcon />Admin · Branding</NavLink>
        </>
      )}
    </nav>
  );
}

export function Layout({ crumbs, role, side, children }: { crumbs: Crumb[]; role?: Access | null; side?: ReactNode; children: ReactNode }) {
  const { user, signOut } = useSession();
  const inShell = useContext(InShell);
  if (inShell) return <>{children}</>;
  const who = user ? user.name || user.email : "";
  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-left">
          <Link to="/" className="logo"><HubMark className="logo-mark" /><span className="logo-text">Open Doc Hub</span></Link>
          {crumbs.length > 0 && <span className="top-sep" aria-hidden="true" />}
          <nav className="crumbs" aria-label="Breadcrumb">
            {crumbs.map((c, i) => (
              <span key={i} className="crumb">
                {i > 0 && <ChevronRightIcon className="icon crumb-sep" />}
                {c.to ? <Link to={c.to}>{c.label}</Link> : <b>{c.label}</b>}
              </span>
            ))}
          </nav>
          {role && <span className={`pill role-${role}`} title="Your role in this workspace">{role}</span>}
        </div>
        <div className="topbar-search">
          <DocSearch />
        </div>
        <div className="topbar-right">
          <ThemeToggle />
          {user && <NotifyBell />}
          {user && <span className="top-sep" aria-hidden="true" />}
          {/* US-H3.4/AC4: every signed-in user reaches SCR-ACCOUNT-TOKENS from here. */}
          {user && <Link to="/account/tokens" className="btn ghost top-link"><KeyIcon /><span>API tokens</span></Link>}
          {/* US-H11.7: and SCR-ACCOUNT-FORGES. */}
          {user && <Link to="/account/forges" className="btn ghost top-link"><GitBranchIcon /><span>Git accounts</span></Link>}
          {user && (
            <span className="top-user" title={user.email}>
              <span className="avatar" aria-hidden="true">{who.slice(0, 1).toUpperCase()}</span>
              <span className="who-name">{who}</span>
            </span>
          )}
          {/* Signed out, the router's guard sends the page to SCR-AUTH-LOGIN once; a second navigation would mount it twice. */}
          <button type="button" className="btn ghost top-link" onClick={() => void signOut()}><LogOutIcon /><span>Sign out</span></button>
        </div>
      </header>
      <div className="body">
        <aside className="side">{side ?? <MainNav />}</aside>
        <main className="main"><div className="main-inner">{children}</div></main>
      </div>
    </div>
  );
}
