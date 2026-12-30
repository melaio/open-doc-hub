// US-H7.5: a workspace's git source (SCR-MANAGE-SOURCES; API-SOURCE-GET, API-SOURCE-KEY, API-SOURCE-TEST, API-SOURCE-SET,
// API-SOURCE-DELETE). An owner attaches a repo: the hub clones its branch into the workspace's guides folder, and
// GuideStore reads the docs from its optional folder. The token or SSH deploy key is sealed by SecretService (AC3); git
// runs through ./run with the guards of spec H7's NFR "Git safety" (AC4); the git work of a workspace runs one at a time
// (NFR "One writer"). US-H7.6: API-SOURCE-PULL fetches and fast-forwards the branch through the same per-workspace
// queue (./queue), rebasing the hub's unpushed commits when it can't fast-forward; API-SOURCE-WEBHOOK queues a pull on a
// signed push event; API-SOURCE-WEBHOOK-GET answers its secret; API-SOURCE-EVENTS the last 20 sync events.
// US-H7.7: each guide write is a commit by the hub user, pushed to the branch in the same turn of the queue; a push the
// remote refuses as non-fast-forward is rebased and pushed again, a conflict answers 409 with both texts, and any other
// failure keeps the commit for the next pull or save. Never a force push.
// US-H12.4: a source may be read only in the hub: every guide write then answers 409 with the repository to edit instead.
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { promises as dns } from "node:dns";
import { appendFile, mkdir, readdir, realpath, rename, rm, stat } from "node:fs/promises";
import { isIP } from "node:net";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { NetGuard, type Resolver } from "@beepost-hub/runner";
import { DEFAULT_GIT_MAX_MB, DEFAULT_GIT_PULL_INTERVAL } from "../config";
import type { Database, Tables } from "../db";
import type { SecretService } from "../secrets/service";
import { HubError } from "../storage/errors";
import { exists, readIfExists, versionOf } from "../storage/files";
import { pagesOf, type GitChange, type GitResult, type GuideStore } from "../storage/guides";
import { checkName, GUIDES_DIR, isGuideName } from "../storage/paths";
import { GitQueue } from "./queue";
import { dirBytes, newDeployKey, runGit, tooBig, type GitAuth } from "./run";

export type CredentialKind = "none" | "token" | "ssh";
const CREDENTIALS: readonly CredentialKind[] = ["none", "token", "ssh"];
/** ODF tool state in the guides folder (storage/guides.ts editors), never committed: listed in .git/info/exclude. */
export const HUB_STATE = ".beepost-hub";
/** Per workspace id: its SSH known hosts and the clone in progress, outside every workspace's folder. */
const STATE_DIR = ".git-sources";
const MB = 1024 * 1024;
/** US-H7.7/AC1: the hub commits (and rebases) as itself; a hub user is the author. */
const HUB_COMMITTER = ["-c", "user.name=Beepost Hub", "-c", "user.email=hub@beepost-hub.invalid"];

type Row = Tables["gitSources"]["$inferSelect"];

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
  attachedAt: string | null;
  attachedBy: string | null;
  /** US-H12.4: the guides are changed in the repository only. */
  readOnly: boolean;
}
/** source: the attached repo, null while there is none; deployKey: the public half of the generated key, if any. */
export interface SourceAnswer { source: SourceView | null; deployKey: string | null }
/** AC1 (API-SOURCE-TEST): the branch tested (the remote's default when none was given) and its head commit. */
export interface TestAnswer { branch: string; defaultBranch: string | null; head: string }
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
  /** A page of the guides folder to the trash (routes/guides.ts trashGuide), before the clone takes its place. */
  trashPage(ws: string, path: string, version: string, user: string): Promise<void>;
  /** The guides folder was replaced (attached or detached): the search index is rebuilt. */
  changed(): Promise<void>;
  /** US-H7.6/AC1: a pull changed these pages (guide paths): the search index refreshes them alone. */
  pulled(ws: string, pages: string[]): Promise<void>;
}

