// The guide tree of SCR-MANAGE-CONTENT (US-H7.2/AC1, AC4): each page opens in the editor; for an editor each page and
// folder has a ⋯ menu and is dragged onto a folder, a page (its folder) or the empty space (the top) to move it. UC-004:
// nothing is dragged out of or into a folder closed to the caller.
import { useEffect, useState, type DragEvent } from "react";
import { NavLink } from "react-router-dom";
import { enc, filePath } from "../api";
import { ChevronRightIcon } from "../Icon";
import type { Audience, GuideGroup, GuideNode } from "../portal/api";
import { MoreMenu, type MoreItem } from "../portal/MoreMenu";
import { AudienceMark, Fold } from "../portal/SideTree";

export const contentUrl = (ws: string, path: string): string => `/w/${enc(ws)}/manage/content${path ? `/${filePath(path)}` : ""}`;

/** The folder a guide or folder is in; "" is the top. */
export const parentOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));
export const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
export const childOf = (folder: string, name: string): string => (folder ? `${folder}/${name}` : name);

const canDrop = (node: GuideNode, folder: string): boolean =>
  parentOf(node.path) !== folder && !(node.kind === "group" && (folder === node.path || folder.startsWith(`${node.path}/`)));

interface TreeProps {
  ws: string;
  current: string;
  marks?: Record<string, Audience>;
  /** A page's or folder's ⋯ menu; none when empty. */
  menu(node: GuideNode): MoreItem[];
}
interface RowProps extends TreeProps {
  over?: string;
  drag(node: GuideNode): object;
  /** open: false for a folder closed to the caller. */
  drop(folder: string, open?: boolean): object;
}

/** onMove: `node` was dropped on `folder`; without it nothing is dragged. */
export function ContentTree({ tree, onMove, ...props }: TreeProps & { tree: GuideNode[]; onMove?(node: GuideNode, folder: string): void }) {
  const [dragged, setDragged] = useState<GuideNode>();
  const [over, setOver] = useState<string>();
  const end = () => { setDragged(undefined); setOver(undefined); };

  const drag = (node: GuideNode) => (onMove && node.editable !== false ? {
    draggable: true,
    onDragStart: (e: DragEvent) => {
      // Firefox drags nothing without data.
      e.dataTransfer.setData("text/plain", node.path);
      setDragged(node);
    },
    onDragEnd: end,
  } : {});

  const drop = (folder: string, open = true) => {
    if (!onMove || !dragged) return {};
    const allowed = open && canDrop(dragged, folder);
    return {
      // Stopped either way: a row that refuses the drop must not pass it on to the top.
      onDragOver: (e: DragEvent) => {
        e.stopPropagation();
        if (allowed) e.preventDefault();
        setOver(allowed ? folder : undefined);
      },
      onDrop: (e: DragEvent) => {
        e.stopPropagation();
        e.preventDefault();
        end();
        if (allowed) onMove(dragged, folder);
      },
    };
  };

  return (
    <nav className={`tree content-tree${over === "" ? " over" : ""}`} aria-label="Guides" {...drop("")}>
      <Level {...props} nodes={tree} depth={0} over={over} drag={drag} drop={drop} />
    </nav>
  );
}

const indent = (depth: number) => ({ paddingLeft: 8 + depth * 12 });

function Level({ nodes, depth, ...props }: RowProps & { nodes: GuideNode[]; depth: number }) {
  return (
    <ul>
      {nodes.map((n) => (
        <li key={`${n.kind}:${n.path}`}>
          {n.kind === "group" ? <Group {...props} group={n} depth={depth} /> : (
            <div className="grp-row" {...props.drag(n)} {...props.drop(parentOf(n.path), n.editable !== false)}>
              <NavLink to={contentUrl(props.ws, n.path)} end style={indent(depth)}>{n.title}<AudienceMark audience={props.marks?.[n.path]} /></NavLink>
              <MoreMenu label={`More actions for ${n.title}`} items={props.menu(n)} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

function Group({ group, depth, ...props }: RowProps & { group: GuideGroup; depth: number }) {
  const holds = props.current.startsWith(`${group.path}/`);
  const [open, setOpen] = useState(holds);
  useEffect(() => {
    if (holds) setOpen(true);
  }, [holds]);
  return (
    <>
      <div className={`grp-row${props.over === group.path ? " over" : ""}`} {...props.drag(group)} {...props.drop(group.path, group.editable !== false)}>
        {group.page !== undefined ? (
          <>
            <NavLink to={contentUrl(props.ws, group.page)} end style={indent(depth)}>{group.title}<AudienceMark audience={props.marks?.[group.path]} /></NavLink>
            <Fold group={group} open={open} onToggle={() => setOpen((o) => !o)} />
          </>
        ) : (
          <button type="button" className="grp" aria-expanded={open} style={indent(depth)} onClick={() => setOpen((o) => !o)}>
            {group.title}<AudienceMark audience={props.marks?.[group.path]} /> <ChevronRightIcon className="icon chev" />
          </button>
        )}
        <MoreMenu label={`More actions for ${group.title}`} items={props.menu(group)} />
      </div>
      {open && <Level {...props} nodes={group.children} depth={depth + 1} />}
    </>
  );
}
