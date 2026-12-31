// US-H11.8 — the repository acme/specs on a fake forge (fake-forge.ts): one bare git repository, served over git's
// static-file protocol, with the parts of GitHub's or GitLab's REST API that read, commit to and approve a pull request.
// Commits are real ones, so a test asks git what was written. As on the forges, a commit is its token's account's.
import { execFile } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import type { ForgeKind } from "../../src/forge";
import type { Account, FakeForge } from "./fake-forge";

/** The repository's own token: it reads, and writes nothing. */
export const REPO_TOKEN = "repo-token-0123456789";
/** What the forge says when it refuses an approval. GitLab's is the status of a token it no longer takes, too. */
export const REFUSAL: Record<ForgeKind, string> = { github: "Review Can not approve your own pull request", gitlab: "401 Unauthorized" };
export const PROTECTED = "Cannot update this protected ref";

export interface Pull {
  number: number; source: string; author: string; state: "open" | "closed" | "merged"; fork: boolean;
  approvals: { login: string; commit: string }[];
}
type Files = Record<string, string>;
interface Reply { status: number; body: unknown }
const reply = (status: number, body: unknown): Reply => ({ status, body });
const notFound = reply(404, { message: "Not Found" });

export const emailOf = (a: Account): string => `${a.id}+${a.login}@users.noreply.example.test`;

export class FakeRepo {
  readonly pulls = new Map<number, Pull>();
  /** Who may not push to a source branch: for their role in the repository, or by a rule of the branch. */
  readonly denied = new Map<string, "role" | "branch">();
  /** Approvals are refused with REFUSAL. */
  refuse = false;
  /** How many approvals GitLab answers before the merge request has the branch's new commit. */
  lag = 0;
  /** Runs once, after the hub read the pull request and before the forge moves the branch for it. */
  slip?: () => Promise<unknown>;
  private readonly bare: string;
  private readonly work: string;

  constructor(private readonly forge: FakeForge, root: string) {
    this.bare = join(root, `${forge.kind}.git`);
    this.work = join(root, `${forge.kind}-work`);
  }

  get url(): string {
    return `${this.forge.url}/acme/specs.git`;
  }

  async init(files: Files): Promise<void> {
    await mkdir(this.work, { recursive: true });
    await this.git(["init", "-q", "--bare", "-b", "main", this.bare], { cwd: this.work });
    await this.git(["init", "-q", "-b", "main"], { cwd: this.work });
    await this.publish(await this.commit(undefined, files), "refs/heads/main");
    this.forge.more = (req, res, body) => this.answer(req, res, body);
  }

  /** The settings of a new test; the pull requests stay. */
  reset(): void {
    this.denied.clear();
    this.refuse = false;
    this.lag = 0;
    this.slip = undefined;
  }

  /** A pull request into main whose branch has one commit with `files`; a fork's is only under the forge's own ref. */
  async open(number: number, files: Files, patch: Partial<Pull> = {}): Promise<Pull> {
    const p: Pull = { number, source: `spec/a-${number}`, author: "ana", state: "open", fork: false, approvals: [], ...patch };
    this.pulls.set(number, p);
    await this.publish(await this.commit("main", files), ...this.refsOf(p));
    return p;
  }

  /** Somebody else pushes `files` to its branch: the new commit. */
  async push(p: Pull, files: Files): Promise<string> {
    const sha = await this.commit(await this.head(p), files);
    await this.publish(sha, ...this.refsOf(p));
    return sha;
  }

  head(p: Pull): Promise<string> {
    return this.read(["rev-parse", `refs/pull/${p.number}/head`]);
  }

  /** git's output in the repository, without its last line end. */
  async read(args: string[]): Promise<string> {
    return (await this.git(args)).replace(/\n$/, "");
  }

  /** The exact text of a file. */
  text(commit: string, path: string): Promise<string> {
    return this.git(["show", `${commit}:${path}`]);
  }

  private refsOf(p: Pull): string[] {
    return [`refs/pull/${p.number}/head`, `refs/merge-requests/${p.number}/head`, ...(p.fork ? [] : [`refs/heads/${p.source}`])];
  }

  private git(args: string[], o: { cwd?: string; input?: string | Buffer; env?: Record<string, string> } = {}): Promise<string> {
    const who = { name: "Specs", email: "specs@example.test" };
    const env = {
      ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: who.name, GIT_AUTHOR_EMAIL: who.email, GIT_COMMITTER_NAME: who.name, GIT_COMMITTER_EMAIL: who.email, ...o.env,
    };
    return new Promise((resolve, reject) => {
      const child = execFile("git", args, { cwd: o.cwd ?? this.bare, env }, (e, out) => (e ? reject(e) : resolve(out)));
      // Most git commands never read stdin: one that exits first makes this write fail with EPIPE. The exit code decides.
      child.stdin!.on("error", () => {});
      child.stdin!.end(o.input ?? "");
    });
  }