interface Input { url: string; host: string; branch?: string; folder: string | null; credential: CredentialKind; token?: string; confirm: boolean; readOnly?: boolean }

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
function folderOf(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw new HubError(400, "folder is a path in the repository");
  const parts = value.split("/").filter((p) => p !== "");
  if (!parts.length) return null;
  if (value.length > 1024 || !parts.every(isGuideName) || parts.includes("node_modules")) {
    throw new HubError(400, "folder is /-separated names in the repository, none starting with '.'");
  }
  return parts.join("/");
}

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

/** US-H12.4/AC1: absent is false, editable in the hub. */
function readOnlyOf(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value !== "boolean") throw new HubError(400, "readOnly is true or false");
  return value;
}

function inputOf(body: unknown): Input {
  const remote = remoteInputOf(body);
  const b = body as Record<string, unknown>;
  return { ...remote, branch: branchOf(b.branch), folder: folderOf(b.folder), confirm: b.confirm === true, readOnly: readOnlyOf(b.readOnly) };
}

const viewOf = (r: Row): SourceView => ({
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

const noSource = () => new HubError(404, "no git repository is attached to this workspace");
/** US-H12.4/AC2: a guide write on a read-only source. */
const readOnlySource = (url: string) =>
  new HubError(409, `this workspace's guides are read only in the hub: change them in the repository ${url} instead`, { repository: url });
export const newSecret = (): string => randomBytes(32).toString("hex");
/** US-H7.6/AC2: where a git host sends the workspace's push events (API-SOURCE-WEBHOOK). */
export const webhookPath = (ws: string): string => `/api/workspaces/${encodeURIComponent(ws)}/source/webhook`;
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
  /** NFR "One writer": the git work of a workspace, one job at a time (US-H7.6). */
  private readonly queue = new GitQueue();
  /** Only classifies addresses: no HUB_RUN_ALLOW here, HUB_GIT_ALLOW_PRIVATE lets every private one through. */
  private readonly guard = new NetGuard();
  private readonly maxMb: number;
  /** US-H7.6/AC3: the schedule's timer, while it runs. */
  private timer: NodeJS.Timeout | undefined;
  /** US-H7.7: the queue key of the write job running here, so a write made inside it doesn't wait for itself. */
  private readonly inQueue = new AsyncLocalStorage<string>();

  constructor(
    readonly database: Database, readonly dataDir: string, readonly secrets: SecretService, readonly guides: GuideStore,
    readonly opts: GitOptions, readonly hooks: SourceHooks,
  ) {
    this.maxMb = opts.maxMb ?? DEFAULT_GIT_MAX_MB;
    guides.docsFolder = (ws) => this.docsFolder(ws);
    // US-H7.6/AC4: guide writes wait in the workspace's git queue.
    guides.gitWork = (ws, task, change) => this.writing(ws, task, change);
  }

  private get db() { return this.database.db; }
  private get t() { return this.database.t; }

  /** AC3 (API-SOURCE-GET): the attached source, never its token or private key; deployKey: a generated key's public half. */
  async get(ws: unknown): Promise<SourceAnswer> {
    const { id } = await this.workspace(ws);
    const row = await this.row(id);
    return { source: row?.state === "attached" ? viewOf(row) : null, deployKey: row?.publicKey ?? null };
  }

  /** AC1 (API-SOURCE-KEY): a new ed25519 deploy key; its private half sealed (AC3), its public half answered to copy. */
  async newKey(ws: unknown): Promise<{ publicKey: string }> {
    const { id, name } = await this.workspace(ws);
    return this.queue.run(`git:${id}`, async () => {
      const key = await newDeployKey(`beepost-hub ${name}`);
      const g = this.t.gitSources;
      const set = { privateKey: this.secrets.sealSource(id, "ssh", key.privateKey), keyId: this.secrets.cipher.keyId, publicKey: key.publicKey, updatedAt: now() };
      if (await this.row(id)) await this.db.update(g).set(set).where(eq(g.workspaceId, id));
      else await this.db.insert(g).values({ workspaceId: id, state: "key", url: "", branch: "", credential: "ssh", ...set });
      return { publicKey: key.publicKey };
    });
  }

  /** AC1 (API-SOURCE-TEST): whether the hub reaches the branch, and its head commit; nothing is written. */
  async test(ws: unknown, body: unknown): Promise<TestAnswer> {
    const { id } = await this.workspace(ws);
    const input = inputOf(body);
    await this.checkHost(input.host);
    const auth = await this.authOf(id, await this.row(id), input, false);
    return this.probe(input, auth);
  }

  /**
   * AC2 (API-SOURCE-SET): clones the branch into the guides folder. Pages already there answer 409 with their count unless
   * `confirm`: then they go to the trash (H3.2) once the clone is complete. A failing or too big clone (AC4: 413) leaves
   * the guides folder as it was. US-H12.4/AC1: `readOnly` on its own, with no url, changes the attached source.
   */
  async set(ws: unknown, body: unknown, user: string): Promise<SourceView> {
    const { id, name } = await this.workspace(ws);
    const { url, readOnly } = (body ?? {}) as Record<string, unknown>;
    if (url === undefined && readOnly !== undefined) return this.setReadOnly(id, name, readOnlyOf(readOnly));
    const input = inputOf(body);
    await this.checkHost(input.host);
    return this.queue.run(`git:${id}`, async () => {
      const row = await this.row(id);
      if (row?.state === "attached") throw new HubError(409, "a git repository is already attached: detach it first");
      const auth = await this.authOf(id, row, input, true);
      const { branch } = await this.probe(input, auth);
      const guides = join(this.dataDir, name, GUIDES_DIR);
      const held = await this.held(name, guides);
      if ((held.pages.length || held.files) && !input.confirm) {
        throw new HubError(
          409,
          `the guides folder already has ${held.pages.length} page(s) and ${held.files} other file(s): confirm to move the pages to the trash (the other files are removed) and attach the repository`,
          { pages: held.pages.length, files: held.files },
        );
      }
      const tmp = join(this.dataDir, STATE_DIR, id, `clone-${randomUUID()}`);
      await mkdir(dirname(tmp), { recursive: true });
      let head = "";
      try {
        await runGit(
          ["clone", "--quiet", "--single-branch", "--no-tags", "--no-recurse-submodules", "--branch", branch, "--", input.url, tmp],
          { ...this.run(auth), watch: { dir: tmp, maxMb: this.maxMb } },
        );
        if ((await dirBytes(tmp)) > this.maxMb * MB) throw tooBig(this.maxMb);
        if (input.folder && !(await isDir(join(tmp, ...input.folder.split("/"))))) {
          throw new HubError(422, `branch ${branch} has no folder ${input.folder}`);
        }
        await mkdir(join(tmp, ".git", "info"), { recursive: true });
        await appendFile(join(tmp, ".git", "info", "exclude"), `\n# Beepost Hub's tool state (ODF), never committed\n${HUB_STATE}/\n`);
        head = (await runGit(["rev-parse", "HEAD"], { cwd: tmp })).trim();
        for (const p of held.pages) await this.hooks.trashPage(name, p.path, p.version, user);
        await rm(guides, { recursive: true, force: true });
        await rename(tmp, guides);
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }
      const at = now();
      const g = this.t.gitSources;
      const values = {
        state: "attached",
        url: input.url,
        branch,
        folder: input.folder,
        credential: input.credential,
        token: input.credential === "token" ? (input.token ? this.secrets.sealSource(id, "token", input.token) : row?.token ?? null) : null,
        privateKey: input.credential === "ssh" ? row?.privateKey ?? null : null,
        publicKey: input.credential === "ssh" ? row?.publicKey ?? null : null,
        // Every sealed value of the row is under the hub's key once the start-up check passed (SecretService.checkKey).
        keyId: this.secrets.cipher.keyId,
        // US-H7.6/AC2: a new webhook secret on each attach.
        webhookSecret: this.secrets.sealSource(id, "webhook", newSecret()),
        readOnly: input.readOnly ? 1 : 0,
        head,
        lastPullAt: at,
        lastPushAt: null,
        lastError: null,
        attachedBy: user,
        attachedAt: at,
        updatedAt: at,
      };
      if (row) await this.db.update(g).set(values).where(eq(g.workspaceId, id));
      else await this.db.insert(g).values({ workspaceId: id, ...values });
      await this.event(id, "attach", "updated", head).catch(() => undefined);
      await this.hooks.changed().catch(() => undefined);
      return viewOf({ workspaceId: id, ...values });
    });
  }

  /**
   * US-H12.4/AC1: read only in the hub, or not, on the attached source. AC5: turning it on answers 409 with the number of
   * the hub's commits that aren't pushed: they would be stuck in the hub. In the queue, so a write in progress ends first.
   */
  private setReadOnly(id: string, name: string, readOnly: boolean): Promise<SourceView> {
    return this.queue.run(`git:${id}`, async () => {
      const row = await this.row(id);
      if (row?.state !== "attached") throw new HubError(400, "url is required: no git repository is attached to this workspace");
      if (readOnly && row.readOnly !== 1) {
        const unpushed = await this.unpushed(join(this.dataDir, name, GUIDES_DIR), row.branch);
        if (unpushed) {
          const commits = unpushed === 1 ? "1 commit that isn't" : `${unpushed} commits that aren't`;
          throw new HubError(409, `the hub has ${commits} pushed to the repository yet: pull now to push, then make it read only`, { unpushed });
        }
      }
      const g = this.t.gitSources;
      const set = { readOnly: readOnly ? 1 : 0, updatedAt: now() };
      await this.db.update(g).set(set).where(eq(g.workspaceId, id));
      return viewOf({ ...row, ...set });
    });
  }

  /**
   * AC5 (API-SOURCE-DELETE): the repo's files stay as plain guides — with a folder, that folder becomes the guides folder,
   * so the tree stays the same — and .git goes; the workspace is then one with no repo.
   */
  async remove(ws: unknown): Promise<void> {
    const { id, name } = await this.workspace(ws);
    await this.queue.run(`git:${id}`, async () => {
      const row = await this.row(id);
      if (row?.state !== "attached") throw new HubError(404, "no git repository is attached to this workspace");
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
      await this.db.delete(this.t.gitSources).where(eq(this.t.gitSources.workspaceId, id));
      await this.db.delete(this.t.gitSyncEvents).where(eq(this.t.gitSyncEvents.workspaceId, id));
      await rm(state, { recursive: true, force: true });
    });
    await this.hooks.changed().catch(() => undefined);
  }

  /**
   * US-H7.6/AC1 (API-SOURCE-PULL): fetches the branch and fast-forwards the guides folder; the changed pages are
   * reindexed, then the source's head and last pull time are stored. It waits in the workspace's queue; a pull asked
   * while another one waits there joins it.
   */
  async pull(ws: unknown): Promise<PullAnswer> {
    const { id, name } = await this.workspace(ws);
    if ((await this.row(id))?.state !== "attached") throw noSource();
    return this.queue.pull(`git:${id}`, () => this.pullNow(id, name, "manual"));
  }

  /** US-H7.6/AC6 (API-SOURCE-EVENTS): the workspace's last SYNC_EVENTS sync events, newest first. */
  async events(ws: unknown): Promise<{ events: SyncEvent[] }> {
    const { id } = await this.workspace(ws);
    const e = this.t.gitSyncEvents;
    const rows = await this.db.select().from(e).where(eq(e.workspaceId, id)).orderBy(desc(e.at)).limit(SYNC_EVENTS);
    return {
      events: rows.map((r) => ({ at: r.at, kind: r.kind as SyncKind, result: r.result as SyncEvent["result"], commit: r.commit ?? null, error: r.error ?? null })),
    };
  }

  /**
   * US-H7.6/AC2 (API-SOURCE-WEBHOOK-GET, owner): the webhook's path and secret, to copy into the git host. A source
   * attached before US-H7.6 gets its secret here.
   */
  async webhookInfo(ws: unknown): Promise<{ path: string; secret: string }> {
    const { id, name } = await this.workspace(ws);
    const row = await this.row(id);
    if (row?.state !== "attached") throw noSource();
    if (row.webhookSecret) return { path: webhookPath(name), secret: this.secrets.openSource(id, "webhook", row.webhookSecret, row.keyId) };
    const secret = newSecret();
    const g = this.t.gitSources;
    await this.db.update(g).set({ webhookSecret: this.secrets.sealSource(id, "webhook", secret), keyId: this.secrets.cipher.keyId, updatedAt: now() })
      .where(eq(g.workspaceId, id));
    return { path: webhookPath(name), secret };
  }

  /**
   * US-H7.6/AC2 (API-SOURCE-WEBHOOK, public): a push event signed with the source's secret — GitHub's X-Hub-Signature-256
   * or Gitea's X-Gitea-Signature (the body's HMAC-SHA256), or GitLab's X-Gitlab-Token — queues a pull and answers at
   * once. A bad or missing signature answers 401, as does a workspace with no source (nothing tells them apart); another
   * event, or a push to another branch, is ignored.
   */
  async webhook(ws: unknown, headers: HookHeaders, body: Buffer): Promise<WebhookAnswer> {
    const refused = () => new HubError(401, "the webhook's signature is missing or doesn't match the source's webhook secret");
    const name = checkName("workspace", ws);
    const [found] = await this.db.select({ id: this.t.workspaces.id }).from(this.t.workspaces).where(eq(this.t.workspaces.name, name));
    const row = found ? await this.row(found.id) : undefined;
    if (!found || row?.state !== "attached" || !row.webhookSecret) throw refused();
    const { id } = found;
    const secret = this.secrets.openSource(id, "webhook", row.webhookSecret, row.keyId);
    if (!signedBy(secret, headers, body)) throw refused();
    const event = otherEvent(headers);
    if (event !== undefined) return { queued: false, reason: `a ${event} event: only pushes are pulled` };
    const ref = refOf(body, headerOf(headers, "content-type"));
    const want = `refs/heads/${row.branch}`;
    if (ref !== want) return { queued: false, reason: `a push to ${ref ?? "no branch"}, not to ${want}` };
    void this.queue.pull(`git:${id}`, () => this.pullNow(id, name, "webhook")).catch(() => undefined);
    return { queued: true };
  }

  /** US-H7.6/AC3: every HUB_GIT_PULL_INTERVAL seconds (default 300; 0: never) each attached workspace queues a pull. */
  start(): void {
    const every = this.opts.pullInterval ?? DEFAULT_GIT_PULL_INTERVAL;
    if (!(every > 0) || this.timer) return;
    this.timer = setInterval(() => void this.pullAll(), every * 1000);
    this.timer.unref();
  }

  /** The hub is closing: no more scheduled pulls, and the git work in progress ends first. */
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.queue.idle();
  }

  /** AC3: a pull for each attached workspace not in the trash; one already waiting in its queue is joined (AC4). */
  private async pullAll(): Promise<void> {
    const { workspaces: w, gitSources: g } = this.t;
    let rows: { id: string; name: string }[];
    try {
      rows = await this.db.select({ id: g.workspaceId, name: w.name }).from(g).innerJoin(w, eq(w.id, g.workspaceId))
        .where(and(eq(g.state, "attached"), isNull(w.deletedAt)));
    } catch {
      return;
    }
    for (const r of rows) void this.queue.pull(`git:${r.id}`, () => this.pullNow(r.id, r.name, "schedule")).catch(() => undefined);
  }

  /**
   * One pull, in the queue: a fast-forward, else (AC5) the hub's unpushed commits rebased on the remote's branch. Each pull
   * is a sync event (AC6); a failure is the source's last error, and the files stay as they were.
   */
  private async pullNow(id: string, name: string, kind: SyncKind): Promise<PullAnswer> {
    const row = await this.row(id);
    if (row?.state !== "attached") throw noSource();
    const dir = join(this.dataDir, name, GUIDES_DIR);
    const local = (args: string[]) => runGit(args, { cwd: dir, timeoutMs: this.opts.timeoutMs });
    const g = this.t.gitSources;
    let start: string | null = row.head ?? null;
    try {
      const before = (await local(["rev-parse", "HEAD"])).trim();
      start = before;
      // The host is checked again: what it resolves to may have changed since the attach.
      await this.checkHost(remoteOf(row.url).host);
      const credential = row.credential as CredentialKind;
      const auth = await this.authOf(id, row, { url: row.url, host: "", branch: row.branch, folder: row.folder, credential, confirm: false }, true);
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
      const changed = pagesIn(files, row.folder);
      if (changed.length) await this.hooks.pulled(name, changed).catch(() => undefined);
      const at = now();
      await this.db.update(g).set({ head, lastPullAt: at, lastError: null, updatedAt: at }).where(eq(g.workspaceId, id));
      await this.event(id, kind, result, head).catch(() => undefined);
      // US-H7.7/AC4: the hub's commits a push missed go now; a push that fails again is the source's last error, not the pull's.
      if (head !== theirs && !(await this.isAncestor(dir, head, theirs))) await this.pushBranch(id, name);
      const latest = await this.row(id);
      return { result, head, changed, source: viewOf(latest ?? { ...row, head, lastPullAt: at, lastError: null, updatedAt: at }) };
    } catch (e) {
      const message = (e instanceof Error ? e.message : String(e)).slice(0, 1000);
      await this.db.update(g).set({ lastError: message, updatedAt: now() }).where(eq(g.workspaceId, id)).catch(() => undefined);
      await this.event(id, kind, "failed", start, message).catch(() => undefined);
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

  /** AC6: one sync event; only the workspace's last SYNC_EVENTS are kept. */
  private async event(id: string, kind: SyncKind, result: SyncEvent["result"], commit: string | null, error: string | null = null): Promise<void> {
    const e = this.t.gitSyncEvents;
    await this.db.insert(e).values({ id: randomUUID(), workspaceId: id, kind, result, commit, error, at: now() });
    const old = await this.db.select({ id: e.id }).from(e).where(eq(e.workspaceId, id)).orderBy(desc(e.at)).limit(1000).offset(SYNC_EVENTS);
    if (old.length) await this.db.delete(e).where(inArray(e.id, old.map((o) => o.id)));
  }

  /**
   * AC4: a guide write (GuideStore.gitWork) of a workspace with an attached repo runs in its git queue, after the pull in
   * progress; without one it runs at once (the attach itself moves pages to the trash before the source is attached).
   * US-H7.7/AC1: what it changed is then committed and pushed in the same turn; AC6: with no repo, no git command runs. A
   * write made inside another one (API-GUIDE-CREATE's save) is in the queue already: it runs at once.
   * US-H12.4/AC2: on a read-only source it answers 409 before anything is written. The setting is read in the queue, so a
   * change of it asked before the write counts.
   */
  private async writing<T>(ws: string, task: () => Promise<T>, change?: (out: T) => GitChange | undefined): Promise<T> {
    const { workspaces: w, gitSources: g } = this.t;
    const [row] = await this.db.select({ id: g.workspaceId, state: g.state }).from(g).innerJoin(w, eq(w.id, g.workspaceId)).where(eq(w.name, ws));
    if (row?.state !== "attached") return task();
    const key = `git:${row.id}`;
    const job = async (): Promise<T> => {
      const source = await this.row(row.id);
      if (source?.state === "attached" && source.readOnly === 1) throw readOnlySource(source.url);
      const out = await task();
      const what = change?.(out);
      const git = what ? await this.commitPush(row.id, ws, what) : undefined;
      if (git && out && typeof out === "object") Object.assign(out, { git });
      return out;
    };
    return this.inQueue.getStore() === key ? job() : this.queue.run(key, () => this.inQueue.run(key, job));
  }

  /**
   * US-H7.7/AC1: commits the files a guide write named — authored by the hub user, committed by the hub, `docs: <verb>
   * <path>` — then pushes the branch. AC5: `.beepost-hub/` and `.editors.json` are never staged, nor any file the write
   * didn't name. Nothing changed and nothing waiting to be pushed: no commit and no push.
   */
  private async commitPush(id: string, name: string, change: GitChange): Promise<GitResult | undefined> {
    const row = await this.row(id);
    if (row?.state !== "attached") return undefined;
    const dir = join(this.dataDir, name, GUIDES_DIR);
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
      await local(["add", "-A", "--", ...paths.map((p) => `:(literal)${p}`), `:(exclude)*${HUB_STATE}/*`, ":(exclude)*.editors.json"]);
      const staged = await local(["diff", "--cached", "--quiet"]).then(() => false, () => true);
      if (staged) {
        const [from, to] = named;
        const message = `docs: ${change.verb} ${change.verb === "move" && from && to ? `${from} to ${to}` : from ?? paths[0]}`;
        const author = await this.authorOf(change.user);
        await local([...HUB_COMMITTER, "commit", "--quiet", "--no-verify", "--no-gpg-sign", ...(author ? [`--author=${author}`] : []), "-m", message]);
        commit = (await local(["rev-parse", "HEAD"])).trim();
      }
    }
    if (!(await this.ahead(dir, row.branch))) return { commit, pushed: true };
    return { commit, ...(await this.pushBranch(id, name, commit ? { start, change } : undefined)) };
  }

  /**
   * US-H7.7: pushes HEAD to the branch — never with force. AC2: a push the remote refuses because it moved on (a fetch
   * shows HEAD doesn't hold its head) rebases the hub's commits on it and pushes again. AC3: when a save's commit
   * conflicts, conflicted drops it. AC4: any other failure (the network, the credential, a push refused for another
   * reason) keeps the commits and is the source's last error, "Not pushed: …", until the next pull or save pushes them.
   */
  private async pushBranch(id: string, name: string, save?: { start: string; change: GitChange }): Promise<{ pushed: boolean; error?: string }> {
    const row = await this.row(id);
    if (row?.state !== "attached") return { pushed: false, error: "no git repository is attached to this workspace" };
    const dir = join(this.dataDir, name, GUIDES_DIR);
    const local = (args: string[]) => runGit(args, { cwd: dir, timeoutMs: this.opts.timeoutMs });
    const g = this.t.gitSources;
    const tracking = `refs/remotes/origin/${row.branch}`;
    const notPushed = async (e: unknown): Promise<{ pushed: boolean; error: string }> => {
      const error = (e instanceof Error ? e.message : String(e)).slice(0, 900);
      await this.db.update(g).set({ lastError: `Not pushed: ${error}`, updatedAt: now() }).where(eq(g.workspaceId, id)).catch(() => undefined);
      return { pushed: false, error };
    };
    let auth: GitAuth;
    try {
      // The host is checked again: what it resolves to may have changed since the attach.
      await this.checkHost(remoteOf(row.url).host);
      const credential = row.credential as CredentialKind;
      auth = await this.authOf(id, row, { url: row.url, host: "", branch: row.branch, folder: row.folder, credential, confirm: false }, true);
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
          if (save) throw await this.conflicted(id, name, save, theirs);
          return notPushed(e);
        }
        await this.refreshed(name, row.folder, before, (await local(["rev-parse", "HEAD"])).trim());
      }
    }
    const head = (await local(["rev-parse", "HEAD"])).trim();
    await local(["update-ref", tracking, head]);
    const at = now();
    await this.db.update(g).set({ head, lastPushAt: at, lastError: null, updatedAt: at }).where(eq(g.workspaceId, id));
    return { pushed: true };
  }

  /**
   * US-H7.7/AC3: a save's commit conflicts with the remote's. The commit is dropped and the files take the remote's
   * version (the hub's earlier commits not pushed yet are replayed on it when they can be); the save answers 409 with the
   * page's remote text and its version and the text that was sent, so nothing is lost and nothing merged silently.
   */
  private async conflicted(id: string, name: string, { start, change }: { start: string; change: GitChange }, theirs: string): Promise<HubError> {
    const dir = join(this.dataDir, name, GUIDES_DIR);
    const local = (args: string[]) => runGit(args, { cwd: dir, timeoutMs: this.opts.timeoutMs });
    const row = await this.row(id);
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
    await this.refreshed(name, row?.folder ?? null, before, head);
    const g = this.t.gitSources;
    await this.db.update(g).set({ head, updatedAt: now() }).where(eq(g.workspaceId, id)).catch(() => undefined);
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
  private async refreshed(name: string, folder: string | null, a: string, b: string): Promise<void> {
    if (a === b) return;
    const dir = join(this.dataDir, name, GUIDES_DIR);
    const files = (await runGit(["diff", "--name-only", "--no-renames", "-z", a, b, "--"], { cwd: dir })).split("\0").filter(Boolean);
    const pages = pagesIn(files, folder);
    if (pages.length) await this.hooks.pulled(name, pages).catch(() => undefined);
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

  /** For GuideStore: the attached source's docs folder, undefined for none (the whole guides folder). */
  private async docsFolder(ws: string): Promise<string | undefined> {
    const { workspaces: w, gitSources: g } = this.t;
    const [row] = await this.db.select({ state: g.state, folder: g.folder }).from(g).innerJoin(w, eq(w.id, g.workspaceId)).where(eq(w.name, ws));
    return row?.state === "attached" && row.folder ? row.folder : undefined;
  }

  private checkHost(host: string): Promise<void> {
    return checkGitHost(host, this.opts, this.guard);
  }

  /** The credential of a run; a token or key not in the request is the one stored (AC3: opened, never answered). */
  private async authOf(id: string, row: Row | undefined, input: Input, keepHosts: boolean): Promise<GitAuth> {
    if (input.credential === "none") return { kind: "none" };
    if (input.credential === "token") {
      if (input.token) return { kind: "token", token: input.token };
      if (row?.token) return { kind: "token", token: this.secrets.openSource(id, "token", row.token, row.keyId) };
      throw new HubError(400, "token is required");
    }
    if (!row?.privateKey) throw new HubError(400, "generate a deploy key first and add its public half to the repository");
    const knownHosts = join(this.dataDir, STATE_DIR, id, "known_hosts");
    if (keepHosts) await mkdir(dirname(knownHosts), { recursive: true });
    return { kind: "ssh", privateKey: this.secrets.openSource(id, "ssh", row.privateKey, row.keyId), knownHosts, keepHosts };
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

  /** The pages in the guides folder now, with their versions, and how many other files it holds. */
  private async held(ws: string, guides: string): Promise<{ pages: { path: string; version: string }[]; files: number }> {
    const pages: { path: string; version: string }[] = [];
    for (const p of pagesOf(await this.guides.tree(ws))) pages.push({ path: p.path, version: (await this.guides.get(ws, p.path)).version });
    return { pages, files: Math.max(0, (await countFiles(guides)) - pages.length) };
  }

  private async workspace(ws: unknown): Promise<{ id: string; name: string }> {
    const name = checkName("workspace", ws);
    const [row] = await this.db.select({ id: this.t.workspaces.id }).from(this.t.workspaces).where(eq(this.t.workspaces.name, name));
    if (!row) throw new HubError(404, `no workspace ${name}`);
    return { id: row.id, name };
  }

  private async row(id: string): Promise<Row | undefined> {
    const [row] = await this.db.select().from(this.t.gitSources).where(eq(this.t.gitSources.workspaceId, id));
    return row;
  }
}
