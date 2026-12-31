// The left sidebar of SCR-MANAGE-SHELL (US-H7.1): its sections, each marked read-only when the caller's role can't change
// it (AC4), Users, Groups and Branding for an org admin only (AC3), and icons alone below 900 px (AC6).
import { Fragment, useSyncExternalStore, type ComponentType } from "react";
import { Link, NavLink } from "react-router-dom";
import { enc, type Access, type Role } from "../api";
import { ArrowLeftIcon, CodeIcon, CommentIcon, DashboardIcon, FileTextIcon, GitBranchIcon, GridIcon, ImageIcon, KeyIcon, SettingsIcon, TrashIcon, UserIcon, UsersIcon } from "../Icon";
import { atLeast } from "../util";

/** change: the least role that changes something there; admin: for org admins only. */
export interface ManageSection {
  id: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  change: Role;
  group: "overview" | "content" | "workspace" | "org";
  admin?: boolean;
}

const GROUP_LABEL: Record<ManageSection["group"], string | undefined> = {
  overview: undefined,
  content: "Content & Sources",
  workspace: "Workspace",
  org: "Organization",
};

const SECTIONS: readonly ManageSection[] = [
  // US-H7.8: SCR-MANAGE-OVERVIEW changes nothing, so it is never read-only.
  { id: "overview", label: "Overview", icon: DashboardIcon, change: "viewer", group: "overview" },
  { id: "content", label: "Content", icon: FileTextIcon, change: "editor", group: "content" },
  // US-H9.1: SCR-MANAGE-FEEDBACK, read and acted on by editors.
  { id: "feedback", label: "Feedback", icon: CommentIcon, change: "editor", group: "content" },
  // The git source is the owner's (spec H7 Decisions); editors still add and import API sources there.
  { id: "sources", label: "Sources", icon: CodeIcon, change: "owner", group: "content" },
  // US-H11.2: SCR-MANAGE-SPECREPOS
  { id: "spec-repos", label: "Spec repositories", icon: GitBranchIcon, change: "owner", group: "content" },
  { id: "members", label: "Members", icon: UsersIcon, change: "owner", group: "workspace" },
  { id: "env", label: "Env", icon: KeyIcon, change: "editor", group: "workspace" },
  { id: "trash", label: "Trash", icon: TrashIcon, change: "editor", group: "workspace" },
  { id: "settings", label: "Settings", icon: SettingsIcon, change: "owner", group: "workspace" },
  { id: "users", label: "Users", icon: UserIcon, change: "owner", group: "org", admin: true },
  { id: "groups", label: "Groups", icon: GridIcon, change: "owner", group: "org", admin: true },
  // US-H10.3: SCR-ADMIN-BRANDING, the hub's own logo and favicon.
  { id: "branding", label: "Branding", icon: ImageIcon, change: "owner", group: "org", admin: true },
];

export const sectionsFor = (admin: boolean): ManageSection[] => SECTIONS.filter((s) => admin || !s.admin);

const NARROW = "(max-width: 899.98px)";
function watchNarrow(changed: () => void): () => void {
  const query = window.matchMedia?.(NARROW);
  query?.addEventListener("change", changed);
  return () => query?.removeEventListener("change", changed);
}
const isNarrow = (): boolean => window.matchMedia?.(NARROW).matches ?? false;

export function ManageSidebar({ ws, role, admin }: { ws: string; role: Access | null | undefined; admin: boolean }) {
  const collapsed = useSyncExternalStore(watchNarrow, isNarrow);
  const list = sectionsFor(admin);
  return (
    <div className={`manage-side${collapsed ? " collapsed" : ""}`}>
      <div className="side-ws">
        {!collapsed && (
          <div className="side-ws-head">
            <span className="side-ws-name" title={ws}>{ws}</span>
            {role && <span className={`pill role-${role}`}>{role}</span>}
          </div>
        )}
        <Link to={`/w/${enc(ws)}/guides`} className="side-back" title={`Back to ${ws} docs`} aria-label={`Back to ${ws} docs`}>
          <ArrowLeftIcon />
          {!collapsed && <span>Back to docs</span>}
        </Link>
      </div>
      <nav aria-label="Manage" className={`manage-nav${collapsed ? " collapsed" : ""}`}>
        {list.map(({ id, label, icon: SectionIcon, change, group, admin: org }, i) => {
          const prev = i > 0 ? list[i - 1]!.group : undefined;
          const newGroup = prev !== undefined && prev !== group;
          const heading = newGroup ? GROUP_LABEL[group] : undefined;
          const readOnly = !org && !atLeast(role, change);
          const name = readOnly ? `${label} (read-only)` : label;
          return (
            <Fragment key={id}>
              {newGroup && (collapsed
                ? <span className="nav-sep" aria-hidden="true" />
                : heading && <div className="nav-group-label" aria-hidden="true">{heading}</div>)}
              <NavLink to={`/w/${enc(ws)}/manage/${id}`} aria-label={name} title={name}>
                <SectionIcon />
                {!collapsed && <span className="nav-label">{label}</span>}
                {!collapsed && readOnly && <span className="pill nav-ro">read-only</span>}
              </NavLink>
            </Fragment>
          );
        })}
      </nav>
    </div>
  );
}
