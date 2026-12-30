// The spec endpoints as the portal calls them (US-H11.3 to US-H11.6, US-H11.8). Each function names the endpoint it calls (AGENTS.md).
import { enc, send } from "../api";

export interface SpecRow {
  path: string;
  id: string;
  title: string;
  status: "draft" | "approved";
  archived: boolean;
  /** Stories done, out of `total`. */
  done: number;
  total: number;
  /** Approved on this branch and not on the default one. */
  onlyHere: boolean;
}

export interface SpecListView {
  ref: string;
  defaultBranch: string;
  branches: string[];
  commit: string;
  /** The branch has a specs/ folder. */
  folder: boolean;
  specs: SpecRow[];
  /** file: empty for a problem between stories. */
  problems: { file: string; reason: string }[];
}

/** A story in a list; one that doesn't exist has only its id. */
export interface StoryRow {
  id: string;
  title: string;
  path: string;
  status: string;
  /** Criteria ticked, out of `total`. */
  done: number;
  total: number;
}

/** US-H11.4: what a path under specs/ holds on a branch. */
export interface SpecDoc {
  kind: "spec" | "story" | "doc";
  /** The repository's git URL. */
  url: string;
  ref: string;
  defaultBranch: string;
  commit: string;
  /** The file `body` is from; the folder when a spec has no spec.md. */
  path: string;
  /** Markdown, without the frontmatter. */
  body: string;
  /** The spec, also of a story. */
  spec: Omit<SpecRow, "onlyHere"> | null;
  /** The path of the spec's design.md, empty without one. */
  design: string;
  /** Of a spec. */
  stories: StoryRow[];
  story: {
    id: string;
    title: string;
    /** slice, bug or task; empty for a user story. */
    kind: string;
    status: string;
    priority: string;
    note: string;
    ac: { id: string; text: string; done: boolean; uc?: string }[];
    acDone: number;
  } | null;
  /** The stories it waits for. */
  after: StoryRow[];
  report: { path: string; body: string } | null;
}

// API-SPEC-GET — a file or a spec's folder (`path` starts with specs/) on a branch, the default one when it is empty; 404 for
// one that isn't there
export async function getSpecDoc(ws: string, repo: string, path: string, branch: string): Promise<SpecDoc> {
  const parts = path.split("/");
  // fetch would resolve these into another endpoint's URL.
  if (parts.some((p) => p === "." || p === "..")) throw new Error(`no file ${path}`);
  const query = branch ? `?ref=${enc(branch)}` : "";
  return (await (await send("GET", `/api/workspaces/${enc(ws)}/spec-repos/${enc(repo)}/${parts.map(enc).join("/")}${query}`)).json()) as SpecDoc;
}

// API-SPEC-LIST — the specs of a branch, the default one when it is empty; 404 for a branch that doesn't exist
export async function listSpecs(ws: string, repo: string, branch: string): Promise<SpecListView> {
  const query = branch ? `?ref=${enc(branch)}` : "";
  return (await (await send("GET", `/api/workspaces/${enc(ws)}/spec-repos/${enc(repo)}/specs${query}`)).json()) as SpecListView;
}

/** US-H11.5: branch patterns, where * matches any text. */
export interface SpecRule { source: string; target: string }

/** Why a repository has no pull requests here: its host, or a deploy key where a token is needed. */
interface Unavailable { why: "host" | "token"; message: string }

/** An open pull request, or a GitLab merge request. */
export interface SpecPull {
  number: number;
  title: string;
  author: string;
  source: string;
  target: string;
  /** The paths of the specs it changes; empty when it changes none. */
  specs: string[];
  approval: "approved" | "changes_requested" | "pending";
}
export interface SpecPullList { forge: "github" | "gitlab" | null; unavailable: Unavailable | null; rules: SpecRule[]; pulls: SpecPull[] }
export interface SpecRulePreview { unavailable: Unavailable | null; pulls: Omit<SpecPull, "approval">[] }

