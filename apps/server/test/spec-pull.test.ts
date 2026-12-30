// US-H11.6 — what a pull request changes in the specs (API-SPECPULL-GET) through the hub's HTTP API, against a fake GitHub and
// a fake GitLab: HTTPS servers (a self-signed certificate the hub is told to trust) that serve one bare repo under every name
// (git's static-file protocol) and answer the forge's REST API. AC1–AC4, AC6, and a pull request from a fork, whose commits
// are only under the forge's own ref. Who may call it: roles.test.ts.
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { startHub, type Hub, type Send } from "./hub";

const run = promisify(execFile);
const TOKEN = "forge-token-0123456789";
const GIT_ENV = {
  ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Specs", GIT_AUTHOR_EMAIL: "specs@example.test", GIT_COMMITTER_NAME: "Specs", GIT_COMMITTER_EMAIL: "specs@example.test",
};

type Kind = "github" | "gitlab";
const KINDS: Kind[] = ["github", "gitlab"];
type Mark = "added" | "changed" | "removed";
/** A pull request on the fake forge. */
interface Pull { number: number; title: string; author: string; source: string; target: string; head: string; approvedBy: string[]; fork?: boolean }

/** API-SPECPULL-GET's answer; a change of null: the same at the merge base. */
interface Criterion { id: string; text: string; done: boolean; change: Mark | "ticked" | "unticked" | null; before: string | null }
interface StoryChange { id: string; title: string; path: string; status: string; change: Mark | null; body: string; ac: Criterion[] }
interface SpecChange { path: string; id: string; title: string; status: string; change: Mark; body: string; stories: StoryChange[] }
interface PullView {
  forge: Kind; url: string; number: number; title: string; author: string; source: string; target: string;
  commit: string; approvers: string[]; specs: SpecChange[];
  /** The files under specs/, and how many others the pull request changes. */
  files: { path: string; diff: string }[]; outside: number;
}

const specText = (id: string, title: string, text = `About ${title}.`): string => `---\nid: ${id}\ntitle: ${title}\nstatus: draft\n---\n# ${id} — ${title}\n\n${text}\n`;
const storyText = (id: string, title: string, criteria: string[]): string =>
  `---\nid: ${id}\ntitle: ${title}\nstatus: todo\n---\n# ${id} — ${title}\n\n## Acceptance criteria\n\n${criteria.map((c) => `- ${c}\n`).join("")}`;

const ONE = "specs/A1-alpha/US-A1.1-one.md";
/** The repository where the branches part: the merge base. */
const BASE_FILES: Record<string, string> = {
  "specs/A1-alpha/spec.md": specText("A1", "Alpha"),
  [ONE]: storyText("US-A1.1", "One", [
    "[ ] **AC1** It stays.", "[ ] **AC2** It has the old words.", "[ ] **AC3** It gets its tick.", "[x] **AC4** It loses its tick.",
    "[ ] **AC5** It goes.", "[ ] **AC7** It is old and open.",
  ]),
  "specs/A1-alpha/US-A1.2-two.md": storyText("US-A1.2", "Two", ["[ ] **AC1** It goes with its story."]),
  "specs/A1-alpha/US-A1.4-four.md": storyText("US-A1.4", "Four", ["[ ] **AC1** It is the same."]),
  "specs/B2-beta/spec.md": specText("B2", "Beta"),
  "specs/C3-gamma/spec.md": specText("C3", "Gamma"),
  "specs/F6-zeta/spec.md": specText("F6", "Zeta"),
  "specs/F6-zeta/design.md": "# Design\n\nOne table.\n",
  "specs/README.md": "# Specs\n\nOld rules.\n",
  "src/app.ts": "console.log('app one');\n",
  "docs/notes.md": "Notes one.\n",
};
/** What the branch spec/a does to it; null: deleted. */
const PULL_FILES: Record<string, string | null> = {
  "specs/A1-alpha/spec.md": specText("A1", "Alpha", "About Alpha, now in **two** steps."),
  [ONE]: storyText("US-A1.1", "One", [
    "[ ] **AC1** It stays.", "[ ] **AC2** It has the new words.", "[x] **AC3** It gets its tick.", "[ ] **AC4** It loses its tick.",
    "[ ] **AC6** It is new.", "[x] **AC7** It is new and ticked.",
  ]),
  "specs/A1-alpha/US-A1.2-two.md": null,
  "specs/A1-alpha/US-A1.3-three.md": storyText("US-A1.3", "Three", ["[ ] **AC1** It comes with its story."]),
  "specs/C3-gamma/spec.md": null,
  "specs/E5-epsilon/spec.md": specText("E5", "Epsilon"),
  "specs/E5-epsilon/US-E5.1-first.md": storyText("US-E5.1", "First", ["[ ] **AC1** It comes with its spec."]),
  "specs/F6-zeta/design.md": "# Design\n\nTwo tables.\n",
  "specs/README.md": "# Specs\n\nNew rules.\n",
  "src/app.ts": "console.log('app two');\n",
  "docs/notes.md": "Notes two.\n",
};

