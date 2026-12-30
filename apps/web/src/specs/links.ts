// US-H11.4: the addresses of the spec pages, and where a link written in a spec file leads (AC3). A page's address follows
// the file's path in the repository: /w/<ws>/specs/<repository>/specs/<folder>/<file>.md?branch=<branch>.
import { enc } from "../api";

/** Where a file is: its links start from there. */
export interface Place {
  ws: string;
  repo: string;
  /** The branch in the page's address, empty for the default one. */
  branch: string;
  /** The branch that is read. */
  ref: string;
  /** The repository's git URL. */
  url: string;
  /** The file's path, from the repository's root. */
  path: string;
}

const encodePath = (path: string): string => path.split("/").map(enc).join("/");
const onBranch = (branch: string): string => (branch ? `?branch=${enc(branch)}` : "");

/** SCR-SPEC-LIST of a repository. */
export const specListUrl = (ws: string, repo: string, branch = ""): string => `/w/${enc(ws)}/specs/${enc(repo)}${onBranch(branch)}`;

/** US-H11.5: SCR-SPEC-PULLS of a repository. */
export const specPullsUrl = (ws: string, repo: string): string => `${specListUrl(ws, repo)}/pulls`;
/** US-H11.6: SCR-SPEC-PULL. */
export const specPullUrl = (ws: string, repo: string, number: number): string => `${specPullsUrl(ws, repo)}/${number}`;
/** US-H11.5: a branch rule as one text. */
export const ruleText = (rule: { source: string; target: string }): string => `${rule.source} → ${rule.target}`;
/** US-H11.5: a changed spec's path without specs/. */
export const specName = (path: string): string => path.replace(/^specs\//, "");

/** The page of a file or a spec's folder; `path` is under specs/. */
export const specPageUrl = (ws: string, repo: string, path: string, branch = ""): string =>
  `/w/${enc(ws)}/specs/${enc(repo)}/${encodePath(path)}${onBranch(branch)}`;

/** The repository's page on its forge, from its https://, ssh:// or user@host:path URL. */
export function repoWebUrl(url: string): string | undefined {
  const m = /^(?:https:\/\/|ssh:\/\/(?:[^@/]+@)?)([^/]+)\/(.+)$/.exec(url) ?? /^(?:[^@/:]+@)?([^/:]+):(.+)$/.exec(url);
  if (!m) return undefined;
  // An ssh port is not the web's.
  const host = url.startsWith("https://") ? m[1]! : m[1]!.replace(/:\d+$/, "");
  const path = m[2]!.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "");
  return `https://${host}/${path}`;
}

/** The repository's files on its forge. */
function blobUrl(url: string): string | undefined {
  const repo = repoWebUrl(url);
  // A host that isn't named after GitHub is taken for a self-managed GitLab.
  return repo && `${repo}/${/^https:\/\/[^/]*github/i.test(repo) ? "" : "-/"}blob`;
}

/** Where a link leads: Markdown under specs/ opens in the hub, any other file on the forge; undefined: nowhere. */
export function linkTo(href: string, at: Place): string | undefined {
  if (href.startsWith("#") || /^(?:https?|mailto):/i.test(href)) return href;
  // Another scheme, such as javascript: or Melaio's conversation:, opens nothing.
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) return undefined;
  const base = `http://repo/${encodePath(at.path)}`;
  if (!URL.canParse(href, base)) return undefined;
  const { pathname, hash } = new URL(href, base);
  if (pathname === "/specs/") return specListUrl(at.ws, at.repo, at.branch);
  if (/^\/specs\/.*(?:\.md|\/)$/i.test(pathname)) return `/w/${enc(at.ws)}/specs/${enc(at.repo)}${pathname}${onBranch(at.branch)}${hash}`;
  const blob = blobUrl(at.url);
  return blob && `${blob}/${encodePath(at.ref)}${pathname}${hash}`;
}
