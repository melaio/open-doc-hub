// The left sidebar of SCR-MANAGE-SHELL (US-H7.1): its sections, each marked read-only when the caller's role can't change
// it (AC4), Users and Groups for an org admin only (AC3), and icons alone below 900 px (AC6).
import { useSyncExternalStore, type ComponentType } from "react";
import { NavLink } from "react-router-dom";
import { enc, type Access, type Role } from "../api";
import { CodeIcon, CommentIcon, DashboardIcon, FileTextIcon, GridIcon, KeyIcon, ListIcon, PencilIcon, TrashIcon, UserIcon, UsersIcon } from "../Icon";
import { atLeast } from "../util";

/** change: the least role that changes something there; admin: for org admins only. */
export interface ManageSection { id: string; label: string; icon: ComponentType<{ className?: string }>; change: Role; admin?: boolean }

const SECTIONS: readonly ManageSection[] = [
  // US-H7.8: SCR-MANAGE-OVERVIEW changes nothing, so it is never read-only.
  { id: "overview", label: "Overview", icon: DashboardIcon, change: "viewer" },
  { id: "content", label: "Content", icon: FileTextIcon, change: "editor" },
  // US-H9.1: SCR-MANAGE-FEEDBACK, read and acted on by editors.
  { id: "feedback", label: "Feedback", icon: CommentIcon, change: "editor" },
  // The git source is the owner's (spec H7 Decisions); editors still add and import API sources there.
  { id: "sources", label: "Sources", icon: CodeIcon, change: "owner" },
  // US-H11.2: SCR-MANAGE-SPECREPOS
  { id: "spec-repos", label: "Spec repositories", icon: ListIcon, change: "owner" },
  { id: "members", label: "Members", icon: UsersIcon, change: "owner" },
  { id: "env", label: "Env", icon: KeyIcon, change: "editor" },
  { id: "trash", label: "Trash", icon: TrashIcon, change: "editor" },
  { id: "settings", label: "Settings", icon: PencilIcon, change: "owner" },
  { id: "users", label: "Users", icon: UserIcon, change: "owner", admin: true },
  { id: "groups", label: "Groups", icon: GridIcon, change: "owner", admin: true },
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
  return (
    <nav aria-label="Manage" className={`manage-nav${collapsed ? " collapsed" : ""}`}>
      {sectionsFor(admin).map(({ id, label, icon: SectionIcon, change, admin: org }) => {
        const readOnly = !org && !atLeast(role, change);
        const name = readOnly ? `${label} (read-only)` : label;
        return (
          <NavLink key={id} to={`/w/${enc(ws)}/manage/${id}`} aria-label={name} title={name}>
            <SectionIcon />
            {!collapsed && label}
            {!collapsed && readOnly && <span className="pill">read-only</span>}
          </NavLink>
        );
      })}
    </nav>
  );
}