let root = "";
let work = "";
let bare = "";
let caFile = "";
let hub: Hub;
const servers = {} as Record<Kind, Server>;
const bases = {} as Record<Kind, string>;
/** The last commits: where the branches part, main, spec/a, and the fork's branch. */
const commits = { base: "", main: "", spec: "", fork: "" };
/** The pull requests of every repository, by number. */
const pulls = new Map<number, Pull>();
let mode: "ok" | "error" = "ok";
/** The API paths asked. */
let calls: string[] = [];

const admin: Send = (o) => hub.app.inject(o);
const git = async (args: string[], cwd = work): Promise<string> => (await run("git", args, { cwd, env: GIT_ENV })).stdout.trim();

/** Writes `files` (null: deletes one) on top of commit `from`, on a branch of the work tree alone: the new commit. */
async function commit(from: string | undefined, files: Record<string, string | null>): Promise<string> {
  if (from) await git(["checkout", "-q", "--detach", from]);
  for (const [path, text] of Object.entries(files)) {
    const file = join(work, path);
    await mkdir(dirname(file), { recursive: true });
    if (text === null) await rm(file);
    else await writeFile(file, text);
  }
  await git(["add", "-A"]);
  await git(["commit", "-q", "-m", "specs"]);
  return git(["rev-parse", "HEAD"]);
}

/** Points refs of the served repository at a commit. */
async function publish(sha: string, ...refs: string[]): Promise<void> {
  await git(["push", "-q", bare, ...refs.map((ref) => `+${sha}:${ref}`)]);
  await git(["update-server-info"], bare);
}

/** Opens a pull request: its commit is under the forge's own ref and, unless it is a fork's, on its branch. */
async function openPull(number: number, source: string, head: string, patch: Partial<Pull> = {}): Promise<void> {
  const p: Pull = { number, title: `Change ${number}`, author: "ana", source, target: "main", head, approvedBy: [], ...patch };
  pulls.set(number, p);
  await publish(head, `refs/pull/${number}/head`, `refs/merge-requests/${number}/head`, ...(p.fork ? [] : [`refs/heads/${source}`]));
}

/** GitHub's answer to a path under /repos/<owner>/<repository>/pulls. */
function github(name: string, n?: string, what?: string): unknown {
  const full = (p: Pull) => ({
    number: p.number, title: p.title, state: "open", draft: false, user: { login: p.author }, html_url: `${bases.github}/acme/${name}/pull/${p.number}`,
    head: { ref: p.source, sha: p.head, repo: { full_name: p.fork ? `ana/${name}` : `acme/${name}` } },
    base: { ref: p.target, sha: commits.main, repo: { full_name: `acme/${name}` } },
  });
  if (n === undefined) return [...pulls.values()].map(full);
  const p = pulls.get(Number(n));
  if (!p) return undefined;
  if (what === undefined) return full(p);
  if (what === "files") return [{ filename: ONE, status: "modified" }];
  const review = (login: string, state: string) => ({ user: { login }, state });
  // A comment after the approval doesn't take it back; a dismissal does.
  if (what === "reviews") return [review("zoe", "DISMISSED"), ...p.approvedBy.flatMap((login) => [review(login, "CHANGES_REQUESTED"), review(login, "APPROVED"), review(login, "COMMENTED")])];
  return undefined;
}

