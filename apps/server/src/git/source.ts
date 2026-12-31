// US-H7.5: a workspace's git source (SCR-MANAGE-SOURCES; API-SOURCE-GET, API-SOURCE-KEY, API-SOURCE-TEST, API-SOURCE-SET,
// API-SOURCE-DELETE). An owner attaches a repo: the hub clones its branch into the workspace's guides folder, and
// GuideStore reads the docs from its optional folder. The token or SSH deploy key is sealed by SecretService (AC3); git
// runs through ./run with the guards of spec H7's NFR "Git safety" (AC4); the git work of a repository runs one at a time
// (NFR "One writer"). US-H7.6: API-SOURCE-PULL fetches and fast-forwards the branch through the same per-repository
// queue (./queue), rebasing the hub's unpushed commits when it can't fast-forward; API-SOURCE-WEBHOOK queues a pull on a
// signed push event; API-SOURCE-WEBHOOK-GET answers its secret; API-SOURCE-EVENTS the last 20 sync events.
// US-H7.7: each guide write is a commit by the hub user, pushed to the branch in the same turn of the queue; a push the
// remote refuses as non-fast-forward is rebased and pushed again, a conflict answers 409 with both texts, and any other
// failure keeps the commit for the next pull or save. Never a force push.
// H14.2: a workspace has at most one source at the root of its guides, in its guides folder, and others at folders (their
// mounts), each cloned beside it in sources/<source id>; no mount is inside another one's folder. H14.4: a page's write is
// committed and pushed in the repository it is shown from, and in no other (UC-003/RULE-01). H14.5: each source is pulled on
// its own, by its button, its webhook or the schedule, and none waits for another one's host (UC-003/RULE-02). H14.8: a list
// of them is attached at once, each at a folder named after it; the clones run after the answer.
// US-H12.4: a source may be read only in the hub: every guide write in it then answers 409 with the repository to edit instead.
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { promises as dns } from "node:dns";
import { appendFile, cp, mkdir, readdir, realpath, rename, rm, stat } from "node:fs/promises";
import { isIP } from "node:net";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { NetGuard, type Resolver } from "@beepost-hub/runner";
import { DEFAULT_GIT_MAX_MB, DEFAULT_GIT_PULL_INTERVAL } from "../config";
import type { Database, Tables } from "../db";
import type { SecretService } from "../secrets/service";
import { HubError } from "../storage/errors";
import { exists, Locks, readIfExists, versionOf } from "../storage/files";
import { shownAt, type GitChange, type GitResult, type GuideStore, type Mount } from "../storage/guides";
import { checkName, GUIDES_DIR, isGuideName, isUnder, SOURCES_DIR } from "../storage/paths";
import { GitQueue, Slots } from "./queue";
import { dirBytes, newDeployKey, runGit, tooBig, type GitAuth } from "./run";

export type CredentialKind = "none" | "token" | "ssh";
const CREDENTIALS: readonly CredentialKind[] = ["none", "token", "ssh"];
/** ODF tool state in the guides folder (storage/guides.ts editors), never committed: listed in .git/info/exclude. */
export const HUB_STATE = ".beepost-hub";
/** Outside every workspace's folder: per workspace id its root's SSH known hosts, per id of a source at a folder that one's, and the clones in progress. */
const STATE_DIR = ".git-sources";
const MB = 1024 * 1024;
/** US-H7.7/AC1: the hub commits (and rebases) as itself; a hub user is the author. */
const HUB_COMMITTER = ["-c", "user.name=Beepost Hub", "-c", "user.email=hub@beepost-hub.invalid"];

type Row = Tables["docsSources"]["$inferSelect"];
/** H14.1: the mount of the source at the root of the guides. */
const ROOT = "";

/** AC3 (API-SOURCE-GET): never a token or a private key. */
export interface SourceView {
  url: string;
  branch: string;
  folder: string | null;
  credential: CredentialKind;
  /** The deploy key's public half, with an ssh credential. */
  publicKey: string | null;
  lastPullAt: string | null;
  lastPushAt: string | null;
  head: string | null;
  lastError: string | null;
  /** H14.5 (UC-003/E4): the root's repository has pages in a folder where another one is shown; it names the folder. */
  warning: string | null;
  attachedAt: string | null;
  attachedBy: string | null;
  /** US-H12.4: the guides are changed in the repository only. */
  readOnly: boolean;
}
/**
 * H14.3 (API-SOURCE-LIST): onDetach: a detach keeps its pages as the workspace's own, or moves them to the trash (UC-002/3a).
 * H14.8: a repository of a list whose clone failed is there too: attachedAt null, and lastError says why.
 */
export interface SourceListed extends SourceView { id: string; mount: string; onDetach: "keep" | "trash" }
/** source: the attached repo, null while there is none; deployKey: the public half of the generated key, if any. */
export interface SourceAnswer { source: SourceView | null; deployKey: string | null }
/** AC1 (API-SOURCE-TEST): the branch tested (the remote's default when none was given) and its head commit. */
export interface TestAnswer { branch: string; defaultBranch: string | null; head: string }
/** H14.8 (API-SOURCE-SET-MANY): each address in the order given, with the folder it is shown at or why it isn't attached. */
export interface ManyAnswer { results: ({ url: string; mount: string } | { url: string; error: string })[] }
/**
 * US-H7.6/AC1 (API-SOURCE-PULL): changed: the guide paths of the pages the pull changed, added or removed; AC5: rebased,
 * the hub's unpushed commits replayed on the remote's branch.
 */
export interface PullAnswer { result: "updated" | "unchanged" | "rebased"; head: string; changed: string[]; source: SourceView }
/** US-H7.6/AC2 (API-SOURCE-WEBHOOK): queued false: not a push to the source's branch, with why. */
export interface WebhookAnswer { queued: boolean; reason?: string }
/** US-H7.6/AC6: what started a sync: the attach, Pull now, a webhook or the schedule. */
export type SyncKind = "attach" | "manual" | "webhook" | "schedule";
/** US-H7.6/AC6 (API-SOURCE-EVENTS): commit: the head after it (before it, for a failure). */
export interface SyncEvent { at: string; kind: SyncKind; result: PullAnswer["result"] | "failed"; commit: string | null; error: string | null }
/** AC6: how many sync events a workspace keeps. */
export const SYNC_EVENTS = 20;
/** H14.5: how many scheduled pulls run at once. */
const SCHEDULED_PULLS = 4;
/** H14.8 (API-SOURCE-SET-MANY): how many addresses a list has at most, how many are checked and how many cloned at once. */
const MANY_MAX = 100;
const MANY_CHECKS = 10;
const MANY_CLONES = 4;

export interface GitOptions {
  /** HUB_GIT_ALLOW_PRIVATE=1: a host may resolve to a private or loopback address. */
  allowPrivate?: boolean;
  /** HUB_GIT_MAX_MB (default 200). */
  maxMb?: number;
  /** Tests: a fixed DNS answer, the remote's TLS CA and git's timeout. */
  resolve?: Resolver;
  caFile?: string;
  timeoutMs?: number;
  /** US-H7.6/AC3: HUB_GIT_PULL_INTERVAL, seconds between the scheduled pulls (default 300; 0: none). */
  pullInterval?: number;
}

export interface SourceHooks {
  /**
   * A page of the guides folder to the trash (routes/guides.ts trashGuide), before the clone takes its place; `detach`: a
   * page of a repository attached at a folder, before its clone goes (H14.3).
   */
  trashPage(ws: string, path: string, version: string, user: string, detach?: boolean): Promise<void>;
  /** H14.2: who beyond the members reads what is shown at guide folder `folder`; undefined: nobody. */
  sharedAt(ws: string, folder: string): Promise<{ audience: "groups" | "public"; groups: string[] } | undefined>;
  /** The guides folder was replaced (attached or detached): the search index is rebuilt. */
  changed(): Promise<void>;
  /** US-H7.6/AC1: a pull changed these pages (guide paths): the search index refreshes them alone. */
  pulled(ws: string, pages: string[]): Promise<void>;
}

interface Input { url: string; host: string; branch?: string; folder: string | null; credential: CredentialKind; token?: string; confirm: boolean; confirmAudience?: boolean; readOnly?: boolean }

const now = () => new Date().toISOString();
const bare = (host: string): string => host.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
const systemResolve: Resolver = (host) => dns.lookup(host, { all: true, verbatim: true });
const only = () => new HubError(400, "only https://, ssh:// and user@host:path URLs are allowed (no file://, ext:: or other schemes)");
/** scp-like ssh: user@host:path. */
const SCP = /^([A-Za-z0-9._-]+)@([A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\]):(.+)$/;

