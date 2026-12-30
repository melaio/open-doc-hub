// US-H11.5: the forges (GitHub and GitLab) that hold the spec repositories, and their open pull requests. Which forge a
// repository is on follows from HUB_GITHUB_URL and HUB_GITLAB_URL. Every call goes to that address alone, through the
// private-address guard of H7's git sources; no message holds a credential, nor what the forge wrote in its answer.
// US-H11.7: and the OAuth calls that connect a member's account (./accounts).
// US-H11.8: and, with a member's token, the commit and the approval; there the forge's own words tell the member why not.
import { readFile } from "node:fs/promises";
import { request, type RequestOptions } from "node:https";
import { setTimeout as sleep } from "node:timers/promises";
import { NetGuard } from "@beepost-hub/runner";
import { DEFAULT_GITHUB_URL, DEFAULT_GITLAB_URL } from "../config";
import { checkGitHost, type GitOptions } from "../git/source";
import { HubError } from "../storage/errors";

export type ForgeKind = "github" | "gitlab";
export const FORGE_KINDS: readonly ForgeKind[] = ["github", "gitlab"];
export type Approval = "approved" | "changes_requested" | "pending";

const LABEL: Record<ForgeKind, string> = { github: "GitHub", gitlab: "GitLab" };
const TIMEOUT_MS = 20_000;
const MAX_BODY = 20 * 1024 * 1024;
/** 100 items each. */
const MAX_PAGES = 50;
/** GitLab sees a new commit in the merge request a moment later: how often, and how far apart, an approval is tried. */
const APPROVE_TRIES = 10;
const APPROVE_WAIT_MS = 1000;
const MAX_REASON = 500;

export interface ForgePull {
  number: number;
  title: string;
  author: string;
  source: string;
  target: string;
  /** The source branch's last commit. */
  head: string;
  /** GitLab says it in the list; on GitHub it is in the reviews. */
  changesRequested: boolean;
  /** US-H11.6: its source branch is in another repository. */
  fork: boolean;
  state: PullState;
}
export type PullState = "open" | "closed" | "merged";

/** US-H11.8: a commit on top of `head`, the branch's last one, whose tree is `tree`. */
export interface NewCommit {
  branch: string;
  head: string;
  tree: string;
  message: string;
  /** last: the last commit that changed the file. */
  files: { path: string; mode: string; content: string; last: string }[];
}

/** A repository on its forge. */
export interface ForgeRepo {
  kind: ForgeKind;
  openPulls(): Promise<ForgePull[]>;
  /** The files a pull request changes, a renamed one under both names. */
  files(number: number): Promise<string[]>;
  approval(pull: ForgePull): Promise<Approval>;
  /** US-H11.6: one pull request, open or not; 404 for a number it doesn't have. */
  pull(number: number): Promise<ForgePull>;
  /** US-H11.6: who approves it now. */
  approvers(number: number): Promise<string[]>;
  /** US-H11.6: the ref that has its last commit, also of a fork's. */
  ref(number: number): string;
  /** US-H11.6: its page on the forge. */
  page(number: number): string;
  /** US-H11.8/AC7: throws a 403 that names what `login`, the token's account, needs to push to `branch`. */
  checkPush(branch: string, login: string): Promise<void>;
  /** US-H11.8/AC1: writes it as the token's account and answers its id; BranchMoved when the branch has another last commit. */
  commit(commit: NewCommit): Promise<string>;
  /** US-H11.8/AC5: approves a pull request at `commit`, `fresh` when it was just written; the forge's reason when it refuses. */
  approve(number: number, commit: string, fresh: boolean): Promise<string | null>;
}

export interface ForgeOptions extends Pick<GitOptions, "allowPrivate" | "resolve" | "caFile"> {
  githubUrl?: string;
  gitlabUrl?: string;
  /** US-H11.7: the OAuth clients members connect their accounts with. */
  githubClientId?: string;
  githubClientSecret?: string;
  gitlabClientId?: string;
  gitlabClientSecret?: string;
}

/** US-H11.7: a member's tokens; expiresAt: null for one that doesn't expire. */
export interface ForgeTokens { access: string; refresh: string | null; expiresAt: string | null }
export interface ForgeProfile { login: string; name: string; avatarUrl: string }

/** US-H11.7/AC4: the forge no longer takes a member's token, or refuses to refresh it. */
export class TokenRejected extends HubError {
  constructor(kind: ForgeKind) {
    super(409, `${LABEL[kind]} no longer accepts the hub's access to this account: it expired or was revoked. Connect it again.`);
  }
}