/** GitLab's answer to a path under /projects/<id>/merge_requests. */
function gitlab(name: string, n?: string, what?: string): unknown {
  const full = (p: Pull) => ({
    iid: p.number, id: 9000 + p.number, title: p.title, state: "opened", author: { username: p.author, name: "Full Name" },
    source_branch: p.source, target_branch: p.target, sha: p.head, web_url: `${bases.gitlab}/acme/${name}/-/merge_requests/${p.number}`,
    source_project_id: p.fork ? 2 : 1, target_project_id: 1, detailed_merge_status: "mergeable",
    diff_refs: { base_sha: commits.base, start_sha: commits.main, head_sha: p.head },
  });
  if (n === undefined) return [...pulls.values()].map(full);
  const p = pulls.get(Number(n));
  if (!p) return undefined;
  if (what === undefined) return full(p);
  if (what === "diffs") return [{ old_path: ONE, new_path: ONE, diff: "" }];
  // With no approval required GitLab says approved: true before anybody approved.
  if (what === "approvals") return { approved: true, approvals_left: 0, approved_by: p.approvedBy.map((username) => ({ user: { username } })) };
  return undefined;
}

function api(kind: Kind, req: IncomingMessage, res: ServerResponse, url: URL): void {
  calls.push(url.pathname);
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(JSON.stringify(body));
  };
  if (mode === "error") return json(500, { message: "boom" });
  const onGitHub = kind === "github";
  const rest = url.pathname.split("/").slice(4);
  const name = (onGitHub ? rest.slice(0, 2).join("/") : decodeURIComponent(rest[0] ?? "")).replace("acme/", "");
  const [list, n, what] = rest.slice(onGitHub ? 2 : 1);
  const sent = String(req.headers.authorization ?? req.headers["private-token"] ?? "").replace(/^(Bearer|token) /, "");
  // A private repository is not found without its token, as on both forges.
  if (list !== (onGitHub ? "pulls" : "merge_requests") || (name.startsWith("private") && sent !== TOKEN)) return json(404, { message: "Not Found" });
  const body = (onGitHub ? github : gitlab)(name, n, what);
  if (body === undefined) return json(404, { message: "Not Found" });
  if (!Array.isArray(body)) return json(200, body);
  // Two items a page.
  const page = Number(url.searchParams.get("page") ?? "1");
  const next = new URL(url);
  next.searchParams.set("page", String(page + 1));
  json(200, body.slice((page - 1) * 2, page * 2), body.length > page * 2 ? { link: `<${next.href}>; rel="next"` } : {});
}

/** The fake forge: its API under /api/, and the bare repo as every /acme/<name>.git. */
const forgeServer = (kind: Kind, key: Buffer, cert: Buffer): Server =>
  createServer({ key, cert }, async (req, res) => {
    const url = new URL(req.url ?? "/", `https://${req.headers.host}`);
    if (url.pathname.startsWith("/api/")) return api(kind, req, res, url);
    const basic = Buffer.from((req.headers.authorization ?? "").replace("Basic ", ""), "base64").toString();
    if (url.pathname.startsWith("/acme/private") && !basic.endsWith(`:${TOKEN}`)) {
      res.writeHead(401, { "www-authenticate": 'Basic realm="specs"' });
      res.end();
      return;
    }
    const bytes = await readFile(join(bare, url.pathname.split(".git/")[1] ?? "none")).catch(() => undefined);
    res.writeHead(bytes ? 200 : 404);
    res.end(bytes);
  });