/** AC4: the remote's URL and host; anything but https://, ssh:// and user@host:path answers 400. */
export function remoteOf(value: unknown): { url: string; host: string; scheme: "https" | "ssh" } {
  if (typeof value !== "string" || !value.trim()) throw new HubError(400, "url is required");
  const url = value.trim();
  if (url.length > 2048 || /[\s\x00-\x1f\x7f]/.test(url) || url.startsWith("-")) {
    throw new HubError(400, "the URL may not hold spaces or control characters, nor start with '-'");
  }
  const scp = url.includes("://") ? null : SCP.exec(url);
  if (scp) {
    if (scp[2]!.startsWith("-")) throw only();
    return { url, host: bare(scp[2]!), scheme: "ssh" };
  }
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw only();
  }
  if ((u.protocol !== "https:" && u.protocol !== "ssh:") || !u.hostname || u.hostname.startsWith("-")) throw only();
  if (u.password || (u.protocol === "https:" && u.username)) {
    throw new HubError(400, "put the token in the token field, not in the URL: a credential never goes in a git remote URL");
  }
  return { url, host: bare(u.hostname), scheme: u.protocol === "https:" ? "https" : "ssh" };
}

function branchOf(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (
    typeof value !== "string" || !/^[A-Za-z0-9._\/-]{1,200}$/.test(value) || value.startsWith("-") || value.startsWith("/")
    || value.endsWith("/") || value.endsWith(".lock") || value.includes("..") || value.includes("//")
  ) {
    throw new HubError(400, "branch is not a branch name");
  }
  return value;
}

/** The docs folder in the repo, `/`-separated (`docs/` → `docs`); null: the whole repo. */
function folderOf(value: unknown, what = "folder", where = "the repository"): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw new HubError(400, `${what} is a path in ${where}`);
  const parts = value.split("/").filter((p) => p !== "");
  if (!parts.length) return null;
  if (value.length > 1024 || !parts.every(isGuideName) || parts.includes("node_modules")) {
    throw new HubError(400, `${what} is /-separated names in ${where}, none starting with '.'`);
  }
  return parts.join("/");
}

/** H14.2: the guide folder a repository is shown at, in NFC as guide paths are; ROOT for none. */
const mountOf = (value: unknown): string => (folderOf(value, "mount", "the guides") ?? ROOT).normalize("NFC");

/** The remote and its credential, as API-SOURCE-SET and API-SPECREPO-ADD (US-H11.2) take them. */
export function remoteInputOf(body: unknown): Pick<Input, "url" | "host" | "credential" | "token"> {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const remote = remoteOf(b.url);
  const credential = b.credential ?? "none";
  if (!CREDENTIALS.includes(credential as CredentialKind)) throw new HubError(400, "credential is none, token or ssh");
  const kind = credential as CredentialKind;
  if (kind === "token" && remote.scheme !== "https") throw new HubError(400, "a token is for an https:// URL; an ssh URL needs a deploy key");
  if (kind === "ssh" && remote.scheme !== "ssh") throw new HubError(400, "a deploy key is for an ssh:// or user@host:path URL");
  let token: string | undefined;
  if (b.token !== undefined && b.token !== null && b.token !== "") {
    // No line break: the token goes into an HTTP header.
    if (typeof b.token !== "string" || b.token.length > 4096 || /[\s\x00-\x1f\x7f]/.test(b.token)) throw new HubError(400, "token is one word of text");
    token = b.token;
  }
  return { url: remote.url, host: remote.host, credential: kind, token };
}

/** H14.8: the name of the repository at `url`: the last part of its path, without .git. */
const repoNameOf = (url: string): string => url.replace(/[?#].*$/, "").replace(/\/+$/, "").replace(/\.git$/i, "").split(/[/:]/).pop() ?? "";

/** US-H12.4/AC1: absent is false, editable in the hub. */
function readOnlyOf(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value !== "boolean") throw new HubError(400, "readOnly is true or false");
  return value;
}

function inputOf(body: unknown): Input {
  const remote = remoteInputOf(body);
  const b = body as Record<string, unknown>;
  return { ...remote, branch: branchOf(b.branch), folder: folderOf(b.folder), confirm: b.confirm === true, confirmAudience: b.confirmAudience === true, readOnly: readOnlyOf(b.readOnly) };
}

const viewOf = (r: Row): Omit<SourceView, "warning"> => ({
  url: r.url,
  branch: r.branch,
  folder: r.folder ?? null,
  credential: r.credential as CredentialKind,
  publicKey: r.credential === "ssh" ? r.publicKey ?? null : null,
  lastPullAt: r.lastPullAt ?? null,
  lastPushAt: r.lastPushAt ?? null,
  head: r.head ?? null,
  lastError: r.lastError ?? null,
  attachedAt: r.attachedAt ?? null,
  attachedBy: r.attachedBy ?? null,
  readOnly: r.readOnly === 1,
});

/** H14.5 (UC-003/RULE-02): the queue of the git work of the source at `mount` of workspace `id`. */
const queueOf = (id: string, mount: string): string => `git:${id}:${mount}`;
/** H14.2: a source's clone, in its workspace's folder. */
const cloneOf = (s: Pick<Row, "id" | "mount">): string => (s.mount === ROOT ? GUIDES_DIR : `${SOURCES_DIR}/${s.id}`);
/** Its folder in STATE_DIR: the root's is named after the workspace, as before H14. */
const stateOf = (s: Pick<Row, "id" | "workspaceId" | "mount">): string => (s.mount === ROOT ? s.workspaceId : s.id);

const isDir = (abs: string): Promise<boolean> => stat(abs).then((s) => s.isDirectory(), () => false);

/** The files under `dir`, hidden ones (.git, .beepost-hub) left out. */
async function countFiles(dir: string): Promise<number> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  let n = 0;
  for (const e of entries) {
    if (e.name.startsWith(".")) continue;
    n += e.isDirectory() ? await countFiles(join(dir, e.name)) : 1;
  }
  return n;
}

/** H14.5: whether `dir` has a page at any depth, hidden files left out. */
async function hasPages(dir: string): Promise<boolean> {
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (e.name.startsWith(".")) continue;
    if (e.isDirectory() ? await hasPages(join(dir, e.name)) : /\.md$/i.test(e.name)) return true;
  }
  return false;
}

/** H14.4: the repository a write was for is no longer there. */
const detached = (mount: string) => new HubError(409, `the git repository at ${mount} was detached meanwhile: nothing was changed`);
const noSource = (id?: string) => new HubError(404, `no git repository ${id === undefined ? "" : `${id} `}is attached to this workspace`);
/** US-H12.4/AC2: a guide write in read-only source `s`. */
const readOnlySource = ({ mount, url }: Pick<Row, "mount" | "url">) => new HubError(
  409, `${mount === ROOT ? "this workspace's guides" : `the guides at ${mount}`} are read only in the hub: change them in the repository ${url} instead`, { repository: url },
);
export const newSecret = (): string => randomBytes(32).toString("hex");
/** US-H7.6/AC2: where a git host sends the push events of `source` (API-SOURCE-WEBHOOK); the root's address is the one from before H14. */
const webhookPath = (ws: string, source: Pick<Row, "id" | "mount">): string =>
  `/api/workspaces/${encodeURIComponent(ws)}/${source.mount === ROOT ? "source" : `sources/${source.id}`}/webhook`;
/** Compares two texts in a time that doesn't tell where they differ. */
const same = (a: string, b: string): boolean =>
  timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());

export type HookHeaders = Record<string, string | string[] | undefined>;
const headerOf = (headers: HookHeaders, key: string): string | undefined => {
  const v = headers[key];
  return Array.isArray(v) ? v[0] : v;
};

/**
 * US-H7.6/AC2, US-H11.2/AC3: whether a webhook call is signed with `secret` — GitHub's X-Hub-Signature-256 or Gitea's
 * X-Gitea-Signature (the body's HMAC-SHA256), or GitLab's X-Gitlab-Token.
 */
export function signedBy(secret: string, headers: HookHeaders, body: Buffer): boolean {
  const hmac = createHmac("sha256", secret).update(body).digest("hex");
  const github = headerOf(headers, "x-hub-signature-256");
  const gitea = headerOf(headers, "x-gitea-signature");
  const gitlab = headerOf(headers, "x-gitlab-token");
  return github !== undefined ? same(github, `sha256=${hmac}`)
    : gitea !== undefined ? same(gitea, hmac)
    : gitlab !== undefined ? same(gitlab, secret)
    : false;
}

/** The event a webhook call names when it isn't a push; undefined for a push, or when it names none. */
export function otherEvent(headers: HookHeaders): string | undefined {
  const event = headerOf(headers, "x-github-event") ?? headerOf(headers, "x-gitea-event") ?? headerOf(headers, "x-gitlab-event");
  return event !== undefined && !/^push( hook)?$/i.test(event.trim()) ? event : undefined;
}