const repoUrl = (ws: string, repo: string): string => `/api/workspaces/${enc(ws)}/spec-repos/${enc(repo)}`;

// API-SPECPULL-LIST — the open pull requests that match a rule and change specs/; all: also those that don't change it
export const listSpecPulls = async (ws: string, repo: string, all: boolean): Promise<SpecPullList> =>
  (await send("GET", `${repoUrl(ws, repo)}/pulls${all ? "?all=1" : ""}`)).json() as Promise<SpecPullList>;

type Mark = "added" | "changed" | "removed";
/** US-H11.6: what a pull request changes, compared with the merge base; a change of null: the same there. */
export interface SpecPullStory {
  id: string;
  title: string;
  path: string;
  status: string;
  change: Mark | null;
  /** Markdown; empty when the file is the same. */
  body: string;
  /** before: the old text of a reworded criterion. */
  ac: { id: string; text: string; done: boolean; change: Mark | "ticked" | "unticked" | null; before: string | null }[];
}
export interface SpecPullSpec { path: string; id: string; title: string; status: string; change: Mark; body: string; stories: SpecPullStory[] }
export interface SpecPullView extends Omit<SpecPull, "specs" | "approval"> {
  forge: "github" | "gitlab";
  /** Its page on the forge. */
  url: string;
  /** Its source branch is in another repository. */
  fork: boolean;
  state: "open" | "closed" | "merged";
  /** The commit that was read. */
  commit: string;
  approvers: string[];
  specs: SpecPullSpec[];
  /** The files under specs/, and how many others it changes. */
  files: { path: string; diff: string }[];
  outside: number;
}

// API-SPECPULL-GET — what a pull request changes in the specs; 404 for an unknown number
export const getSpecPull = async (ws: string, repo: string, number: string): Promise<SpecPullView> =>
  (await send("GET", `${repoUrl(ws, repo)}/pulls/${enc(number)}`)).json() as Promise<SpecPullView>;

// API-SPECPULL-GET — its last commit alone
export const getSpecPullHead = async (ws: string, repo: string, number: string): Promise<{ commit: string }> =>
  (await send("GET", `${repoUrl(ws, repo)}/pulls/${enc(number)}?head=1`)).json() as Promise<{ commit: string }>;

/** US-H11.8: the commit that is approved or waits for it, whether the call wrote it, and why the forge refused the approval. */
export interface SpecApproval { commit: string; written: boolean; refused: string | null }

// API-SPECPULL-APPROVE — marks the drafts among `specs` (folders) approved in one commit on `commit`, the one being read, and
// approves the pull request; 409 with `moved` in the error's body when it has a newer commit
export const approveSpecPull = async (ws: string, repo: string, number: string, commit: string, specs: string[]): Promise<SpecApproval> =>
  (await send("POST", `${repoUrl(ws, repo)}/pulls/${enc(number)}/approve`, { json: { commit, specs } })).json() as Promise<SpecApproval>;

// API-SPECRULE-LIST — the repository's branch rules
export const getSpecRules = async (ws: string, repo: string): Promise<{ rules: SpecRule[] }> =>
  (await send("GET", `${repoUrl(ws, repo)}/rules`)).json() as Promise<{ rules: SpecRule[] }>;

// API-SPECRULE-SET — replaces them (owners)
export const setSpecRules = async (ws: string, repo: string, rules: SpecRule[]): Promise<{ rules: SpecRule[] }> =>
  (await send("PUT", `${repoUrl(ws, repo)}/rules`, { json: { rules } })).json() as Promise<{ rules: SpecRule[] }>;

// API-SPECRULE-PREVIEW — the open pull requests a rule would match, without saving it (owners)
export const previewSpecRule = async (ws: string, repo: string, rule: SpecRule): Promise<SpecRulePreview> =>
  (await send("POST", `${repoUrl(ws, repo)}/rules/preview`, { json: rule })).json() as Promise<SpecRulePreview>;