/** Attaches the fake forge's repository `name` to a workspace of its own: its path in the hub's API. */
async function attach(kind: Kind, name: string, token?: string): Promise<string> {
  const ws = `${kind}-${name}`;
  const made = await admin({ method: "POST", url: "/api/workspaces", payload: { name: ws } });
  expect(made.statusCode, made.body).toBe(201);
  const res = await admin({
    method: "POST", url: `/api/workspaces/${ws}/spec-repos`,
    payload: { url: `${bases[kind]}/acme/${name}.git`, credential: token ? "token" : "none", ...(token ? { token } : {}) },
  });
  expect(res.statusCode, res.body).toBe(201);
  return `/api/workspaces/${ws}/spec-repos/${res.json().id}`;
}

const get = (repo: string, number: number | string, query = "") => admin({ method: "GET", url: `${repo}/pulls/${number}${query}` });
async function view(repo: string, number: number): Promise<PullView> {
  const res = await get(repo, number);
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
}
const changesOf = (v: PullView) => v.specs.map((s) => [s.path, s.change]);
const marksOf = (s: StoryChange) => Object.fromEntries(s.ac.map((a) => [a.id, a.change]));
function storyOf(v: PullView, id: string): StoryChange {
  const found = v.specs.flatMap((s) => s.stories).filter((s) => s.id === id);
  expect(found, id).toHaveLength(1);
  return found[0]!;
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "beepost-hub-spec-pull-"));
  work = join(root, "work");
  bare = join(root, "bare.git");
  await mkdir(work);
  await git(["init", "-q", "-b", "main"]);
  commits.base = await commit(undefined, BASE_FILES);
  commits.spec = await commit(commits.base, PULL_FILES);
  commits.fork = await commit(commits.base, { "specs/G7-eta/spec.md": specText("G7", "Eta") });
  // main went on after the branches parted: no pull request made these changes.
  commits.main = await commit(commits.base, { "specs/B2-beta/spec.md": specText("B2", "Beta, later"), "specs/D4-delta/spec.md": specText("D4", "Delta") });
  await git(["init", "-q", "--bare", "-b", "main", bare]);
  await publish(commits.main, "refs/heads/main");
  await openPull(12, "spec/a", commits.spec, { title: "Approve <b>refunds</b>", author: "bao", approvedBy: ["bo", "cy"] });
  await openPull(13, "other", commits.spec);
  // The fork's branch has the name of one of the repository's own.
  await openPull(7, "main", commits.fork, { fork: true });

  const key = join(root, "tls.key");
  caFile = join(root, "tls.crt");
  await run("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1,DNS:localhost",
    "-keyout", key, "-out", caFile, "-days", "1",
  ]);
  for (const kind of KINDS) {
    const server = forgeServer(kind, await readFile(key), await readFile(caFile));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    servers[kind] = server;
    bases[kind] = `https://${kind === "github" ? "127.0.0.1" : "localhost"}:${(server.address() as AddressInfo).port}`;
  }
  // No scheduled fetch: what is newer than the attach is read only if opening the pull request fetches it.
  hub = await startHub(undefined, { git: { allowPrivate: true, caFile, pullInterval: 0 }, githubUrl: bases.github, gitlabUrl: bases.gitlab });
}, 60_000);

afterEach(() => {
  mode = "ok";
  calls = [];
});

afterAll(async () => {
  await hub?.close();
  for (const kind of KINDS) await new Promise<void>((resolve) => (servers[kind] ? servers[kind].close(() => resolve()) : resolve()));
  if (root) await rm(root, { recursive: true, force: true });
});

