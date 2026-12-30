// US-H11.2: a workspace's spec repositories (SCR-MANAGE-SPECREPOS; API-SPECREPO-LIST, API-SPECREPO-KEY, API-SPECREPO-ADD,
// API-SPECREPO-REMOVE, API-SPECREPO-WEBHOOK-GET, API-SPECREPO-WEBHOOK). Each is a bare clone with every branch, read-only,
// in .spec-repos/<id>: apart from the workspace's folder and its H7 source (AC6). It is fetched on the schedule of
// HUB_GIT_PULL_INTERVAL and on a signed push (AC3), with H7's git guards; its credential and webhook secret are sealed by
// SecretService. The git work of a repository runs one job at a time.
import { randomUUID } from "node:crypto";
import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { and, eq, isNull, ne } from "drizzle-orm";
import { NetGuard } from "@beepost-hub/runner";
import type { GitRunner } from "@beepost-hub/specs";
import { DEFAULT_GIT_MAX_MB, DEFAULT_GIT_PULL_INTERVAL } from "../config";
import type { Database, Tables } from "../db";
import { GitQueue } from "../git/queue";
import { dirBytes, newDeployKey, runGit, tooBig, type GitAuth } from "../git/run";
import {
  checkGitHost, newSecret, otherEvent, remoteInputOf, remoteOf, signedBy,
  type CredentialKind, type GitOptions, type HookHeaders, type WebhookAnswer,
} from "../git/source";
import type { SecretService } from "../secrets/service";
import { HubError } from "../storage/errors";
import { exists } from "../storage/files";
import { checkName } from "../storage/paths";

/** Per repository id: its clone, and `<id>.known_hosts` with a deploy key. */
const CLONES = ".spec-repos";
const KNOWN_HOSTS = ".known_hosts";
const MB = 1024 * 1024;

type Row = Tables["specRepos"]["$inferSelect"];

/** AC2 (API-SPECREPO-LIST): never a token, a private key or the webhook secret. */
export interface SpecRepoView {
  id: string;
  url: string;
  credential: CredentialKind;
  /** The deploy key's public half, with an ssh credential. */
  publicKey: string | null;
  defaultBranch: string | null;
  /** The default branch's commit and the time, both of the last fetch that worked (AC4). */
  head: string | null;
  lastFetchAt: string | null;
  lastError: string | null;
  addedAt: string;
  addedBy: string | null;
}

const now = () => new Date().toISOString();
const notFound = () => new HubError(404, "no such spec repository in this workspace");
const viewOf = (r: Row): SpecRepoView => ({
  id: r.id,
  url: r.url,
  credential: r.credential as CredentialKind,
  publicKey: r.publicKey ?? null,
  defaultBranch: r.defaultBranch ?? null,
  head: r.head ?? null,
  lastFetchAt: r.lastFetchAt ?? null,
  lastError: r.lastError ?? null,
  addedAt: r.addedAt,
  addedBy: r.addedBy ?? null,
});

export class SpecRepos {
  /** `ws:<id>`: what adds to a workspace's list; `repo:<id>`: the git work of a repository. */
  private readonly queue = new GitQueue();
  private readonly guard = new NetGuard();
  private readonly root: string;
  private readonly maxMb: number;
  private timer: NodeJS.Timeout | undefined;
  /** The clones being made for a repository that has no row yet: sweep leaves them. */
  private readonly adding = new Set<string>();

  constructor(readonly database: Database, dataDir: string, readonly secrets: SecretService, readonly opts: GitOptions) {
    this.root = join(dataDir, CLONES);
    this.maxMb = opts.maxMb ?? DEFAULT_GIT_MAX_MB;
  }

  private get db() { return this.database.db; }
  private get t() { return this.database.t; }

  /** AC2 (API-SPECREPO-LIST): the repositories, oldest first; deployKey: the public half of a key no repository uses yet. */
  async list(ws: unknown): Promise<{ repos: SpecRepoView[]; deployKey: string | null }> {
    const rows = await this.rows((await this.workspace(ws)).id);
    return { repos: rows.filter((r) => r.url).map(viewOf), deployKey: rows.find((r) => !r.url)?.publicKey ?? null };
  }