  private async commit(from: string | undefined, files: Files): Promise<string> {
    const at = { cwd: this.work };
    if (from) {
      await this.git(["fetch", "-q", this.bare, "+refs/*:refs/served/*"], at);
      await this.git(["checkout", "-q", "--detach", from === "main" ? "refs/served/heads/main" : from], at);
    }
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(this.work, path)), { recursive: true });
      await writeFile(join(this.work, path), text);
    }
    await this.git(["add", "-A"], at);
    await this.git(["commit", "-q", "-m", "specs"], at);
    return (await this.git(["rev-parse", "HEAD"], at)).trim();
  }

  private async publish(sha: string, ...refs: string[]): Promise<void> {
    await this.git(["push", "-q", this.bare, ...refs.map((ref) => `+${sha}:${ref}`)], { cwd: this.work });
    await this.git(["update-server-info"]);
  }

  /** Moves a branch of the bare repository, with the refs of the pull requests from it. */
  private async move(branch: string, sha: string): Promise<void> {
    const from = [...this.pulls.values()].filter((p) => p.source === branch && !p.fork);
    for (const ref of new Set([`refs/heads/${branch}`, ...from.flatMap((p) => this.refsOf(p))])) await this.git(["update-ref", ref, sha]);
    await this.git(["update-server-info"]);
  }

  private async slipIn(): Promise<void> {
    const slip = this.slip;
    this.slip = undefined;
    await slip?.();
  }

  /** `base` (nothing without it) with some files replaced; each keeps its mode. */
  private async tree(base: string | undefined, files: { path: string; mode?: string; content: string | Buffer }[]): Promise<string> {
    const index = join(this.work, ".git", "api-index");
    await rm(index, { force: true });
    const env = { GIT_INDEX_FILE: index };
    if (base) await this.git(["read-tree", base], { env });
    for (const f of files) {
      const old = base ? (await this.git(["ls-tree", base, "--", f.path])).split(" ")[0] : "";
      const blob = (await this.git(["hash-object", "-w", "--stdin"], { input: f.content })).trim();
      await this.git(["update-index", "--add", "--cacheinfo", `${f.mode ?? (old || "100644")},${blob},${f.path}`], { env });
    }
    return (await this.git(["write-tree"], { env })).trim();
  }

  private async commitTree(tree: string, parents: string[], message: string, who: Account, author?: { name?: string; email?: string }): Promise<string> {
    const name = who.name ?? who.login;
    return (await this.git(["commit-tree", tree, ...parents.flatMap((p) => ["-p", p]), "-F", "-"], {
      input: message,
      env: { GIT_AUTHOR_NAME: author?.name ?? name, GIT_AUTHOR_EMAIL: author?.email ?? emailOf(who), GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: emailOf(who) },
    })).trim();
  }

  private async answer(req: IncomingMessage, res: ServerResponse, body: string): Promise<boolean> {
    const base = new URL(this.forge.url).pathname.replace(/\/$/, "");
    const path = (req.url ?? "/").split("?")[0]!.slice(base.length);
    if (path.startsWith("/acme/specs.git/")) {
      const bytes = await readFile(join(this.bare, path.slice("/acme/specs.git/".length))).catch(() => undefined);
      res.writeHead(bytes ? 200 : 404);
      res.end(bytes);
      return true;
    }
    const api = this.forge.kind === "github" ? "/api/v3/repos/acme/specs" : "/api/v4/projects/acme%2Fspecs";
    if (path !== api && !path.startsWith(`${api}/`)) return false;
    const who = this.forge.sender(req);
    const json = (r: Reply) => {
      res.writeHead(r.status, { "content-type": "application/json" });
      res.end(JSON.stringify(r.body));
    };
    if (!who && req.headers.authorization !== `Bearer ${REPO_TOKEN}`) json(reply(401, { message: "Bad credentials" }));
    else if (req.method !== "GET" && !who) json(notFound);
    else {
      const rest = path.slice(api.length + 1).split("/").map(decodeURIComponent);
      const sent = body ? (JSON.parse(body) as Record<string, any>) : {};
      json(await (this.forge.kind === "github" ? this.github(req.method!, rest, sent, who) : this.gitlab(req.method!, rest, sent, who)));
    }
    return true;
  }

  private async github(method: string, [area, ...rest]: string[], sent: Record<string, any>, who?: Account): Promise<Reply> {
    const denied = who && this.denied.get(who.login);
    if (method === "GET" && !area) {
      return reply(200, { full_name: "acme/specs", permissions: { admin: false, maintain: false, push: !!who && denied !== "role", triage: true, pull: true } });
    }
    if (area === "pulls") {
      const p = this.pulls.get(Number(rest[0]));
      if (!p) return notFound;
      if (method === "GET" && rest.length === 1) {
        return reply(200, {
          number: p.number, title: `Change ${p.number}`, state: p.state === "open" ? "open" : "closed", merged: p.state === "merged", user: { login: p.author },
          head: { ref: p.source, sha: await this.head(p), repo: { full_name: p.fork ? "ana/specs" : "acme/specs" } }, base: { ref: "main", repo: { full_name: "acme/specs" } },
        });
      }
      if (rest[1] !== "reviews") return notFound;
      if (method === "GET") return reply(200, p.approvals.map((a) => ({ user: { login: a.login }, state: "APPROVED", commit_id: a.commit })));
      if (sent.event !== "APPROVE") return reply(422, { message: "Unprocessable Entity" });
      if (this.refuse || p.author === who!.login) return reply(422, { message: "Unprocessable Entity", errors: [REFUSAL.github] });
      p.approvals.push({ login: who!.login, commit: String(sent.commit_id) });
      return reply(200, { id: 1, state: "APPROVED", commit_id: sent.commit_id });
    }
    if (area !== "git" || (method !== "GET" && denied === "role")) return notFound;
    const [what, ...name] = rest;
    if (method === "GET" && what === "commits") return reply(200, { sha: name[0], tree: { sha: await this.read(["rev-parse", `${name[0]}^{tree}`]) } });
    if (method === "POST" && what === "trees") {
      const sha = await this.tree(sent.base_tree, sent.tree);
      return reply(201, { sha });
    }
    if (method === "POST" && what === "commits") return reply(201, { sha: await this.commitTree(sent.tree, sent.parents, sent.message, who!, sent.author) });
    if (method === "PATCH" && what === "refs" && name[0] === "heads") {
      await this.slipIn();
      if (denied) return reply(422, { message: `Repository rule violations found\n\n${PROTECTED}` });
      const branch = name.slice(1).join("/");
      const forward = await this.git(["merge-base", "--is-ancestor", `refs/heads/${branch}`, sent.sha]).then(() => true, () => false);
      if (!forward && !sent.force) return reply(422, { message: "Update is not a fast forward" });
      await this.move(branch, sent.sha);
      return reply(200, { ref: `refs/heads/${branch}`, object: { type: "commit", sha: sent.sha } });
    }
    return notFound;
  }

  private async gitlab(method: string, [area, ...rest]: string[], sent: Record<string, any>, who?: Account): Promise<Reply> {
    const denied = who && this.denied.get(who.login);
    if (method === "GET" && !area) {
      return reply(200, { id: 1, path_with_namespace: "acme/specs", permissions: { project_access: { access_level: denied === "role" ? 20 : 30 }, group_access: null } });
    }
    if (area === "merge_requests") {
      const p = this.pulls.get(Number(rest[0]));
      if (!p) return notFound;
      const sha = await this.head(p);
      if (method === "GET" && rest.length === 1) {
        return reply(200, {
          iid: p.number, title: `Change ${p.number}`, state: p.state === "open" ? "opened" : p.state, author: { username: p.author },
          source_branch: p.source, target_branch: "main", sha, source_project_id: p.fork ? 2 : 1, target_project_id: 1, detailed_merge_status: "mergeable",
        });
      }
      if (method === "GET" && rest[1] === "approvals") return reply(200, { approved: true, approved_by: p.approvals.map((a) => ({ user: { username: a.login } })) });
      if (method !== "POST" || rest[1] !== "approve") return notFound;
      if (this.refuse) return reply(401, { message: REFUSAL.gitlab });
      if (this.lag-- > 0 || (sent.sha !== undefined && sent.sha !== sha)) return reply(409, { message: "SHA does not match HEAD of source branch" });
      p.approvals.push({ login: who!.login, commit: sha });
      return reply(201, { approved: true });
    }
    if (area !== "repository") return notFound;
    if (method === "GET" && rest[0] === "branches") {
      return reply(200, { name: rest[1], can_push: !!who && !denied, protected: denied === "branch", commit: { id: await this.read(["rev-parse", `refs/heads/${rest[1]}`]) } });
    }
    if (method === "POST" && rest[0] === "commits") {
      if (denied) return reply(403, { message: "You are not allowed to push into this branch" });
      await this.slipIn();
      const parent = await this.read(["rev-parse", `refs/heads/${sent.branch}`]);
      const files: { path: string; content: Buffer }[] = [];
      for (const a of sent.actions) {
        if (a.action !== "update") return reply(400, { message: `unexpected action ${a.action}` });
        const last = await this.read(["log", "-1", "--format=%H", parent, "--", a.file_path]);
        if (a.last_commit_id !== undefined && a.last_commit_id !== last) return reply(400, { message: "The file has changed since you started editing it." });
        files.push({ path: a.file_path, content: Buffer.from(a.content, a.encoding === "base64" ? "base64" : "utf8") });
      }
      const id = await this.commitTree(await this.tree(parent, files), [parent], sent.commit_message, who!, { name: sent.author_name, email: sent.author_email });
      await this.move(sent.branch, id);
      return reply(201, { id, parent_ids: [parent] });
    }
    return notFound;
  }
}