/** US-H11.8/AC4: the source branch has a commit the member hasn't read; `written`: the hub's own, which GitLab put after it. */
export class BranchMoved extends HubError {
  constructor(written?: string) {
    super(409, written
      ? "This pull request changed while it was being approved: another commit came first, so nothing was approved."
      : "This pull request changed since you opened it: nothing was written or approved.", { moved: true, ...(written ? { written } : {}) });
  }
}

/** Where members sign in, and the smallest scope that can commit and approve in a private repository. */
const OAUTH: Record<ForgeKind, { authorize: string; token: string; scope: string }> = {
  github: { authorize: "/login/oauth/authorize", token: "/login/oauth/access_token", scope: "repo" },
  gitlab: { authorize: "/oauth/authorize", token: "/oauth/token", scope: "api" },
};
/** The errors about the hub's own client: they say nothing about the member's token. */
const CLIENT_ERRORS = new Set(["invalid_client", "unauthorized_client", "incorrect_client_credentials", "redirect_uri_mismatch"]);

interface Answer { status: number; headers: Record<string, string | string[] | undefined>; body: string }
interface Outgoing { method: "POST" | "PATCH"; type: string; body: string }

/** What is read of the forges' answers. */
interface GitHubPull {
  number: number; title: string; user: { login: string } | null; state: string; merged_at?: string | null; merged?: boolean;
  /** repo: null once a fork is deleted. */
  head: { ref: string; sha: string; repo?: { full_name: string } | null }; base: { ref: string; repo?: { full_name: string } };
}
interface GitLabPull {
  iid: number; title: string; state: string; author: { username: string } | null; source_branch: string; target_branch: string; sha: string | null;
  detailed_merge_status?: string; source_project_id?: number | null; target_project_id?: number;
}