/** US-H7.5/AC4: a host that resolves to a private, loopback or link-local address answers 400 unless HUB_GIT_ALLOW_PRIVATE. */
export async function checkGitHost(host: string, opts: Pick<GitOptions, "allowPrivate" | "resolve">, guard: NetGuard): Promise<void> {
  if (opts.allowPrivate) return;
  let addresses: string[];
  if (isIP(host)) addresses = [host];
  else {
    try {
      addresses = (await (opts.resolve ?? systemResolve)(host)).map((a) => a.address);
    } catch {
      throw new HubError(400, `the host ${host} can't be resolved`);
    }
  }
  if (!addresses.length) throw new HubError(400, `the host ${host} can't be resolved`);
  for (const address of addresses) {
    if (guard.why(host, address)) {
      const label = host === address ? host : `${host} (${address})`;
      throw new HubError(400, `${label} is a private or loopback address: HUB_GIT_ALLOW_PRIVATE=1 lets it through`);
    }
  }
}

/** AC2: the `ref` a push event names (JSON, or GitHub's form-encoded `payload=`); undefined for none. */
function refOf(body: Buffer, type: string | undefined): string | undefined {
  let text = body.toString("utf8");
  if (/^application\/x-www-form-urlencoded/i.test(type ?? "")) text = new URLSearchParams(text).get("payload") ?? "";
  try {
    const ref = (JSON.parse(text) as { ref?: unknown } | null)?.ref;
    return typeof ref === "string" ? ref : undefined;
  } catch {
    return undefined;
  }
}

/** US-H7.6/AC1: the guide paths (from the docs folder, without .md) of the changed files that are pages under `folder`. */
function pagesIn(files: string[], folder: string | null): string[] {
  const prefix = folder ? `${folder}/` : "";
  const pages = files.filter((f) => f.startsWith(prefix) && /\.md$/i.test(f)).map((f) => f.slice(prefix.length).replace(/\.md$/i, ""));
  return [...new Set(pages)].sort();
}

export class GitSources {
  /** NFR "One writer": the git work of a repository, one job at a time (US-H7.6); its keys: queueOf. */
  private readonly queue = new GitQueue();
  /**
   * H14.5: short work on this machine alone that two repositories may not do at once, never a call to a git host: putting a
   * clone in place or taking it away, per workspace, and refreshing the search index. Taken inside a queue's job, never around one.
   */
  private readonly locks = new Locks();
  /** Only classifies addresses: no HUB_RUN_ALLOW here, HUB_GIT_ALLOW_PRIVATE lets every private one through. */
  private readonly guard = new NetGuard();
  private readonly maxMb: number;
  /** US-H7.6/AC3: the schedule's timer, while it runs. */
  private timer: NodeJS.Timeout | undefined;
  /** US-H7.7: the queue keys the write job running here holds (H14.6: two in a move), so a write made inside it doesn't wait for itself. */
  private readonly inQueue = new AsyncLocalStorage<readonly string[]>();
  /** H14.5: the queues with a scheduled pull waiting or running, and the slots those pulls take. */
  private readonly scheduled = new Set<string>();
  private readonly slots = new Slots(SCHEDULED_PULLS);
  /** H14.8: the attaches of the lists that still wait or run, and the slots they take; closing: those waiting don't start. */
  private readonly attaching = new Set<Promise<void>>();
  private readonly clones = new Slots(MANY_CLONES);
  private closing = false;

  constructor(
    readonly database: Database, readonly dataDir: string, readonly secrets: SecretService, readonly guides: GuideStore,
    readonly opts: GitOptions, readonly hooks: SourceHooks,
  ) {
    this.maxMb = opts.maxMb ?? DEFAULT_GIT_MAX_MB;
    guides.mounts = (ws) => this.mounts(ws);
    // US-H7.6/AC4: guide writes wait in their repository's git queue.
    guides.gitWork = (ws, mount, task, change) => this.writing(ws, mount, task, change);
    guides.gitBoth = (ws, mounts, task) => this.holding(ws, mounts, task);
  }

  private get db() { return this.database.db; }
  private get t() { return this.database.t; }

  /** AC3 (API-SOURCE-GET): the attached source, never its token or private key; deployKey: a generated key's public half. */
  async get(ws: unknown): Promise<SourceAnswer> {
    const { id, name } = await this.workspace(ws);
    const row = await this.row(id);
    return { source: row?.state === "attached" ? await this.view(name, row) : null, deployKey: row?.publicKey ?? null };
  }

  /**
   * H14.3 (API-SOURCE-LIST): the attached sources in the order of their mounts, never a token or a private key
   * (UC-002/RULE-03). H14.8: and those of a list whose clone failed, with lastError and no attachedAt.
   */
  async list(ws: unknown): Promise<{ sources: SourceListed[] }> {
    const { id, name } = await this.workspace(ws);
    const g = this.t.docsSources;
    const rows = await this.db.select().from(g).where(and(eq(g.workspaceId, id), inArray(g.state, ["attached", "failed"]))).orderBy(g.mount);
    const rooted = rows.some((r) => r.mount === ROOT);
    return {
      sources: await Promise.all(rows.map(async (r) => (
        { id: r.id, mount: r.mount, ...(await this.view(name, r)), onDetach: rooted && r.mount !== ROOT && r.state === "attached" ? "trash" as const : "keep" as const }))),
    };
  }

  /** The source `row` as it is answered. H14.5 (UC-003/E4): the root's with a warning while another repository hides pages of it. */
  private async view(name: string, row: Row): Promise<SourceView> {
    const hidden: string[] = [];
    if (row.mount === ROOT) {
      const docs = join(this.dirOf(name, row), ...(row.folder?.split("/") ?? []));
      for (const { mount } of await this.mounts(name)) if (mount !== ROOT && (await hasPages(join(docs, ...mount.split("/"))))) hidden.push(mount);
    }
    const warning = hidden.length ? `this repository has pages at ${hidden.join(", ")}, where another repository is shown: they are kept in it and not shown` : null;
    return { ...viewOf(row), warning };
  }

  /**
   * AC1 (API-SOURCE-KEY): a new ed25519 deploy key for the source at `at` (H14.2; the root by default); its private half
   * sealed (AC3), its public half answered to copy.
   */
  async newKey(ws: unknown, at?: unknown): Promise<{ publicKey: string }> {
    const { id, name } = await this.workspace(ws);
    const mount = mountOf(at);
    return this.queue.run(queueOf(id, mount), async () => {
      const key = await newDeployKey(`beepost-hub ${name}`);
      const g = this.t.docsSources;
      const row = await this.row(id, mount);
      const own = row ?? this.newSource(id, mount);
      const set = { privateKey: this.secrets.sealSource(own.sealId, "ssh", key.privateKey), keyId: this.secrets.cipher.keyId, publicKey: key.publicKey, updatedAt: now() };
      if (row) await this.db.update(g).set(set).where(eq(g.id, row.id));
      else await this.db.insert(g).values({ ...own, state: "key", url: "", branch: "", credential: "ssh", ...set });
      return { publicKey: key.publicKey };
    });
  }

  /** AC1 (API-SOURCE-TEST): whether the hub reaches the branch, and its head commit; nothing is written. */
  async test(ws: unknown, body: unknown, at?: unknown): Promise<TestAnswer> {
    const { id } = await this.workspace(ws);
    const mount = mountOf(at);
    const input = inputOf(body);
    await this.checkHost(input.host);
    const row = await this.row(id, mount);
    const auth = await this.authOf(row ? stateOf(row) : id, row, input, false);
    return this.probe(input, auth);
  }