  /** AC1 (API-SPECREPO-KEY): a new deploy key for the next repository, as a row with no URL yet; answers its public half. */
  async newKey(ws: unknown): Promise<{ publicKey: string }> {
    const { id: workspaceId, name } = await this.workspace(ws);
    return this.queue.run(`ws:${workspaceId}`, async () => {
      const { privateKey, publicKey } = await newDeployKey(`beepost-hub ${name} specs`);
      const waiting = (await this.rows(workspaceId)).find((r) => !r.url);
      const id = waiting?.id ?? randomUUID();
      const set = { privateKey: this.secrets.sealSource(id, "ssh", privateKey), keyId: this.secrets.cipher.keyId, publicKey };
      const s = this.t.specRepos;
      if (waiting) await this.db.update(s).set(set).where(eq(s.id, id));
      else await this.db.insert(s).values({ id, workspaceId, url: "", credential: "ssh", addedAt: now(), ...set });
      return { publicKey };
    });
  }

  /**
   * AC1 (API-SPECREPO-ADD): fetches every branch, then keeps the repository. The same URL twice answers 409; a repository
   * that can't be fetched answers git's error (413 over HUB_GIT_MAX_MB) and leaves nothing.
   */
  async add(ws: unknown, body: unknown, user: string): Promise<SpecRepoView> {
    const { id: workspaceId } = await this.workspace(ws);
    const input = remoteInputOf(body);
    await checkGitHost(input.host, this.opts, this.guard);
    return this.queue.run(`ws:${workspaceId}`, async () => {
      const rows = await this.rows(workspaceId);
      if (rows.some((r) => r.url === input.url)) throw new HubError(409, "this repository is already attached to the workspace");
      const key = input.credential === "ssh" ? rows.find((r) => !r.url) : undefined;
      if (input.credential === "ssh" && !key) throw new HubError(400, "generate a deploy key first and add its public half to the repository");
      if (input.credential === "token" && !input.token) throw new HubError(400, "token is required");
      const id = key?.id ?? randomUUID();
      this.adding.add(id);
      try {
        const auth = key ? this.authOf(key) : input.token && input.credential === "token" ? { kind: "token" as const, token: input.token } : { kind: "none" as const };
        const fetched = await this.sync(id, input.url, auth);
        const values = {
          url: input.url,
          credential: input.credential,
          token: auth.kind === "token" ? this.secrets.sealSource(id, "token", auth.token) : null,
          keyId: this.secrets.cipher.keyId,
          webhookSecret: this.secrets.sealSource(id, "webhook", newSecret()),
          ...fetched,
          lastFetchAt: now(),
          addedBy: user,
          addedAt: now(),
        };
        const s = this.t.specRepos;
        if (key) await this.db.update(s).set(values).where(eq(s.id, id));
        else await this.db.insert(s).values({ id, workspaceId, ...values });
        return viewOf((await this.row(id))!);
      } catch (e) {
        await this.dropClone(id);
        throw e;
      } finally {
        this.adding.delete(id);
      }
    });
  }

  /** US-H11.3: repository `id` for reading: its URL and default branch, and git run in its clone. */
  async reader(ws: unknown, id: string): Promise<{ url: string; defaultBranch: string; run: GitRunner }> {
    const { row } = await this.attached(ws, id);
    const cwd = join(this.root, id);
    // A restored database has no clones until the next fetch makes them again.
    if (!(await exists(cwd))) throw new HubError(503, "the hub has no copy of this repository yet: it is made by the next fetch");
    return { url: row.url, defaultBranch: row.defaultBranch ?? "", run: (args) => runGit(args, { cwd, timeoutMs: this.opts.timeoutMs }) };
  }

  /** US-H11.5: repository `id` for its forge's API: its URL and, with a token credential, the token as it was given. */
  async access(ws: unknown, id: string): Promise<{ url: string; credential: CredentialKind; token?: string }> {
    const { row } = await this.attached(ws, id);
    const auth = this.authOf(row);
    return { url: row.url, credential: row.credential as CredentialKind, ...(auth.kind === "token" ? { token: auth.token } : {}) };
  }

  /**
   * US-H11.6: fetches the branches and `ref`, a pull request's own ref on the forge, when the clone lacks one of the commits
   * `revs`; 503 when it still does. `ref` is not kept as a ref of the clone: a commit that git drops later is fetched again.
   */
  async ensure(ws: unknown, id: string, ref: string, revs: string[]): Promise<void> {
    await this.attached(ws, id);
    const cwd = join(this.root, id);
    const has = (rev: string) =>
      runGit(["rev-parse", "--verify", "--quiet", "--end-of-options", `${rev}^{commit}`], { cwd, timeoutMs: this.opts.timeoutMs }).then(() => true, () => false);
    const complete = async () => (await Promise.all(revs.map(has))).every(Boolean);
    if (await complete()) return;
    await this.queue.run(`repo:${id}`, async () => {
      // Another reader's fetch may have brought them.
      if (await complete()) return;
      const row = await this.row(id);
      if (!row) throw notFound();
      await this.refresh(row, [ref]);
    });
    if (!(await complete())) throw new HubError(503, "the hub doesn't find this pull request's commits: its branch has just moved, or its target branch is gone");
  }