/** HUB_GITHUB_URL and HUB_GITLAB_URL: https:// without a trailing slash; anything else stops the start-up. */
function forgeUrl(name: string, value: string): URL {
  const url = URL.canParse(value) ? new URL(value) : undefined;
  if (url?.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new Error(`${name} must be an https:// URL`);
  url.pathname = url.pathname.replace(/\/+$/, "");
  return url;
}
const encodeProject = (project: string): string => project.split("/").map(encodeURIComponent).join("/");
const textOf = (url: URL): string => url.href.replace(/\/$/, "");

export class Forges {
  private readonly urls: Record<ForgeKind, URL>;
  private readonly guard: NetGuard;

  constructor(private readonly opts: ForgeOptions) {
    this.urls = {
      github: forgeUrl("HUB_GITHUB_URL", opts.githubUrl || DEFAULT_GITHUB_URL),
      gitlab: forgeUrl("HUB_GITLAB_URL", opts.gitlabUrl || DEFAULT_GITLAB_URL),
    };
    this.guard = new NetGuard({ resolve: opts.resolve });
  }

  /** AC7: the forge a git URL is on and its project there; undefined for any other host. */
  find(remote: string): { kind: ForgeKind; project: string } | undefined {
    const ssh = /^(?:ssh:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/|[^@/]+@([^/:]+):)(.+)$/.exec(remote);
    for (const kind of ["github", "gitlab"] as const) {
      const base = this.urls[kind];
      let path: string | undefined;
      if (ssh) path = (ssh[1] ?? ssh[2])!.toLowerCase() === base.hostname ? ssh[3] : undefined;
      else if (URL.canParse(remote)) {
        const url = textOf(new URL(remote));
        path = url.startsWith(`${textOf(base)}/`) ? decodeURIComponent(url.slice(textOf(base).length)) : undefined;
      }
      if (path) return { kind, project: path.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "") };
    }
    return undefined;
  }

  /** The two addresses, for the message about a repository on neither. */
  get hosts(): string {
    return `${this.urls.github.host} (GitHub) or ${this.urls.gitlab.host} (GitLab)`;
  }

  host(kind: ForgeKind): string {
    return this.urls[kind].host;
  }

  /** US-H11.7/AC1: the variables of its OAuth client that aren't set; none when members can connect to it. */
  missing(kind: ForgeKind): string[] {
    const { id, secret } = this.client(kind);
    const name = `HUB_${kind.toUpperCase()}_CLIENT`;
    return [...(id ? [] : [`${name}_ID`]), ...(secret ? [] : [`${name}_SECRET`])];
  }

  /** The page where the member agrees; challenge: the S256 of the verifier `exchange` sends (PKCE). */
  authorizeUrl(kind: ForgeKind, callback: string, state: string, challenge: string): string {
    return `${textOf(this.urls[kind])}${OAUTH[kind].authorize}?${new URLSearchParams({
      client_id: this.client(kind).id, redirect_uri: callback, response_type: "code", scope: OAUTH[kind].scope, state,
      code_challenge: challenge, code_challenge_method: "S256",
    }).toString()}`;
  }

  exchange(kind: ForgeKind, code: string, verifier: string, callback: string): Promise<ForgeTokens> {
    return this.tokens(kind, { grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: callback });
  }

  refresh(kind: ForgeKind, token: string): Promise<ForgeTokens> {
    return this.tokens(kind, { grant_type: "refresh_token", refresh_token: token });
  }

  /** The account a member's token belongs to. */
  async profile(kind: ForgeKind, token: string): Promise<ForgeProfile> {
    const res = await this.call(kind, `${this.api(kind)}/user`, token);
    if (res.status === 401) throw new TokenRejected(kind);
    if (res.status !== 200) throw new HubError(502, `${LABEL[kind]} answered ${res.status}`);
    const p = parse<{ login?: string; username?: string; name?: string | null; avatar_url?: string | null }>(kind, res.body);
    const login = p.login ?? p.username;
    if (!login) throw new HubError(502, `${LABEL[kind]} sent an account without a login`);
    return { login, name: p.name || login, avatarUrl: p.avatar_url ?? "" };
  }

  private client(kind: ForgeKind): { id: string; secret: string } {
    const o = this.opts;
    return kind === "github"
      ? { id: o.githubClientId ?? "", secret: o.githubClientSecret ?? "" }
      : { id: o.gitlabClientId ?? "", secret: o.gitlabClientSecret ?? "" };
  }

  /** One call of the token endpoint: TokenRejected for a refused grant, 502 for anything else that isn't tokens. */
  private async tokens(kind: ForgeKind, grant: Record<string, string>): Promise<ForgeTokens> {
    const { id, secret } = this.client(kind);
    const form = new URLSearchParams({ client_id: id, client_secret: secret, ...grant }).toString();
    const res = await this.call(kind, `${textOf(this.urls[kind])}${OAUTH[kind].token}`, undefined, { method: "POST", type: "application/x-www-form-urlencoded", body: form });
    if (res.status >= 500 || res.status === 429) throw new HubError(502, `${LABEL[kind]} answered ${res.status}`);
    const out = parse<{ access_token?: string; refresh_token?: string; expires_in?: number | string; error?: string }>(kind, res.body);
    // GitHub refuses with a 200.
    if (out.error) throw CLIENT_ERRORS.has(out.error) ? new HubError(502, `${LABEL[kind]} refused the hub's OAuth client`) : new TokenRejected(kind);
    if (res.status !== 200 || !out.access_token) throw new HubError(502, `${LABEL[kind]} answered ${res.status} without a token`);
    const seconds = Number(out.expires_in);
    return { access: out.access_token, refresh: out.refresh_token || null, expiresAt: seconds > 0 ? new Date(Date.now() + seconds * 1000).toISOString() : null };
  }

  /** The REST API's address: github.com and GHE.com tenants have a host for it, a GitHub Enterprise Server a path. */
  private api(kind: ForgeKind): string {
    const base = this.urls[kind];
    if (kind === "gitlab") return `${textOf(base)}/api/v4`;
    return base.host === "github.com" || base.host.endsWith(".ghe.com") ? `https://api.${base.host}` : `${textOf(base)}/api/v3`;
  }

  /** `project` read with the repository's own token; `credential` as stored, so `user:token` too. */
  open(kind: ForgeKind, project: string, credential: string | undefined): ForgeRepo {
    const token = credential?.slice(credential.indexOf(":") + 1);
    return kind === "github" ? this.github(project, token) : this.gitlab(project, token);
  }

  private github(project: string, token: string | undefined): ForgeRepo {
    const base = this.urls.github;
    const repo = `${this.api("github")}/repos/${encodeProject(project)}`;
    const pulls = `${repo}/pulls`;
    const pullOf = (p: GitHubPull): ForgePull => ({
      number: p.number, title: p.title, author: p.user?.login ?? "", source: p.head.ref, target: p.base.ref, head: p.head.sha, changesRequested: false,
      fork: p.head.repo?.full_name !== p.base.repo?.full_name,
      state: p.state === "open" ? "open" : p.merged || p.merged_at ? "merged" : "closed",
    });
    /** Each reviewer's last decision, in time order; a comment is none. */
    const decisions = async (n: number): Promise<Map<string, string>> => {
      const last = new Map<string, string>();
      for (const r of await this.all<{ user: { login: string } | null; state: string }>("github", `${pulls}/${n}/reviews`, token)) {
        if (["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(r.state)) last.set(r.user?.login ?? "", r.state);
      }
      return last;
    };
    return {
      kind: "github",
      openPulls: async () => (await this.all<GitHubPull>("github", `${pulls}?state=open`, token)).map(pullOf),
      files: async (n) => (await this.all<{ filename: string; previous_filename?: string }>("github", `${pulls}/${n}/files`, token))
        .flatMap((f) => [f.filename, ...(f.previous_filename ? [f.previous_filename] : [])]),
      approval: async (p) => {
        const states = [...(await decisions(p.number)).values()];
        return states.includes("CHANGES_REQUESTED") ? "changes_requested" : states.includes("APPROVED") ? "approved" : "pending";
      },
      pull: async (n) => pullOf((await this.get<GitHubPull>("github", `${pulls}/${n}`, token, noPull("github", n))).value),
      // A deleted account has no name.
      approvers: async (n) => [...(await decisions(n))].filter(([, state]) => state === "APPROVED").map(([login]) => login || "ghost"),
      ref: (n) => `refs/pull/${n}/head`,
      page: (n) => `${textOf(base)}/${encodeProject(project)}/pull/${n}`,
      checkPush: async (_, login) => {
        const res = await this.write("github", repo, token);
        const may = res.status === 200 && parse<{ permissions?: { push?: boolean } }>("github", res.body).permissions?.push;
        if (!may) throw new HubError(403, `Your GitHub account ${login} needs Write access to ${project} to approve specs.${res.status === 403 ? ` GitHub says: ${reasonOf(res, token)}` : ""}`);
      },
      commit: async (c) => {
        const made = async (what: "trees" | "commits", value: unknown): Promise<string> => {
          const res = await this.write("github", `${repo}/git/${what}`, token, "POST", value);
          if (res.status !== 201) throw notWritten("github", res, token);
          return parse<{ sha: string }>("github", res.body).sha;
        };
        const tree = await made("trees", { base_tree: c.tree, tree: c.files.map((f) => ({ path: f.path, mode: f.mode, type: "blob", content: f.content })) });
        const sha = await made("commits", { message: c.message, tree, parents: [c.head] });
        const res = await this.write("github", `${repo}/git/refs/heads/${encodeProject(c.branch)}`, token, "PATCH", { sha, force: false });
        if (res.status === 200) return sha;
        if (/not a fast.?forward|reference does not exist/i.test(reasonOf(res, token))) throw new BranchMoved();
        throw notWritten("github", res, token);
      },
      approve: async (n, commit) => {
        const res = await this.write("github", `${pulls}/${n}/reviews`, token, "POST", { commit_id: commit, event: "APPROVE" });
        return res.status === 200 ? null : reasonOf(res, token);
      },
    };
  }

  private gitlab(project: string, token: string | undefined): ForgeRepo {
    const repo = `${this.api("gitlab")}/projects/${encodeURIComponent(project)}`;
    const requests = `${repo}/merge_requests`;
    const pullOf = (p: GitLabPull): ForgePull => ({
      number: p.iid, title: p.title, author: p.author?.username ?? "", source: p.source_branch, target: p.target_branch, head: p.sha ?? "",
      changesRequested: p.detailed_merge_status === "requested_changes", fork: p.source_project_id !== p.target_project_id,
      state: p.state === "opened" ? "open" : p.state === "merged" ? "merged" : "closed",
    });
    const approvals = async (n: number) =>
      (await this.get<{ approved: boolean; approved_by?: { user: { username: string } }[] }>("gitlab", `${requests}/${n}/approvals`, token)).value;
    return {
      kind: "gitlab",
      openPulls: async () => (await this.all<GitLabPull>("gitlab", `${requests}?state=opened`, token)).map(pullOf),
      files: async (n) => (await this.all<{ old_path: string; new_path: string }>("gitlab", `${requests}/${n}/diffs`, token)).flatMap((f) => [f.new_path, f.old_path]),
      approval: async (p) => {
        if (p.changesRequested) return "changes_requested";
        const value = await approvals(p.number);
        // approved is also true when no approval is required and nobody gave one.
        return value.approved && value.approved_by?.length ? "approved" : "pending";
      },
      pull: async (n) => pullOf((await this.get<GitLabPull>("gitlab", `${requests}/${n}`, token, noPull("gitlab", n))).value),
      approvers: async (n) => ((await approvals(n)).approved_by ?? []).map((a) => a.user.username),
      ref: (n) => `refs/merge-requests/${n}/head`,
      page: (n) => `${textOf(this.urls.gitlab)}/${encodeProject(project)}/-/merge_requests/${n}`,
      checkPush: async (branch, login) => {
        const res = await this.write("gitlab", `${repo}/repository/branches/${encodeURIComponent(branch)}`, token);
        if (res.status === 200 && parse<{ can_push?: boolean }>("gitlab", res.body).can_push) return;
        throw new HubError(403, `Your GitLab account ${login} may not push to ${branch} in ${project}: it needs the Developer role there, and to be allowed by the branch's protection.`);
      },
      commit: async (c) => {
        const res = await this.write("gitlab", `${repo}/repository/commits`, token, "POST", {
          branch: c.branch, commit_message: c.message,
          actions: c.files.map((f) => ({
            action: "update", file_path: f.path, content: Buffer.from(f.content).toString("base64"), encoding: "base64", last_commit_id: f.last,
          })),
        });
        if (res.status !== 201) {
          if (/has changed since|refresh and try again/i.test(reasonOf(res, token))) throw new BranchMoved();
          throw notWritten("gitlab", res, token);
        }
        const made = parse<{ id: string; parent_ids?: string[] }>("gitlab", res.body);
        // Unlike GitHub's, this call takes no parent: a commit to another file may have come first.
        if (made.parent_ids?.[0] !== c.head) throw new BranchMoved(made.id);
        return made.id;
      },
      approve: async (n, commit, fresh) => {
        for (let left = APPROVE_TRIES; ; left--) {
          const res = await this.write("gitlab", `${requests}/${n}/approve`, token, "POST", { sha: commit }, true);
          if (res.status === 201 || res.status === 200) return null;
          // Also what GitLab says to a member who may not approve: only a token that is really rejected throws here.
          if (res.status === 401) await this.profile("gitlab", token ?? "");
          if (res.status === 409 && !fresh) throw new BranchMoved();
          if (res.status !== 409 || left <= 1) return reasonOf(res, token);
          await sleep(APPROVE_WAIT_MS);
        }
      },
    };
  }

  /** Every page of a list. The next page's number is counted here: the address the forge gives for it is not followed. */
  private async all<T>(kind: ForgeKind, address: string, token: string | undefined): Promise<T[]> {
    const out: T[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const url = new URL(address);
      url.searchParams.set("per_page", "100");
      url.searchParams.set("page", String(page));
      const { value, more } = await this.get<T[]>(kind, url.href, token);
      if (!Array.isArray(value)) throw new HubError(502, `${LABEL[kind]} sent an answer the hub can't read`);
      out.push(...value);
      if (!more) return out;
    }
    throw new HubError(502, `${LABEL[kind]} has more than ${MAX_PAGES * 100} items to list here`);
  }

  /** One GET; AC7: anything but a 200 with JSON is a 502 that says what went wrong; a 404 is one with the message `missing`. */
  private async get<T>(kind: ForgeKind, address: string, token: string | undefined, missing?: string): Promise<{ value: T; more: boolean }> {
    const res = await this.call(kind, address, token);
    if (res.status === 404 && missing) throw new HubError(404, missing);
    if (res.status !== 200) throw new HubError(502, refusal(LABEL[kind], res, !!token));
    return { value: parse<T>(kind, res.body), more: /rel="?next"?/.test(String(res.headers.link ?? "")) };
  }

  /**
   * US-H11.8: one request with a member's token, a GET without `method`. A rejected token throws TokenRejected, unless `may401`;
   * a forge that fails is a 502; the caller reads any other status.
   */
  private async write(kind: ForgeKind, address: string, token: string | undefined, method?: Outgoing["method"], value?: unknown, may401 = false): Promise<Answer> {
    const res = await this.call(kind, address, token, method && { method, type: "application/json", body: JSON.stringify(value) });
    if (res.status === 401 && !may401) throw new TokenRejected(kind);
    if (res.status >= 500 || res.status === 429) throw new HubError(502, res.status === 429 ? `${LABEL[kind]}'s rate limit is reached: try again later` : `${LABEL[kind]} answered ${res.status}`);
    return res;
  }

  /** One request, a GET without `out`; any answer is returned, and a forge that can't be reached is a 502. */
  private async call(kind: ForgeKind, address: string, token: string | undefined, out?: Outgoing): Promise<Answer> {
    const url = new URL(address);
    // Says why in words; the connection's own lookup below checks the address that is really used.
    await checkGitHost(url.hostname.replace(/^\[|\]$/g, ""), this.opts, this.guard);
    try {
      return await send(url, {
        method: out?.method ?? "GET",
        headers: {
          accept: kind === "github" && out?.type !== "application/x-www-form-urlencoded" ? "application/vnd.github+json" : "application/json", "user-agent": "beepost-hub",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(out ? { "content-type": out.type, "content-length": String(Buffer.byteLength(out.body)) } : {}),
        },
        ...(this.opts.caFile ? { ca: await readFile(this.opts.caFile) } : {}),
        ...(this.opts.allowPrivate ? {} : { lookup: this.guard.lookup as RequestOptions["lookup"] }),
      }, out?.body);
    } catch (e) {
      const { code, name } = e as NodeJS.ErrnoException;
      throw new HubError(502, `${LABEL[kind]} (${url.host}) can't be reached${code || name === "TimeoutError" ? `: ${code && name !== "TimeoutError" ? code : "it took too long"}` : ""}`);
    }
  }
}

function parse<T>(kind: ForgeKind, body: string): T {
  try {
    const value = JSON.parse(body) as T | null;
    if (value !== null && typeof value === "object") return value;
  } catch { /* said below */ }
  throw new HubError(502, `${LABEL[kind]} sent an answer the hub can't read`);
}

/** US-H11.8: why the forge refused, in its own words, without the token should it repeat it. */
function reasonOf(res: Answer, token: string | undefined): string {
  const words = (value: unknown): string[] => {
    if (typeof value === "string") return value ? [value] : [];
    if (Array.isArray(value)) return value.flatMap(words);
    return value && typeof value === "object" ? Object.values(value).flatMap(words) : [];
  };
  let said: string[] = [];
  try {
    const { message, errors, error } = JSON.parse(res.body) as Record<string, unknown>;
    said = [message, errors, error].flatMap(words);
  } catch { /* said below */ }
  const text = said.join(": ") || `status ${res.status}`;
  return (token ? text.replaceAll(token, "***") : text).slice(0, MAX_REASON);
}
const notWritten = (kind: ForgeKind, res: Answer, token: string | undefined): HubError =>
  new HubError(403, `${LABEL[kind]} refused the commit, so nothing was written or approved: ${reasonOf(res, token)}`);

const noPull = (kind: ForgeKind, n: number): string => `${LABEL[kind]} shows no ${kind === "github" ? "pull" : "merge"} request ${n} in this repository`;

function refusal(label: string, { status, headers }: Answer, token: boolean): string {
  const left = headers["x-ratelimit-remaining"] ?? headers["ratelimit-remaining"];
  if (status === 429 || (status === 403 && (left === "0" || headers["retry-after"]))) {
    return `${label}'s rate limit is reached: try again later${token ? "" : ", or attach the repository with a token, which has a higher limit"}`;
  }
  if (status === 401 || status === 403) return token ? `${label} refused the repository's token (${status})` : `${label} asks for a token to read this repository (${status})`;
  if (status === 404) return `${label} doesn't find this repository (404): ${token ? "its token may not read pull requests" : "a private one needs a token"}`;
  if (status >= 300 && status < 400) return `${label} says this repository moved (${status}): attach it by its new URL`;
  return `${label} answered ${status}`;
}

/** Redirects are not followed, so the token goes nowhere else. */
function send(url: URL, opts: RequestOptions, body?: string): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = request(url, { ...opts, signal: AbortSignal.timeout(TIMEOUT_MS) }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_BODY) res.destroy(Object.assign(new Error("too large"), { code: "answer too large" }));
        else chunks.push(chunk);
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
      res.on("error", reject);
    });
    // An abort is an AbortError whose cause is the timeout.
    req.on("error", (e: Error) => reject(e.name === "AbortError" && e.cause instanceof Error ? e.cause : e));
    req.end(body);
  });
}
