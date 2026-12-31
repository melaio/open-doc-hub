// The API Reference sidebar (US-H2.3/AC2): back to the picker, the API's name, Overview, Authentication and
// Errors, then the tag groups, tags and sub-tags (US-H2.2/AC3) with their endpoint counts. A group folds and unfolds on
// click; top-level groups and the groups holding the open endpoint start unfolded. US-H5.2/AC5: the API, each tag
// folder and each endpoint show their audience when it isn't members, and a ⋯ menu with Who can read….
import { useEffect, useState } from "react";
import { Link, NavLink } from "react-router-dom";
import { enc } from "../../api";
import { ArrowLeftIcon, ChevronRightIcon } from "../../Icon";
import type { AudienceTarget } from "../api";
import { MoreMenu, type MoreItem } from "../MoreMenu";
import { AudienceMark, CommentCount } from "../SideTree";
import { apiUrl, endpointUrl, holds, type ApiInfo, type RefGroup, type RefMarks, type RefNode } from "./api";

/** Where the sidebar's links lead: the member pages, or a site's public ones (SCR-PUBLIC-DOCS). */
export interface ApiUrls { all: string; api: string; endpoint(method: string, path: string): string }

const memberUrls = (ws: string, col: string): ApiUrls => ({
  all: `/w/${enc(ws)}/api`, api: apiUrl(ws, col), endpoint: (method, path) => endpointUrl(ws, col, method, path),
});

interface SideProps {
  urls: ApiUrls;
  col: string;
  current: string;
  /** US-H5.2/AC5: the effective audiences the sidebar marks. */
  marks?: RefMarks;
  /** US-H6.6/AC4: the open comment threads of each endpoint that has some, by id, and of the overview, under "". */
  counts?: Record<string, number>;
  /** US-H5.2/AC5: opens SCR-AUDIENCE-DIALOG for a target; no ⋯ menus without it. */
  onAudience?(target: AudienceTarget, title: string): void;
}

const whoCanRead = (props: SideProps, target: AudienceTarget, title: string): MoreItem[] =>
  props.onAudience ? [{ label: "Who can read…", onSelect: () => props.onAudience?.(target, title) }] : [];

export function ApiSide({ ws, urls, api, tree, ...rest }: Omit<SideProps, "urls"> & { ws: string; urls?: ApiUrls; api?: ApiInfo; tree: RefNode[] }) {
  const props: SideProps = { ...rest, urls: urls ?? memberUrls(ws, rest.col) };
  const { col } = props;
  const base = props.urls.api;
  return (
    <nav className="tree" aria-label="API">
      <Link to={props.urls.all} className="back"><ArrowLeftIcon />All APIs</Link>
      {api && (
        <div className="api-title">
          <span>{api.title}</span>
          <AudienceMark audience={props.marks?.api} />
          <MoreMenu label={`More actions for ${api.title}`} items={whoCanRead(props, { api: col }, api.title)} />
        </div>
      )}
      <ul>
        <li><NavLink to={base} end>Overview<CommentCount count={props.counts?.[""]} /></NavLink></li>
        <li><Link to={`${base}#authentication`}>Authentication</Link></li>
        <li><Link to={`${base}#errors`}>Errors</Link></li>
      </ul>
      <Level {...props} nodes={tree} depth={0} />
    </nav>
  );
}

function Level({ nodes, depth, ...props }: SideProps & { nodes: RefNode[]; depth: number }) {
  const { urls, col } = props;
  return (
    <ul className={depth ? "sub" : "top"}>
      {nodes.map((n) => (
        <li key={n.kind === "group" ? `g:${n.path}` : `e:${n.id}`}>
          {n.kind === "group"
            ? <Group {...props} group={n} depth={depth} />
            : (
              <div className="grp-row">
                <NavLink to={urls.endpoint(n.method, n.path)} end className={n.deprecated ? "deprecated" : undefined}>
                  <span className={`mb ${n.method.toLowerCase()}`}>{n.method}</span>{" "}{n.name}
                  <AudienceMark audience={props.marks?.ops[n.id]} />
                  <CommentCount count={props.counts?.[n.id]} />
                </NavLink>
                <MoreMenu label={`More actions for ${n.name}`} items={whoCanRead(props, { api: col, endpoint: n.id }, n.name)} />
              </div>
            )}
        </li>
      ))}
    </ul>
  );
}

function Group({ group, depth, ...props }: SideProps & { group: RefGroup; depth: number }) {
  const inside = !!props.current && holds(group, props.current);
  const [open, setOpen] = useState(depth === 0 || inside);
  useEffect(() => {
    if (inside) setOpen(true);
  }, [inside]);
  return (
    <>
      <div className="grp-row">
        <button type="button" className="grp" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {group.name}<AudienceMark audience={props.marks?.tags[group.path]} /> <span className="count" title="Endpoints">{group.count}</span> <ChevronRightIcon className="icon chev" />
        </button>
        <MoreMenu label={`More actions for ${group.name}`} items={whoCanRead(props, { api: props.col, tag: group.path }, group.name)} />
      </div>
      {open && <Level {...props} nodes={group.children} depth={depth + 1} />}
    </>
  );
}
