// The portal sidebar's tree of guides (US-H2.1/AC1, AC2): groups (folders) nested to any depth, the current page
// highlighted (aria-current) and the groups above it unfolded; any group folds and unfolds on click.
import { useEffect, useState } from "react";
import { NavLink } from "react-router-dom";
import { enc, filePath } from "../api";
import { ChevronRightIcon } from "../Icon";
import type { Audience, GuideGroup, GuideNode } from "./api";
import { MoreMenu, type MoreItem } from "./MoreMenu";

/** US-H5.2/AC5: what the tree shows for a folder's or page's audience when it isn't members. */
export function AudienceMark({ audience }: { audience?: Audience }) {
  if (!audience || audience === "members") return null;
  return <span className={`aud aud-${audience}`} title={audience === "public" ? "Public: anyone can read it" : "Shared with groups"}>{audience === "public" ? "Public" : "Groups"}</span>;
}

/** US-H6.6/AC4: a page's open comment threads, in a sidebar; nothing for none. */
export function CommentCount({ count }: { count?: number }) {
  return count ? <span className="cm-count" title={`${count} open comment thread${count === 1 ? "" : "s"}`}>{count}</span> : null;
}

interface TreeProps {
  ws: string;
  current: string;
  /** US-H5.2/AC5: the effective audience of each folder and page that isn't members, by path. */
  marks?: Record<string, Audience>;
  /** US-H6.6/AC4: the open comment threads of each page that has some, by path. */
  counts?: Record<string, number>;
  /** US-H5.2/AC5: a folder's ⋯ menu (Who can read…, Move…); none when empty. */
  folderMenu?(group: GuideGroup): MoreItem[];
  /** SCR-PUBLIC-DOCS: a page's public URL; left out, its member URL. */
  pageUrl?(path: string): string;
}

const urlOf = ({ ws, pageUrl }: TreeProps, path: string): string => pageUrl?.(path) ?? guideUrl(ws, path);

export const guideUrl = (ws: string, path: string): string => `/w/${enc(ws)}/guides/${filePath(path)}`;

/** The first page of the tree, in sidebar order. */
export function firstPage(nodes: GuideNode[]): string | undefined {
  for (const n of nodes) {
    const p = n.kind === "page" ? n.path : n.page ?? firstPage(n.children);
    if (p) return p;
  }
  return undefined;
}

/** The titles of the groups `path` sits in, outermost first; a folder's own page is not in that folder. */
export function trail(nodes: GuideNode[], path: string): string[] {
  for (const n of nodes) if (n.kind === "group" && path.startsWith(`${n.path}/`)) return n.page === path ? [] : [n.title, ...trail(n.children, path)];
  return [];
}

/** UC-004: whether page `path` is in a folder closed to the caller; a folder's own page is on the folder's node. */
export const isClosed = (nodes: GuideNode[], path: string): boolean => nodes.some((n) =>
  (n.editable === false && (n.kind === "page" ? n.path : n.page) === path) || (n.kind === "group" && isClosed(n.children, path)));

const indent = (depth: number) => ({ paddingLeft: 8 + depth * 12 });

export function SideTree({ tree, ...props }: TreeProps & { tree: GuideNode[] }) {
  return (
    <nav className="tree" aria-label="Guides">
      <Level {...props} nodes={tree} depth={0} />
    </nav>
  );
}

function Level({ nodes, depth, ...props }: TreeProps & { nodes: GuideNode[]; depth: number }) {
  return (
    <ul>
      {nodes.map((n) => (
        <li key={n.path}>
          {n.kind === "group"
            ? <Group {...props} group={n} depth={depth} />
            : <NavLink to={urlOf(props, n.path)} end style={indent(depth)}>{n.title}<AudienceMark audience={props.marks?.[n.path]} /><CommentCount count={props.counts?.[n.path]} /></NavLink>}
        </li>
      ))}
    </ul>
  );
}

/** Folds and unfolds a folder whose title opens its own page (US-H7.3/AC3); nothing when the page is all it holds. */
export function Fold({ group, open, onToggle }: { group: GuideGroup; open: boolean; onToggle(): void }) {
  if (!group.children.length) return null;
  return (
    <button type="button" className="fold" aria-expanded={open} aria-label={`Pages in ${group.title}`} onClick={onToggle}>
      <ChevronRightIcon className="icon chev" />
    </button>
  );
}

function Group({ group, depth, ...props }: TreeProps & { group: GuideGroup; depth: number }) {
  const holds = props.current.startsWith(`${group.path}/`);
  const [open, setOpen] = useState(holds);
  useEffect(() => {
    if (holds) setOpen(true);
  }, [holds]);
  const items = props.folderMenu?.(group) ?? [];
  return (
    <>
      <div className="grp-row">
        {group.page !== undefined ? (
          <>
            <NavLink to={urlOf(props, group.page)} end style={indent(depth)}>
              {group.title}<AudienceMark audience={props.marks?.[group.path]} /><CommentCount count={props.counts?.[group.page]} />
            </NavLink>
            <Fold group={group} open={open} onToggle={() => setOpen((o) => !o)} />
          </>
        ) : (
          <button type="button" className="grp" aria-expanded={open} style={indent(depth)} onClick={() => setOpen((o) => !o)}>
            {group.title}<AudienceMark audience={props.marks?.[group.path]} /> <ChevronRightIcon className="icon chev" />
          </button>
        )}
        <MoreMenu label={`More actions for ${group.title}`} items={items} />
      </div>
      {open && <Level {...props} nodes={group.children} depth={depth + 1} />}
    </>
  );
}