  /**
   * AC2 (API-SOURCE-SET): clones the branch into the guides folder. Pages already there answer 409 with their count unless
   * `confirm`: then they go to the trash (H3.2) once the clone is complete. A failing or too big clone (AC4: 413) leaves
   * the guides folder as it was. H14.2: with `at`, a guide folder, the clone goes beside the guides folder and is shown
   * there (UC-002); checkFree and ask say what is refused and what is asked. US-H12.4/AC1:
   * `readOnly` on its own, with no url, changes the source attached there.
   */
  async set(ws: unknown, body: unknown, user: string, at?: unknown): Promise<SourceView> {
    const { id, name } = await this.workspace(ws);
    const mount = mountOf(at);
    const { url, readOnly } = (body ?? {}) as Record<string, unknown>;
    if (url === undefined && readOnly !== undefined) return this.setReadOnly(id, name, mount, readOnlyOf(readOnly));
    const input = inputOf(body);
    await this.checkHost(input.host);
    return this.queue.run(queueOf(id, mount), async () => {
      const { row, own, auth, branch } = await this.prepare(id, name, mount, input);
      const { id: sourceId, sealId } = own;
      const clone = join(this.dataDir, name, ...cloneOf(own).split("/"));
      const tmp = join(this.dataDir, STATE_DIR, `clone-${randomUUID()}`);
      await mkdir(dirname(tmp), { recursive: true });
      let head = "";
      try {
        await runGit(
          ["clone", "--quiet", "--single-branch", "--no-tags", "--no-recurse-submodules", "--branch", branch, "--", input.url, tmp],
          { ...this.run(auth), watch: { dir: tmp, maxMb: this.maxMb } },
        );
        if ((await dirBytes(tmp)) > this.maxMb * MB) throw tooBig(this.maxMb);
        if (input.folder) {
          const docs = join(tmp, ...input.folder.split("/"));
          if (!(await isDir(docs)) || !isUnder(await realpath(tmp), await realpath(docs))) {
            throw new HubError(422, `branch ${branch} has no folder ${input.folder}`);
          }
        }
        await mkdir(join(tmp, ".git", "info"), { recursive: true });
        await appendFile(join(tmp, ".git", "info", "exclude"), `\n# Beepost Hub's tool state (ODF), never committed\n${HUB_STATE}/\n`);
        head = (await runGit(["rev-parse", "HEAD"], { cwd: tmp })).trim();
      } catch (e) {
        await rm(tmp, { recursive: true, force: true });
        throw e;
      }
      const at = now();
      const g = this.t.docsSources;
      const values = {
        state: "attached",
        url: input.url,
        branch,
        folder: input.folder,
        credential: input.credential,
        token: input.credential === "token" ? (input.token ? this.secrets.sealSource(sealId, "token", input.token) : row?.token ?? null) : null,
        privateKey: input.credential === "ssh" ? row?.privateKey ?? null : null,
        publicKey: input.credential === "ssh" ? row?.publicKey ?? null : null,
        // Every sealed value of the row is under the hub's key once the start-up check passed (SecretService.checkKey).
        keyId: this.secrets.cipher.keyId,
        // US-H7.6/AC2: a new webhook secret on each attach.
        webhookSecret: this.secrets.sealSource(sealId, "webhook", newSecret()),
        readOnly: input.readOnly ? 1 : 0,
        head,
        lastPullAt: at,
        lastPushAt: null,
        lastError: null,
        attachedBy: user,
        attachedAt: at,
        updatedAt: at,
      };
      try {
        await this.locks.run(`place:${id}`, async () => {
          // Asked again: a repository may have taken the folder, or a page have come, while this one was cloned.
          await this.checkFree(id, mount);
          const held = await this.ask(id, name, mount, input);
          for (const p of held.pages) await this.hooks.trashPage(name, p.path, p.version, user);
          if (held.dir) await rm(held.dir, { recursive: true, force: true });
          await mkdir(dirname(clone), { recursive: true });
          await rm(clone, { recursive: true, force: true });
          await rename(tmp, clone);
          try {
            if (row) await this.db.update(g).set(values).where(eq(g.id, sourceId));
            else await this.db.insert(g).values({ ...own, ...values });
          } catch (e) {
            // No source has the clone: nothing would ever show or delete it. The root's stays, as the workspace's own guides.
            if (mount !== ROOT) await rm(clone, { recursive: true, force: true });
            throw e;
          }
        });
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }
      await this.event(own, "attach", "updated", head).catch(() => undefined);
      await this.reindexed();
      return this.view(name, { ...own, ...values });
    });
  }

  /** Before a clone: what `set` refuses or asks about (checkFree, ask), and whether the branch is reached; nothing is stored. */
  private async prepare(id: string, name: string, mount: string, input: Input) {
    await this.checkFree(id, mount);
    const row = await this.row(id, mount);
    const { id: sourceId, workspaceId, sealId } = row ?? this.newSource(id, mount);
    const own = { id: sourceId, workspaceId, mount, sealId };
    const auth = await this.authOf(stateOf(own), row, input, true);
    const { branch } = await this.probe(input, auth);
    await this.ask(id, name, mount, input);
    return { row, own, auth, branch };
  }

  /**
   * H14.8 (API-SOURCE-SET-MANY, UC-002/1a): attaches each of `urls` at the folder `parent` plus the repository's name, all
   * with the same token, branch and docs folder. The answer has, for each one, its folder or why it is refused; those with a
   * folder are cloned after it, and one whose clone fails is listed with its error (API-SOURCE-LIST).
   */
  async setMany(ws: unknown, body: unknown, user: string): Promise<ManyAnswer> {
    const { id, name } = await this.workspace(ws);
    const { parent, token, branch, folder, urls } = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
    if (!Array.isArray(urls) || !urls.length || !urls.every((u) => typeof u === "string")) throw new HubError(400, "urls is a list of repository addresses");
    if (urls.length > MANY_MAX) throw new HubError(400, `a list has at most ${MANY_MAX} addresses, this one has ${urls.length}`);
    const above = folderOf(parent, "parent", "the guides");
    branchOf(branch);
    folderOf(folder);
    const taken = new Set<string>();
    const checks = new Slots(MANY_CHECKS);
    const checked = await Promise.all((urls as string[]).map(async (url) => {
      try {
        const attach = { url, branch, folder, credential: token ? "token" : "none", token };
        const input = inputOf(attach);
        const repo = repoNameOf(input.url);
        if (!repo) throw new HubError(400, "the address names no repository");
        const mount = mountOf(above ? `${above}/${repo}` : repo);
        if (taken.has(mount)) throw new HubError(409, `an address before it in the list goes to ${mount} too`);
        taken.add(mount);
        await checks.run(async () => {
          await this.checkHost(input.host);
          await this.prepare(id, name, mount, input);
        });
        return { url, mount, attach, input };
      } catch (e) {
        if (e instanceof HubError) return { url, error: e.message };
        throw e;
      }
    }));
    return {
      results: checked.map((c) => {
        if ("error" in c) return c;
        this.attachLater(id, name, c.mount, c.attach, c.input, user);
        return { url: c.url, mount: c.mount };
      }),
    };
  }

  /** H14.8: `set` once a slot is free; a failure is kept for the owner to see. */
  private attachLater(id: string, name: string, mount: string, attach: unknown, input: Input, user: string): void {
    const job: Promise<void> = this.clones.run(async () => {
      if (this.closing) throw new HubError(503, "the hub was stopped before it fetched this repository: attach it again");
      await this.set(name, attach, user, mount);
    }).catch((e) => this.attachFailed(id, mount, input, e)).catch(() => undefined).finally(() => this.attaching.delete(job));
    this.attaching.add(job);
  }

  /** H14.8: a row in state "failed": only listed, never shown, pulled or in the way of an attach, which takes the row over. */
  private attachFailed(id: string, mount: string, input: Input, e: unknown): Promise<void> {
    return this.queue.run(queueOf(id, mount), async () => {
      const row = await this.row(id, mount);
      if (row?.state === "attached") return; // another attach was faster
      const g = this.t.docsSources;
      const set = {
        state: "failed", url: input.url, branch: input.branch ?? "", folder: input.folder, credential: input.credential,
        lastError: (e instanceof Error ? e.message : String(e)).slice(0, 1000), updatedAt: now(),
      };
      if (row) await this.db.update(g).set(set).where(eq(g.id, row.id));
      else await this.db.insert(g).values({ ...this.newSource(id, mount), ...set });
    });
  }

  /**
   * US-H12.4/AC1: read only in the hub, or not, on the source attached at `mount`. AC5: turning it on answers 409 with the number of
   * the hub's commits that aren't pushed: they would be stuck in the hub. In the queue, so a write in progress ends first.
   */
  private setReadOnly(id: string, name: string, mount: string, readOnly: boolean): Promise<SourceView> {
    return this.queue.run(queueOf(id, mount), async () => {
      const row = await this.row(id, mount);
      if (row?.state !== "attached") throw new HubError(400, "url is required: no git repository is attached there");
      if (readOnly && row.readOnly !== 1) {
        const unpushed = await this.unpushed(this.dirOf(name, row), row.branch);
        if (unpushed) {
          const commits = unpushed === 1 ? "1 commit that isn't" : `${unpushed} commits that aren't`;
          throw new HubError(409, `the hub has ${commits} pushed to the repository yet: pull now to push, then make it read only`, { unpushed });
        }
      }
      const g = this.t.docsSources;
      const set = { readOnly: readOnly ? 1 : 0, updatedAt: now() };
      await this.db.update(g).set(set).where(eq(g.id, row.id));
      return this.view(name, { ...row, ...set });
    });
  }

  /**
   * AC5 (API-SOURCE-DELETE): the repo's files stay as plain guides — with a folder, that folder becomes the guides folder,
   * so the tree stays the same — and .git goes; the workspace is then one with no repo at the root. H14.3: `source` names
   * another one than the root's; the others stay attached. H14.8: one that was never attached only leaves the list.
   */
  async remove(ws: unknown, source?: { id: string; confirm: boolean; user: string }): Promise<void> {
    const { id, name } = await this.workspace(ws);
    const failed = source && (await this.find(id, source.id));
    if (failed?.state === "failed") {
      const g = this.t.docsSources;
      await this.queue.run(queueOf(id, failed.mount), async () => {
        await this.db.delete(g).where(and(eq(g.id, failed.id), eq(g.state, "failed")));
      });
      return;
    }
    const { mount } = await this.attached(id, source?.id);
    await this.queue.run(queueOf(id, mount), () => this.locks.run(`place:${id}`, async () => {
      const row = await this.attached(id, source?.id);
      if (source && row.mount !== ROOT) return this.removeAt(name, row, source);
      const guides = join(this.dataDir, name, GUIDES_DIR);
      const state = join(this.dataDir, STATE_DIR, id);
      await rm(join(guides, ".git"), { recursive: true, force: true });
      if (row.folder) {
        const docs = join(guides, ...row.folder.split("/"));
        if (await isDir(docs)) {
          const kept = join(state, `detach-${randomUUID()}`);
          await mkdir(state, { recursive: true });
          await rename(docs, kept);
          await rm(guides, { recursive: true, force: true });
          await rename(kept, guides);
        }
      }
      await this.db.delete(this.t.docsSources).where(eq(this.t.docsSources.id, row.id));
      await this.db.delete(this.t.gitSyncEvents).where(this.eventsOf(row));
      await rm(state, { recursive: true, force: true });
    }));
    await this.reindexed();
  }