describe.each(KINDS)("US-H11.6 a pull request on %s", (kind) => {
  it("AC1: lists each changed spec at the source's last commit, marked against the merge base and not the target's last commit", async () => {
    const repo = await attach(kind, "changes");
    const res = await get(repo, 12);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-SPECPULL-GET");
    const v = res.json() as PullView;
    expect(v).toMatchObject({ number: 12, title: "Approve <b>refunds</b>", author: "bao", source: "spec/a", target: "main", commit: commits.spec });
    // Neither B2, changed on main since, nor D4, added there; F6 has only its design changed.
    expect(changesOf(v)).toEqual([
      ["specs/A1-alpha", "changed"], ["specs/C3-gamma", "removed"], ["specs/E5-epsilon", "added"], ["specs/F6-zeta", "changed"],
    ]);
    const [alpha, gamma, epsilon] = v.specs;
    expect(alpha).toMatchObject({ id: "A1", title: "Alpha", status: "draft" });
    expect(alpha!.body).toContain("now in **two** steps");
    expect(alpha!.body).not.toContain("status: draft");
    expect(gamma).toMatchObject({ id: "C3", title: "Gamma" });
    expect(epsilon!.stories.map((s) => [s.id, s.change])).toEqual([["US-E5.1", "added"]]);
    expect(alpha!.stories.map((s) => [s.id, s.change])).toEqual([["US-A1.1", "changed"], ["US-A1.2", "removed"], ["US-A1.3", "added"], ["US-A1.4", null]]);
    expect(marksOf(storyOf(v, "US-A1.1"))).toEqual({
      AC1: null, AC2: "changed", AC3: "ticked", AC4: "unticked", AC5: "removed", AC6: "added", AC7: "changed",
    });
    expect(marksOf(storyOf(v, "US-A1.2"))).toEqual({ AC1: "removed" });
    expect(marksOf(storyOf(v, "US-A1.3"))).toEqual({ AC1: "added" });
    expect(marksOf(storyOf(v, "US-A1.4"))).toEqual({ AC1: null });
  });

  it("AC1: reads a commit pushed after the hub's last fetch, of a private repository too; ?head=1 answers the commit alone", async () => {
    const number = kind === "github" ? 21 : 22;
    const source = `spec/live-${kind}`;
    await openPull(number, source, commits.spec);
    const repo = await attach(kind, "private-live", TOKEN);
    expect((await view(repo, number)).commit).toBe(commits.spec);
    const newer = await commit(commits.spec, { "specs/H8-theta/spec.md": specText("H8", "Theta") });
    await openPull(number, source, newer);

    const head = await get(repo, number, "?head=1");
    expect(head.statusCode, head.body).toBe(200);
    expect(head.json()).toEqual({ commit: newer });
    const res = await get(repo, number);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().commit).toBe(newer);
    expect(changesOf(res.json())).toContainEqual(["specs/H8-theta", "added"]);
    expect(res.body).not.toContain(TOKEN);
  });

  it("AC2: a reworded criterion has the old and the new text, ticked at the same time or not; a box alone has no old text", async () => {
    const story = storyOf(await view(await attach(kind, "criteria"), 12), "US-A1.1");
    const ac = (id: string) => story.ac.find((a) => a.id === id);
    expect(ac("AC2")).toMatchObject({ change: "changed", text: "It has the new words.", before: "It has the old words.", done: false });
    expect(ac("AC7")).toMatchObject({ change: "changed", text: "It is new and ticked.", before: "It is old and open.", done: true });
    expect(ac("AC3")).toMatchObject({ change: "ticked", text: "It gets its tick.", before: null, done: true });
    expect(ac("AC4")).toMatchObject({ change: "unticked", text: "It loses its tick.", before: null, done: false });
    expect(ac("AC5")).toMatchObject({ change: "removed", text: "It goes.", before: null });
  });

  it("AC3: has the raw diff of every file under specs/, and only the number of the others", async () => {
    const res = await get(await attach(kind, "diff"), 12);
    expect(res.statusCode, res.body).toBe(200);
    const { files, outside } = res.json() as PullView;
    expect(files.map((f) => f.path).sort()).toEqual(Object.keys(PULL_FILES).filter((p) => p.startsWith("specs/")).sort());
    const diffOf = (path: string) => files.find((f) => f.path === path)!.diff.split("\n");
    expect(diffOf(ONE)).toEqual(expect.arrayContaining(["-- [ ] **AC2** It has the old words.", "+- [ ] **AC2** It has the new words."]));
    expect(diffOf(ONE).some((l) => l.startsWith("@@ "))).toBe(true);
    expect(diffOf("specs/README.md")).toEqual(expect.arrayContaining(["-Old rules.", "+New rules."]));
    expect(diffOf("specs/C3-gamma/spec.md")).toContain("-About Gamma.");
    expect(diffOf("specs/E5-epsilon/spec.md")).toContain("+About Epsilon.");
    expect(outside).toBe(2);
    expect(res.body).not.toContain("app two");
    expect(res.body).not.toContain("Notes two");
  });

  it("AC4: has the commit being read, who approved on the forge, and the pull request's address there", async () => {
    const repo = await attach(kind, "approvals");
    const at = (n: number) => `${bases[kind]}/acme/approvals/${kind === "github" ? "pull" : "-/merge_requests"}/${n}`;
    const approved = await view(repo, 12);
    expect(approved).toMatchObject({ forge: kind, commit: commits.spec, url: at(12) });
    expect([...approved.approvers].sort()).toEqual(["bo", "cy"]);
    // A dismissed approval is none, nor is GitLab's approved: true when nobody approved.
    expect(await view(repo, 13)).toMatchObject({ url: at(13), approvers: [] });
  });

  it("AC6: one that matches no branch rule isn't in the list and still opens", async () => {
    const repo = await attach(kind, "no-match");
    const saved = await admin({ method: "PUT", url: `${repo}/rules`, payload: { rules: [{ source: "spec/*", target: "main" }] } });
    expect(saved.statusCode, saved.body).toBe(200);
    const list = await admin({ method: "GET", url: `${repo}/pulls` });
    expect(list.statusCode, list.body).toBe(200);
    const listed = list.json().pulls.map((p: { number: number }) => p.number);
    expect(listed).toContain(12);
    expect(listed).not.toContain(13);
    const v = await view(repo, 13);
    expect(v).toMatchObject({ number: 13, source: "other", commit: commits.spec });
    expect(changesOf(v)).toContainEqual(["specs/A1-alpha", "changed"]);
  });

  it("one from a fork is read at the fork's commit, not at the repository's branch of the same name", async () => {
    const v = await view(await attach(kind, "fork"), 7);
    expect(v).toMatchObject({ source: "main", target: "main", commit: commits.fork, outside: 0 });
    expect(changesOf(v)).toEqual([["specs/G7-eta", "added"]]);
    expect(v.files.map((f) => f.path)).toEqual(["specs/G7-eta/spec.md"]);
  });

  it("an unknown number answers 404, and the forge isn't asked about what is no number", async () => {
    const repo = await attach(kind, "unknown");
    const missing = await get(repo, 999);
    expect(missing.statusCode, missing.body).toBe(404);
    expect(missing.headers["x-api-id"]).toBe("API-SPECPULL-GET");
    calls = [];
    for (const bad of ["0", "-1", "1.5", "12x", "12%2F..%2F13"]) {
      const res = await get(repo, bad);
      expect(res.statusCode, `${bad} ${res.body}`).toBe(404);
      expect(res.headers["x-api-id"], bad).toBe("API-SPECPULL-GET");
    }
    expect(calls).toEqual([]);
  });

  it("a forge that fails answers 502 and a repository with a deploy key 409, each with its reason", async () => {
    const repo = await attach(kind, "failing");
    mode = "error";
    const failed = await get(repo, 12);
    expect(failed.statusCode, failed.body).toBe(502);
    expect(failed.json().error).toContain(kind === "github" ? "GitHub" : "GitLab");
    mode = "ok";
    const host = new URL(bases[kind]).hostname;
    await hub.app.store.database.exec(`UPDATE spec_repos SET credential = 'ssh', url = 'git@${host}:acme/failing.git' WHERE id = '${repo.split("/").at(-1)}'`);
    const keyed = await get(repo, 12);
    expect(keyed.statusCode, keyed.body).toBe(409);
    expect(keyed.json().error).toMatch(/token/i);
  });
});