  /** AC5 (API-SPECREPO-REMOVE): the row with its credential, then the clone; nothing is sent to the forge. */
  async remove(ws: unknown, id: string): Promise<void> {
    await this.attached(ws, id);
    await this.queue.run(`repo:${id}`, async () => {
      await this.db.delete(this.t.specRepos).where(eq(this.t.specRepos.id, id));
      await this.dropClone(id);
    });
  }

  /** AC3 (API-SPECREPO-WEBHOOK-GET, owner): the webhook's path and secret, to copy into the forge. */
  async webhookInfo(ws: unknown, id: string): Promise<{ path: string; secret: string }> {
    const { name, row } = await this.attached(ws, id);
    return { path: `/api/workspaces/${encodeURIComponent(name)}/spec-repos/${row.id}/webhook`, secret: this.secretOf(row) };
  }

  /**
   * AC3 (API-SPECREPO-WEBHOOK, public): a signed push to any branch queues a fetch and answers at once. A bad or missing
   * signature answers 401, as does an unknown repository (nothing tells them apart); another event is ignored.
   */
  async webhook(ws: unknown, id: string, headers: HookHeaders, body: Buffer): Promise<WebhookAnswer> {
    const found = await this.attached(ws, id).catch((e: unknown) => {
      if (e instanceof HubError && e.status === 404) return undefined;
      throw e;
    });
    if (!found || !signedBy(this.secretOf(found.row), headers, body)) {
      throw new HubError(401, "the webhook's signature is missing or doesn't match the repository's webhook secret");
    }
    const event = otherEvent(headers);
    if (event !== undefined) return { queued: false, reason: `a ${event} event: only pushes are fetched` };
    this.queueFetch(id);
    return { queued: true };
  }

  /** AC3: every HUB_GIT_PULL_INTERVAL seconds (default 300; 0: never) each repository queues a fetch. */
  start(): void {
    const every = this.opts.pullInterval ?? DEFAULT_GIT_PULL_INTERVAL;
    if (!(every > 0) || this.timer) return;
    this.timer = setInterval(() => void this.fetchAll().catch(() => undefined), every * 1000);
    this.timer.unref();
  }