  /**
   * H14.3 (UC-002/3a): detaches the source at a folder. With no repository at the root its docs become the workspace's own
   * at that folder. Else they would be uncommitted files of the root's repository: its pages go to the trash, 409 with their
   * count until the owner confirms it. The source goes only once its pages are safe, and its clone after it.
   */
  private async removeAt(name: string, row: Row, { confirm, user }: { confirm: boolean; user: string }): Promise<void> {
    const { mount } = row;
    const { docs, pages } = await this.guides.mountedPages(name, mount);
    const g = this.t.docsSources;
    let kept: string | undefined;
    if ((await this.row(row.workspaceId))?.state === "attached") {
      const files = Math.max(0, (await countFiles(docs)) - pages.length);
      if ((pages.length || files) && !confirm) {
        throw new HubError(
          409, `a git repository is at the root, so the ${pages.length} page(s) at ${mount} go to the trash and the ${files} other file(s) are removed: confirm to detach the repository`,
          { pages: pages.length, files },
        );
      }
      for (const p of pages) await this.hooks.trashPage(name, p.path, p.version, user, true);
    } else if (await isDir(docs)) {
      // Attaching emptied this folder, so what is in it came with a root's repository since detached, hidden by this one.
      kept = (await this.guides.ownPages(name, mount)).dir;
      await rm(kept, { recursive: true, force: true });
    }
    try {
      if (kept) {
        await cp(await realpath(docs), kept, { recursive: true, verbatimSymlinks: true, filter: (from) => ![".git", HUB_STATE].includes(basename(from)) });
      }
      await this.db.delete(g).where(eq(g.id, row.id));
    } catch (e) {
      if (kept) await rm(kept, { recursive: true, force: true });
      throw e;
    }
    await this.db.delete(this.t.gitSyncEvents).where(this.eventsOf(row));
    await rm(join(this.dataDir, name, ...cloneOf(row).split("/")), { recursive: true, force: true });
    await rm(join(this.dataDir, STATE_DIR, stateOf(row)), { recursive: true, force: true });
  }

  /**
   * US-H7.6/AC1 (API-SOURCE-PULL): fetches the branch and fast-forwards the guides folder; the changed pages are
   * reindexed, then the source's head and last pull time are stored. It waits in the repository's queue; a pull asked
   * while another one waits there joins it. H14.5: of the source `source`, the root's by default.
   */
  async pull(ws: unknown, source?: string): Promise<PullAnswer> {
    const { id, name } = await this.workspace(ws);
    const { mount } = await this.attached(id, source);
    return this.queue.pull(queueOf(id, mount), () => this.pullNow(id, name, mount, "manual"));
  }

  /** US-H7.6/AC6 (API-SOURCE-EVENTS): the last SYNC_EVENTS sync events of the source `source` (the root's by default), newest first. */
  async events(ws: unknown, source?: string): Promise<{ events: SyncEvent[] }> {
    const { id } = await this.workspace(ws);
    const row = source === undefined ? await this.row(id) : await this.attached(id, source);
    if (!row) return { events: [] };
    const e = this.t.gitSyncEvents;
    const rows = await this.db.select().from(e).where(this.eventsOf(row)).orderBy(desc(e.at)).limit(SYNC_EVENTS);
    return {
      events: rows.map((r) => ({ at: r.at, kind: r.kind as SyncKind, result: r.result as SyncEvent["result"], commit: r.commit ?? null, error: r.error ?? null })),
    };
  }

  /**
   * US-H7.6/AC2 (API-SOURCE-WEBHOOK-GET, owner): the webhook's path and secret, to copy into the git host. A source
   * attached before US-H7.6 gets its secret here.
   */
  async webhookInfo(ws: unknown, source?: string): Promise<{ path: string; secret: string }> {
    const { id, name } = await this.workspace(ws);
    const row = await this.attached(id, source);
    if (row.webhookSecret) return { path: webhookPath(name, row), secret: this.secrets.openSource(row.sealId, "webhook", row.webhookSecret, row.keyId) };
    const secret = newSecret();
    const g = this.t.docsSources;
    await this.db.update(g).set({ webhookSecret: this.secrets.sealSource(row.sealId, "webhook", secret), keyId: this.secrets.cipher.keyId, updatedAt: now() })
      .where(eq(g.id, row.id));
    return { path: webhookPath(name, row), secret };
  }

  /**
   * US-H7.6/AC2 (API-SOURCE-WEBHOOK, public): a push event signed with the source's secret — GitHub's X-Hub-Signature-256
   * or Gitea's X-Gitea-Signature (the body's HMAC-SHA256), or GitLab's X-Gitlab-Token — queues a pull and answers at
   * once. A bad or missing signature answers 401, as does a workspace with no source (nothing tells them apart); another
   * event, or a push to another branch, is ignored. H14.5 (UC-003/RULE-03): only the source the call is addressed to
   * (`source`, the root's by default) is pulled, and only its own secret signs for it.
   */
  async webhook(ws: unknown, headers: HookHeaders, body: Buffer, source?: string): Promise<WebhookAnswer> {
    const refused = () => new HubError(401, "the webhook's signature is missing or doesn't match the source's webhook secret");
    const name = checkName("workspace", ws);
    const [found] = await this.db.select({ id: this.t.workspaces.id }).from(this.t.workspaces).where(eq(this.t.workspaces.name, name));
    const row = found ? await this.find(found.id, source) : undefined;
    if (!found || row?.state !== "attached" || !row.webhookSecret) throw refused();
    const { id } = found;
    const secret = this.secrets.openSource(row.sealId, "webhook", row.webhookSecret, row.keyId);
    if (!signedBy(secret, headers, body)) throw refused();
    const event = otherEvent(headers);
    if (event !== undefined) return { queued: false, reason: `a ${event} event: only pushes are pulled` };
    const ref = refOf(body, headerOf(headers, "content-type"));
    const want = `refs/heads/${row.branch}`;
    if (ref !== want) return { queued: false, reason: `a push to ${ref ?? "no branch"}, not to ${want}` };
    void this.queue.pull(queueOf(id, row.mount), () => this.pullNow(id, name, row.mount, "webhook")).catch(() => undefined);
    return { queued: true };
  }

  /** US-H7.6/AC3: every HUB_GIT_PULL_INTERVAL seconds (default 300; 0: never) each attached repository queues a pull. */
  start(): void {
    const every = this.opts.pullInterval ?? DEFAULT_GIT_PULL_INTERVAL;
    if (!(every > 0) || this.timer) return;
    this.timer = setInterval(() => void this.pullAll(), every * 1000);
    this.timer.unref();
  }

  /** The hub is closing: no more scheduled pulls or clones of lists, and the git work in progress ends first. */
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.closing = true;
    await Promise.all(this.attaching);
    await this.queue.idle();
  }

  /**
   * AC3: a pull for each attached repository whose workspace isn't in the trash, SCHEDULED_PULLS at once (H14.5); one already
   * waiting in its queue is joined (AC4), and one whose last scheduled pull hasn't ended yet is left to it. It also pushes the
   * commits an earlier push missed (UC-003/E1).
   */
  private async pullAll(): Promise<void> {
    const { workspaces: w, docsSources: g } = this.t;
    let rows: { id: string; name: string; mount: string }[];
    try {
      rows = await this.db.select({ id: g.workspaceId, name: w.name, mount: g.mount }).from(g).innerJoin(w, eq(w.id, g.workspaceId))
        .where(and(eq(g.state, "attached"), isNull(w.deletedAt)));
    } catch {
      return;
    }
    for (const { id, name, mount } of rows) {
      const key = queueOf(id, mount);
      if (this.scheduled.has(key)) continue;
      this.scheduled.add(key);
      // Those still waiting for a slot when the hub closes don't start.
      void this.slots.run(async () => (this.timer ? this.queue.pull(key, () => this.pullNow(id, name, mount, "schedule")) : undefined))
        .catch(() => undefined).finally(() => this.scheduled.delete(key));
    }
  }

  /**
   * One pull, in the queue: a fast-forward, else (AC5) the hub's unpushed commits rebased on the remote's branch. Each pull
   * is a sync event (AC6); a failure is the source's last error, and the files stay as they were.
   */
  private async pullNow(id: string, name: string, mount: string, kind: SyncKind): Promise<PullAnswer> {
    const row = await this.row(id, mount);
    if (row?.state !== "attached") throw noSource();
    const dir = this.dirOf(name, row);
    const local = (args: string[]) => runGit(args, { cwd: dir, timeoutMs: this.opts.timeoutMs });
    const g = this.t.docsSources;
    let start: string | null = row.head ?? null;
    try {
      const before = (await local(["rev-parse", "HEAD"])).trim();
      start = before;
      // The host is checked again: what it resolves to may have changed since the attach.
      await this.checkHost(remoteOf(row.url).host);
      const credential = row.credential as CredentialKind;
      const auth = await this.authOf(stateOf(row), row, { url: row.url, host: "", branch: row.branch, folder: row.folder, credential, confirm: false }, true);
      const tracking = `refs/remotes/origin/${row.branch}`;
      await runGit(
        ["fetch", "--quiet", "--no-tags", "--no-recurse-submodules", "--", row.url, `+refs/heads/${row.branch}:${tracking}`],
        { ...this.run(auth), cwd: dir, watch: { dir: join(dir, ".git"), maxMb: this.maxMb } },
      );
      const theirs = (await local(["rev-parse", "--verify", `${tracking}^{commit}`])).trim();
      let result: PullAnswer["result"] = "unchanged";
      if (theirs !== before && !(await this.isAncestor(dir, theirs, before))) {
        if (await this.isAncestor(dir, before, theirs)) {
          await local(["merge", "--ff-only", "--quiet", theirs]);
          result = "updated";
        } else {
          // AC5: the hub has commits the remote doesn't have.
          await this.rebase(dir, theirs, row.branch);
          result = "rebased";
        }
      }
      const head = (await local(["rev-parse", "HEAD"])).trim();
      const files = head === before ? [] : (await local(["diff", "--name-only", "--no-renames", "-z", before, head, "--"])).split("\0").filter(Boolean);
      const changed = pagesIn(files, row.folder).map((p) => shownAt(mount, p));
      await this.refresh(name, changed);
      const at = now();
      await this.db.update(g).set({ head, lastPullAt: at, lastError: null, updatedAt: at }).where(eq(g.id, row.id));
      await this.event(row, kind, result, head).catch(() => undefined);
      // US-H7.7/AC4: the hub's commits a push missed go now; a push that fails again is the source's last error, not the pull's.
      if (head !== theirs && !(await this.isAncestor(dir, head, theirs))) await this.pushBranch(row, name);
      const latest = await this.row(id, mount);
      return { result, head, changed, source: await this.view(name, latest ?? { ...row, head, lastPullAt: at, lastError: null, updatedAt: at }) };
    } catch (e) {
      const message = (e instanceof Error ? e.message : String(e)).slice(0, 1000);
      await this.db.update(g).set({ lastError: message, updatedAt: now() }).where(eq(g.id, row.id)).catch(() => undefined);
      await this.event(row, kind, "failed", start, message).catch(() => undefined);
      throw e;
    }
  }

  /**
   * AC5: replays the hub's commits on `theirs` (the committer is the hub; the authors stay). When that fails — a conflict,
   * or changes not committed yet — the rebase is undone, so the files and the head stay as they were, and it answers 409.
   */
  private async rebase(dir: string, theirs: string, branch: string): Promise<void> {
    try {
      await runGit(
        ["-c", "user.name=Beepost Hub", "-c", "user.email=hub@beepost-hub.invalid", "rebase", "--quiet", "--no-autostash", theirs],
        { cwd: dir, timeoutMs: this.opts.timeoutMs },
      );
    } catch (e) {
      await runGit(["rebase", "--abort"], { cwd: dir }).catch(() => undefined);
      const why = (e instanceof Error ? e.message : String(e)).slice(0, 400);
      throw new HubError(409, `${branch} can't be rebased on the remote's commits, nothing was changed: ${why}`);
    }
  }

  /** AC6: one sync event; only the source's last SYNC_EVENTS are kept. */
  private async event(source: Pick<Row, "id" | "workspaceId" | "mount">, kind: SyncKind, result: SyncEvent["result"], commit: string | null, error: string | null = null): Promise<void> {
    const e = this.t.gitSyncEvents;
    await this.db.insert(e).values({ id: randomUUID(), workspaceId: source.workspaceId, sourceId: source.id, kind, result, commit, error, at: now() });
    const old = await this.db.select({ id: e.id }).from(e).where(this.eventsOf(source)).orderBy(desc(e.at)).limit(1000).offset(SYNC_EVENTS);
    if (old.length) await this.db.delete(e).where(inArray(e.id, old.map((o) => o.id)));
  }

  /** H14.1: the sync events of a source; those from before docs_sources name none and are the root's. */
  private eventsOf(source: Pick<Row, "id" | "workspaceId" | "mount">) {
    const e = this.t.gitSyncEvents;
    const its = eq(e.sourceId, source.id);
    return and(eq(e.workspaceId, source.workspaceId), source.mount === ROOT ? or(its, isNull(e.sourceId)) : its);
  }

  /**
   * AC4: a guide write (GuideStore.gitWork) in the repository attached at `mount` runs in that repository's git queue, after
   * the pull in progress; with none at the root, a write of the workspace's own pages runs at once (the attach itself moves pages to the trash before the source is attached).
   * US-H7.7/AC1: what it changed is then committed and pushed in the same turn; AC6: with no repo, no git command runs. A
   * write made inside another one (API-GUIDE-CREATE's save) is in the queue already: it runs at once. H14.4: a repository
   * at a folder that was detached while the write waited took its clone along: 409, nothing is written.
   * US-H12.4/AC2: in a read-only source it answers 409 before anything is written. The setting is read in the queue, so a
   * change of it asked before the write counts.
   */
  private async writing<T>(ws: string, mount: string, task: () => Promise<T>, change?: (out: T) => GitChange | undefined): Promise<T> {
    const { workspaces: w, docsSources: g } = this.t;
    const [row] = await this.db.select({ id: g.id, workspaceId: g.workspaceId, state: g.state }).from(g).innerJoin(w, eq(w.id, g.workspaceId)).where(and(eq(w.name, ws), eq(g.mount, mount)));
    if (row?.state !== "attached") {
      if (mount !== ROOT) throw detached(mount);
      return task();
    }
    const key = queueOf(row.workspaceId, mount);
    const job = async (): Promise<T> => {
      const source = await this.row(row.workspaceId, mount);
      if (mount !== ROOT && source?.id !== row.id) throw detached(mount);
      if (source?.state === "attached" && source.readOnly === 1) throw readOnlySource(source);
      const out = await task();
      const what = change?.(out);
      const git = what ? await this.commitPush(row.workspaceId, ws, mount, what) : undefined;
      if (git && out && typeof out === "object") Object.assign(out, { git });
      return out;
    };
    return this.inQueue.getStore()?.includes(key) ? job() : this.queue.run(key, () => this.inQueue.run([key], job));
  }

  /**
   * H14.6 (UC-003/RULE-02): a move between the repositories at `mounts` (GuideStore.gitBoth) holds both their git queues. They
   * are taken in the order of the source ids, so two moves can't block each other. A place with no repository has no queue.
   * US-H12.4/AC2: 409 when either is read only, before the page is copied: it couldn't leave its old place, or enter the new one.
   */
  private async holding<T>(ws: string, mounts: string[], task: () => Promise<T>): Promise<T> {
    const { workspaces: w, docsSources: g } = this.t;
    const rows = await this.db.select({ workspaceId: g.workspaceId, mount: g.mount }).from(g).innerJoin(w, eq(w.id, g.workspaceId))
      .where(and(eq(w.name, ws), eq(g.state, "attached"), inArray(g.mount, mounts))).orderBy(g.id);
    const keys = rows.map((r) => queueOf(r.workspaceId, r.mount));
    const job = async (): Promise<T> => {
      for (const r of rows) {
        const source = await this.row(r.workspaceId, r.mount);
        if (source?.state === "attached" && source.readOnly === 1) throw readOnlySource(source);
      }
      return task();
    };
    const from = (i: number): Promise<T> => (i < keys.length ? this.queue.run(keys[i]!, () => from(i + 1)) : this.inQueue.run(keys, job));
    return from(0);
  }

  /**
   * US-H7.7/AC1: commits the files a guide write named — authored by the hub user, committed by the hub, `docs: <verb>
   * <path>` — then pushes the branch. AC5: `.beepost-hub/` and `.editors.json` are never staged, nor any file the write
   * didn't name. Nothing changed and nothing waiting to be pushed: no commit and no push. H14.4: in the repository attached
   * at `mount`, which the answer names.
   */
  private async commitPush(id: string, name: string, mount: string, change: GitChange): Promise<GitResult | undefined> {
    const row = await this.row(id, mount);
    if (row?.state !== "attached") return undefined;
    const dir = this.dirOf(name, row);
    const local = (args: string[]) => runGit(args, { cwd: dir, timeoutMs: this.opts.timeoutMs });
    const start = (await local(["rev-parse", "HEAD"])).trim();
    // GuideStore's paths are under the folder's real path (ODF's docsRoot), which may differ from `dir` (a symlinked tmp).
    const homes = [...new Set([dir, await realpath(dir).catch(() => dir)])];
    const repoPath = (abs: string): string | undefined => {
      for (const home of homes) {
        const rel = relative(home, abs).split(sep).join("/");
        if (!rel || rel === ".." || rel.startsWith("../") || isAbsolute(rel)) continue;
        return rel.split("/").includes(HUB_STATE) ? undefined : rel;
      }
      return undefined;
    };
    const named = change.files.map(repoPath);
    const paths: string[] = [];
    for (const [i, rel] of named.entries()) {
      // A path that is gone (a delete, a move's old place) is staged when git knows it.
      if (rel && ((await exists(change.files[i]!)) || (await local(["ls-files", "-z", "--", `:(literal)${rel}`])))) paths.push(rel);
    }
    let commit: string | null = null;
    if (paths.length) {
      // The hub's state is unstaged after, not excluded here: with an exclude, some gits (seen with 2.39 and 2.50) skip new files two folders down.
      await local(["add", "-A", "--", ...paths.map((p) => `:(literal)${p}`)]);
      await local(["reset", "--quiet", "--", `:(glob)**/${HUB_STATE}/**`, ":(glob)**/.editors.json"]);
      const staged = await local(["diff", "--cached", "--quiet"]).then(() => false, () => true);
      if (staged) {
        const [from, to] = named;
        const message = `docs: ${change.verb} ${change.verb === "move" && from && to ? `${from} to ${to}` : from ?? paths[0]}`;
        const author = await this.authorOf(change.user);
        await local([...HUB_COMMITTER, "commit", "--quiet", "--no-verify", "--no-gpg-sign", ...(author ? [`--author=${author}`] : []), "-m", message]);
        commit = (await local(["rev-parse", "HEAD"])).trim();
      }
    }
    if (!(await this.ahead(dir, row.branch))) return { mount, commit, pushed: true };
    return { mount, commit, ...(await this.pushBranch(row, name, commit ? { start, change } : undefined)) };
  }

  /**
   * US-H7.7: pushes HEAD to the branch — never with force. AC2: a push the remote refuses because it moved on (a fetch
   * shows HEAD doesn't hold its head) rebases the hub's commits on it and pushes again. AC3: when a save's commit
   * conflicts, conflicted drops it. AC4: any other failure (the network, the credential, a push refused for another
   * reason) keeps the commits and is the source's last error, "Not pushed: …", until the next pull or save pushes them.
   */
  private async pushBranch(row: Row, name: string, save?: { start: string; change: GitChange }): Promise<{ pushed: boolean; error?: string }> {
    const dir = this.dirOf(name, row);
    const local = (args: string[]) => runGit(args, { cwd: dir, timeoutMs: this.opts.timeoutMs });
    const g = this.t.docsSources;
    const tracking = `refs/remotes/origin/${row.branch}`;
    const notPushed = async (e: unknown): Promise<{ pushed: boolean; error: string }> => {
      const error = (e instanceof Error ? e.message : String(e)).slice(0, 900);
      await this.db.update(g).set({ lastError: `Not pushed: ${error}`, updatedAt: now() }).where(eq(g.id, row.id)).catch(() => undefined);
      return { pushed: false, error };
    };
    let auth: GitAuth;
    try {
      // The host is checked again: what it resolves to may have changed since the attach.
      await this.checkHost(remoteOf(row.url).host);
      const credential = row.credential as CredentialKind;
      auth = await this.authOf(stateOf(row), row, { url: row.url, host: "", branch: row.branch, folder: row.folder, credential, confirm: false }, true);
    } catch (e) {
      return notPushed(e);
    }
    for (let tries = 1; ; tries++) {
      try {
        await runGit(["push", "--quiet", "--no-verify", "--recurse-submodules=no", "--", row.url, `HEAD:refs/heads/${row.branch}`], { ...this.run(auth), cwd: dir });
        break;
      } catch (refused) {
        let theirs: string;
        try {
          await runGit(
            ["fetch", "--quiet", "--no-tags", "--no-recurse-submodules", "--", row.url, `+refs/heads/${row.branch}:${tracking}`],
            { ...this.run(auth), cwd: dir, watch: { dir: join(dir, ".git"), maxMb: this.maxMb } },
          );
          theirs = (await local(["rev-parse", "--verify", `${tracking}^{commit}`])).trim();
        } catch {
          // AC4: the remote can't be fetched either: the network or the credential.
          return notPushed(refused);
        }
        const before = (await local(["rev-parse", "HEAD"])).trim();
        // HEAD holds the remote's head: not a non-fast-forward, the remote refused the push for another reason.
        if (tries > 3 || (await this.isAncestor(dir, theirs, before))) return notPushed(refused);
        try {
          await local([...HUB_COMMITTER, "rebase", "--quiet", "--no-autostash", theirs]);
        } catch (e) {
          await local(["rebase", "--abort"]).catch(() => undefined);
          if (save) throw await this.conflicted(row, name, save, theirs);
          return notPushed(e);
        }
        await this.refreshed(name, row, before, (await local(["rev-parse", "HEAD"])).trim());
      }
    }
    const head = (await local(["rev-parse", "HEAD"])).trim();
    await local(["update-ref", tracking, head]);
    const at = now();
    await this.db.update(g).set({ head, lastPushAt: at, lastError: null, updatedAt: at }).where(eq(g.id, row.id));
    return { pushed: true };
  }

  /**
   * US-H7.7/AC3: a save's commit conflicts with the remote's. The commit is dropped and the files take the remote's
   * version (the hub's earlier commits not pushed yet are replayed on it when they can be); the save answers 409 with the
   * page's remote text and its version and the text that was sent, so nothing is lost and nothing merged silently.
   */
  private async conflicted(row: Row, name: string, { start, change }: { start: string; change: GitChange }, theirs: string): Promise<HubError> {
    const dir = this.dirOf(name, row);
    const local = (args: string[]) => runGit(args, { cwd: dir, timeoutMs: this.opts.timeoutMs });
    const before = (await local(["rev-parse", "HEAD"])).trim();
    await local(["reset", "--hard", "--quiet", start]);
    if (await this.isAncestor(dir, start, theirs)) {
      await local(["merge", "--ff-only", "--quiet", theirs]);
    } else {
      try {
        await local([...HUB_COMMITTER, "rebase", "--quiet", "--no-autostash", theirs]);
      } catch {
        await local(["rebase", "--abort"]).catch(() => undefined);
      }
    }
    const head = (await local(["rev-parse", "HEAD"])).trim();
    await this.refreshed(name, row, before, head);
    const g = this.t.docsSources;
    await this.db.update(g).set({ head, updatedAt: now() }).where(eq(g.id, row.id)).catch(() => undefined);
    const file = change.files[0];
    const bytes = change.page && file ? await readIfExists(file) : undefined;
    const label = change.page?.path ?? (file ? relative(dir, file).split(sep).join("/") : "the page");
    return new HubError(
      409,
      `${label} was changed in the repository on the same lines: nothing was pushed, and the page now holds the repository's version. Resolve the conflict and save again.`,
      { conflict: { path: change.page?.path ?? null, remote: bytes ? bytes.toString("utf8") : null, mine: change.page?.text ?? null, version: bytes ? versionOf(bytes) : null } },
    );
  }

  /** US-H7.7: the pages the remote's commits changed between `a` and `b` are reindexed (US-H7.6's `pulled`). */
  private async refreshed(name: string, row: Row, a: string, b: string): Promise<void> {
    if (a === b) return;
    const dir = this.dirOf(name, row);
    const files = (await runGit(["diff", "--name-only", "--no-renames", "-z", a, b, "--"], { cwd: dir })).split("\0").filter(Boolean);
    const pages = pagesIn(files, row.folder).map((p) => shownAt(row.mount, p));
    await this.refresh(name, pages);
  }

  /**
   * H14.5: refreshes the search index for `pages`, never during another repository's reindexed: that one could put back what
   * it read before these pages changed.
   */
  private async refresh(name: string, pages: string[]): Promise<void> {
    if (pages.length) await this.locks.run("index", () => this.hooks.pulled(name, pages)).catch(() => undefined);
  }

  /** A repository was attached or detached: the search index is rebuilt. */
  private async reindexed(): Promise<void> {
    await this.locks.run("index", () => this.hooks.changed()).catch(() => undefined);
  }

  /** US-H7.7: whether HEAD has commits the remote's branch, as last fetched or pushed, doesn't have. */
  private ahead(dir: string, branch: string): Promise<boolean> {
    return this.unpushed(dir, branch).then((n) => n > 0, () => true);
  }

  /** How many commits HEAD has that the remote's branch, as last fetched or pushed, doesn't have. */
  private async unpushed(dir: string, branch: string): Promise<number> {
    return Number((await runGit(["rev-list", "--count", `refs/remotes/origin/${branch}..HEAD`], { cwd: dir })).trim());
  }

  /** US-H7.7/AC1: the hub user as a commit's author; one with no email is `<name> <user-id@users.hub.invalid>`. */
  private async authorOf(user?: string): Promise<string | undefined> {
    if (!user) return undefined;
    const u = this.t.users;
    const [found] = await this.db.select({ name: u.name, email: u.email }).from(u).where(eq(u.id, user));
    if (!found) return undefined;
    const clean = (s: string | null | undefined): string => (s ?? "").replace(/[<>\x00-\x1f\x7f]/g, "").trim();
    const email = clean(found.email) || `${clean(user)}@users.hub.invalid`;
    const name = /[\p{L}\p{N}]/u.test(clean(found.name)) ? clean(found.name) : email;
    return `${name} <${email}>`;
  }

  /** Whether commit `a` is `b` or one of its ancestors. */
  private isAncestor(dir: string, a: string, b: string): Promise<boolean> {
    return runGit(["merge-base", "--is-ancestor", a, b], { cwd: dir }).then(() => true, () => false);
  }

  /** For GuideStore: the attached sources, by their mounts. */
  private async mounts(ws: string): Promise<Mount[]> {
    const { workspaces: w, docsSources: g } = this.t;
    const rows = await this.db.select({ id: g.id, mount: g.mount, folder: g.folder }).from(g).innerJoin(w, eq(w.id, g.workspaceId))
      .where(and(eq(w.name, ws), eq(g.state, "attached"))).orderBy(g.mount);
    return rows.map((r) => ({ mount: r.mount, clone: cloneOf(r), folder: r.folder ?? null }));
  }

  /**
   * H14.2 (UC-002/RULE-01, E1): 409 when a repository is attached at `mount`, or at a folder inside or around it; the
   * root's may have others below it. And while a collection has the folder the clones go to, a name it could take before.
   */
  private async checkFree(id: string, mount: string): Promise<void> {
    const g = this.t.docsSources;
    const taken = (await this.db.select({ mount: g.mount }).from(g).where(and(eq(g.workspaceId, id), eq(g.state, "attached")))).map((r) => r.mount);
    if (mount === ROOT) {
      if (taken.includes(ROOT)) throw new HubError(409, "a git repository is already attached: detach it first");
      return;
    }
    const other = taken.find((m) => m !== ROOT && `${m}/`.startsWith(`${mount}/`)) ?? taken.find((m) => m !== ROOT && mount.startsWith(`${m}/`));
    if (other === mount) throw new HubError(409, `a git repository is already attached at ${mount}: detach it first`);
    if (other !== undefined) {
      throw new HubError(409, `a git repository is attached at ${other}, ${other.startsWith(`${mount}/`) ? "inside" : "around"} ${mount}: repositories can't be inside each other's folders`);
    }
    const c = this.t.collections;
    const names = await this.db.select({ name: c.name }).from(c).where(and(eq(c.workspaceId, id), isNull(c.deletedAt)));
    const clash = names.find((n) => n.name.toLowerCase() === SOURCES_DIR);
    if (clash) throw new HubError(409, `the collection ${clash.name} has the folder the repositories go to: rename it first`);
  }

  /**
   * What an attach at `mount` takes the place of: the workspace's own pages there, to trash, and their folder. 409 until
   * the owner confirms it, with their count (AC2, UC-002/E2), and until they confirm who reads the folder when it is shared
   * (`audience`; UC-002/E4). Pages of the root's repository there are refused (UC-002/E3); its other files stay in it.
   */
  private async ask(id: string, name: string, mount: string, input: Input): Promise<{ pages: { path: string; version: string }[]; dir?: string }> {
    const root = mount === ROOT ? undefined : await this.row(id);
    const own = await this.guides.ownPages(name, mount);
    if (root?.state === "attached") {
      if (own.pages.length) throw new HubError(409, `${mount} already has ${own.pages.length} page(s) of the root's repository, ${root.url}: move them out of it first`);
    }
    const dir = mount === ROOT ? join(this.dataDir, name, GUIDES_DIR) : root?.state === "attached" ? undefined : own.dir;
    const pages = own.pages.length;
    const files = dir ? Math.max(0, (await countFiles(dir)) - pages) : 0;
    const why: string[] = [];
    const extra: Record<string, unknown> = {};
    if ((pages || files) && !input.confirm) {
      why.push(`${mount || "the guides folder"} already has ${pages} page(s) and ${files} other file(s): confirm to move the pages to the trash (the other files are removed) and attach the repository`);
      Object.assign(extra, { pages, files });
    }
    const shared = mount === ROOT || input.confirmAudience ? undefined : await this.hooks.sharedAt(name, mount);
    if (shared) {
      const who = shared.audience === "public" ? "public, so anyone" : `shared, so these groups (${shared.groups.join(", ")})`;
      why.push(`${mount} is ${who} will read the repository's pages: confirm that to attach it`);
      extra.audience = shared.audience;
    }
    if (why.length) throw new HubError(409, why.join("; "), extra);
    return { pages: own.pages, dir };
  }

  private checkHost(host: string): Promise<void> {
    return checkGitHost(host, this.opts, this.guard);
  }

  /** The credential of a run; a token or key not in the request is the one stored (AC3: opened, never answered). */
  private async authOf(id: string, row: Row | undefined, input: Input, keepHosts: boolean): Promise<GitAuth> {
    if (input.credential === "none") return { kind: "none" };
    if (input.credential === "token") {
      if (input.token) return { kind: "token", token: input.token };
      if (row?.token) return { kind: "token", token: this.secrets.openSource(row.sealId, "token", row.token, row.keyId) };
      throw new HubError(400, "token is required");
    }
    if (!row?.privateKey) throw new HubError(400, "generate a deploy key first and add its public half to the repository");
    const knownHosts = join(this.dataDir, STATE_DIR, id, "known_hosts");
    if (keepHosts) await mkdir(dirname(knownHosts), { recursive: true });
    return { kind: "ssh", privateKey: this.secrets.openSource(row.sealId, "ssh", row.privateKey, row.keyId), knownHosts, keepHosts };
  }

  private run(auth: GitAuth) {
    return { auth, caFile: this.opts.caFile, timeoutMs: this.opts.timeoutMs };
  }

  /** git ls-remote: the branch asked (or the remote's default) and its head commit. */
  private async probe(input: Input, auth: GitAuth): Promise<TestAnswer> {
    const out = await runGit(["ls-remote", "--symref", "--", input.url], this.run(auth));
    let defaultBranch: string | null = null;
    const heads = new Map<string, string>();
    for (const line of out.split("\n")) {
      const [left = "", ref = ""] = line.trim().split("\t");
      if (ref === "HEAD" && left.startsWith("ref: refs/heads/")) defaultBranch = left.slice("ref: refs/heads/".length);
      else if (ref.startsWith("refs/heads/") && /^[0-9a-f]{40,64}$/.test(left)) heads.set(ref.slice("refs/heads/".length), left);
    }
    const branch = input.branch ?? defaultBranch;
    if (!branch) throw new HubError(422, "the remote names no default branch: enter the branch");
    const head = heads.get(branch);
    if (!head) throw new HubError(422, `the remote has no branch ${branch}`);
    return { branch, defaultBranch, head };
  }

  private async workspace(ws: unknown): Promise<{ id: string; name: string }> {
    const name = checkName("workspace", ws);
    const [row] = await this.db.select({ id: this.t.workspaces.id }).from(this.t.workspaces).where(eq(this.t.workspaces.name, name));
    if (!row) throw new HubError(404, `no workspace ${name}`);
    return { id: row.id, name };
  }

  /** The clone of source `row` of workspace `name`, on disk. */
  private dirOf(name: string, row: Row): string {
    return join(this.dataDir, name, ...cloneOf(row).split("/"));
  }

  /** The source of workspace `id` at `mount`, the root by default. */
  private async row(id: string, mount = ROOT): Promise<Row | undefined> {
    const g = this.t.docsSources;
    const [row] = await this.db.select().from(g).where(and(eq(g.workspaceId, id), eq(g.mount, mount)));
    return row;
  }

  /** H14.5: the source `source` of workspace `id`, the root's by default. */
  private async find(id: string, source?: string): Promise<Row | undefined> {
    if (source === undefined) return this.row(id);
    const g = this.t.docsSources;
    const [row] = await this.db.select().from(g).where(and(eq(g.workspaceId, id), eq(g.id, source)));
    return row;
  }

  /** The same; 404 when it isn't attached. */
  private async attached(id: string, source?: string): Promise<Row> {
    const row = await this.find(id, source);
    if (row?.state !== "attached") throw noSource(source);
    return row;
  }

  /** H14.1: the ids of a new source; its secrets are sealed with its own id. */
  private newSource(workspaceId: string, mount: string): Pick<Row, "id" | "workspaceId" | "mount" | "sealId"> {
    const id = randomUUID();
    return { id, workspaceId, mount, sealId: id };
  }
}