  /** The hub is closing: no more scheduled fetches, and the git work in progress ends first. */
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.queue.idle();
  }

  /** Deletes the clones no row names: those of a workspace deleted for good, and what a crash left. */
  async sweep(): Promise<void> {
    const files = await readdir(this.root).catch(() => [] as string[]);
    // Read before the rows: a clone that is no longer in `adding` has its row by then, or is gone.
    const busy = new Set(this.adding);
    const kept = new Set((await this.db.select({ id: this.t.specRepos.id }).from(this.t.specRepos)).map((r) => r.id));
    const ids = new Set(files.map((f) => (f.endsWith(KNOWN_HOSTS) ? f.slice(0, -KNOWN_HOSTS.length) : f)));
    for (const id of ids) if (!busy.has(id) && !kept.has(id)) await this.queue.run(`repo:${id}`, () => this.dropClone(id));
  }

  /** The repositories of the workspaces not in the trash. */
  private async fetchAll(): Promise<void> {
    const { specRepos: s, workspaces: w } = this.t;
    const rows = await this.db.select({ id: s.id }).from(s).innerJoin(w, eq(w.id, s.workspaceId)).where(and(ne(s.url, ""), isNull(w.deletedAt)));
    for (const r of rows) this.queueFetch(r.id);
  }

  /** A fetch in the repository's queue; one already waiting there is joined. */
  private queueFetch(id: string): void {
    void this.queue.pull(`repo:${id}`, () => this.fetchNow(id)).catch(() => undefined);
  }

  /** AC4: a fetch that fails leaves its error (git's, with the credential masked by runGit) and the last commit and time. */
  private async fetchNow(id: string): Promise<void> {
    const row = await this.row(id);
    if (!row) return;
    try {
      await this.refresh(row);
    } catch (e) {
      const s = this.t.specRepos;
      const lastError = (e instanceof Error ? e.message : String(e)).slice(0, 1000);
      await this.db.update(s).set({ lastError }).where(eq(s.id, id));
    }
  }

  /** Fetches the branches, and `refs` too, and keeps the default branch, its commit and the time. */
  private async refresh(row: Row, refs: string[] = []): Promise<void> {
    // The host is checked again: what it resolves to may have changed since the attach.
    await checkGitHost(remoteOf(row.url).host, this.opts, this.guard);
    const fetched = await this.sync(row.id, row.url, this.authOf(row), refs);
    const s = this.t.specRepos;
    await this.db.update(s).set({ ...fetched, lastFetchAt: now(), lastError: null }).where(eq(s.id, row.id));
  }

  /**
   * Brings the bare clone to the remote's branches, those deleted there pruned, and answers the default branch and its
   * commit. `git init` leaves an existing clone as it is, and makes one that is missing (a restored database).
   */
  private async sync(id: string, url: string, auth: GitAuth, more: string[] = []): Promise<{ defaultBranch: string; head: string }> {
    const dir = join(this.root, id);
    const run = { auth, caFile: this.opts.caFile, timeoutMs: this.opts.timeoutMs };
    await mkdir(this.root, { recursive: true });
    const refs = await runGit(["ls-remote", "--symref", "--", url, "HEAD"], run);
    const defaultBranch = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(refs)?.[1];
    if (!defaultBranch) throw new HubError(422, "the remote names no default branch: push a first commit to it");
    await runGit(["init", "--bare", "--quiet", "--", dir]);
    // Clean-up stays inside the job: a detached one would still write while the clone is removed.
    await runGit(
      [
        "-c", "gc.autoDetach=false", "-c", "maintenance.autoDetach=false",
        "fetch", "--quiet", "--prune", "--no-tags", "--no-recurse-submodules", "--", url, "+refs/heads/*:refs/heads/*", ...more,
      ],
      { ...run, cwd: dir, watch: { dir, maxMb: this.maxMb } },
    );
    if ((await dirBytes(dir)) > this.maxMb * MB) throw tooBig(this.maxMb);
    const head = (await runGit(["rev-parse", "--verify", `refs/heads/${defaultBranch}^{commit}`], { cwd: dir })).trim();
    return { defaultBranch, head };
  }

  private async dropClone(id: string): Promise<void> {
    await rm(join(this.root, id), { recursive: true, force: true });
    await rm(join(this.root, `${id}${KNOWN_HOSTS}`), { force: true });
  }

  /** The stored credential, opened for a run. */
  private authOf(row: Row): GitAuth {
    if (row.credential === "token" && row.token) return { kind: "token", token: this.secrets.openSource(row.id, "token", row.token, row.keyId) };
    if (row.credential === "ssh" && row.privateKey) {
      return { kind: "ssh", privateKey: this.secrets.openSource(row.id, "ssh", row.privateKey, row.keyId), knownHosts: join(this.root, `${row.id}${KNOWN_HOSTS}`), keepHosts: true };
    }
    return { kind: "none" };
  }

  private secretOf(row: Row): string {
    return this.secrets.openSource(row.id, "webhook", row.webhookSecret ?? "", row.keyId);
  }

  private async workspace(ws: unknown): Promise<{ id: string; name: string }> {
    const name = checkName("workspace", ws);
    const [row] = await this.db.select({ id: this.t.workspaces.id }).from(this.t.workspaces).where(eq(this.t.workspaces.name, name));
    if (!row) throw new HubError(404, `no workspace ${name}`);
    return { id: row.id, name };
  }

  /** Repository `id` of workspace `ws`; 404 for another workspace's, or a key no repository uses yet. */
  private async attached(ws: unknown, id: string): Promise<{ name: string; row: Row }> {
    const { id: workspaceId, name } = await this.workspace(ws);
    const row = await this.row(id);
    if (!row?.url || row.workspaceId !== workspaceId) throw notFound();
    return { name, row };
  }

  private async rows(workspaceId: string): Promise<Row[]> {
    return this.db.select().from(this.t.specRepos).where(eq(this.t.specRepos.workspaceId, workspaceId)).orderBy(this.t.specRepos.addedAt);
  }

  private async row(id: string): Promise<Row | undefined> {
    const [row] = await this.db.select().from(this.t.specRepos).where(eq(this.t.specRepos.id, id));
    return row;
  }
}
