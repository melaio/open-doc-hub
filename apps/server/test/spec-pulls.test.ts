// US-H11.5 — a spec repository's open pull requests and branch rules through the hub's HTTP API, against a fake GitHub and a
// fake GitLab: HTTPS servers (a self-signed certificate the hub is told to trust) that serve one bare repo under every name
// (git's static-file protocol) and answer the forge's REST API, two items a page. AC1–AC4, AC6: API-SPECPULL-LIST; AC5:
// API-SPECRULE-LIST, API-SPECRULE-SET and API-SPECRULE-PREVIEW; AC7: another host, a deploy key, and a forge that fails.
// Who may call each: roles.test.ts.
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { configFromEnv } from "../src/config";
import { startHub, type Hub, type Send } from "./hub";

const run = promisify(execFile);
const TOKEN = "forge-token-0123456789";
const GIT_ENV = {
  ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Specs", GIT_AUTHOR_EMAIL: "specs@example.test", GIT_COMMITTER_NAME: "Specs", GIT_COMMITTER_EMAIL: "specs@example.test",
};
const SPEC = "---\nid: A1\ntitle: Alpha\nstatus: draft\n---\n# A1 — Alpha\n";
const ALPHA = "specs/A1-alpha/spec.md";

type Kind = "github" | "gitlab";
const KINDS: Kind[] = ["github", "gitlab"];
const LABEL: Record<Kind, string> = { github: "GitHub", gitlab: "GitLab" };
type Approval = "approved" | "changes_requested" | "pending";
interface Rule { source: string; target: string }
/** A pull request on the fake forge. */
interface Pull {
  number: number; title: string; author: string; source: string; target: string;
  /** The changed files; `from`: the name before a rename. */
  files: (string | { from: string; to: string })[];
  approval: Approval;
  closed?: boolean;
}
/** API-SPECPULL-LIST's row: specs: the changed folders and loose files under specs/. */
interface Row { number: number; title: string; author: string; source: string; target: string; specs: string[]; approval: Approval }
interface PullList { forge: Kind | null; unavailable: { why: "host" | "token"; message: string } | null; rules: Rule[]; pulls: Row[] }

let root = "";
let bare = "";
let caFile = "";
let hub: Hub;
const servers = {} as Record<Kind, Server>;
const bases = {} as Record<Kind, string>;
/** The pull requests by `<kind>/<repository>`. */
const pulls = new Map<string, Pull[]>();
/** What the forges' APIs do; `files`: only the changed files can't be read. */
let mode: "ok" | "gone" | "error" | "refuse" | "limited" | "files" = "ok";
/** The API paths asked. */
let calls: string[] = [];

const admin: Send = (o) => hub.app.inject(o);
const git = (args: string[], cwd?: string) => run("git", args, { cwd, env: GIT_ENV });
const pull = (number: number, source: string, target: string, patch: Partial<Pull> = {}): Pull =>
  ({ number, title: `Change ${number}`, author: "ana", source, target, files: [ALPHA], approval: "pending", ...patch });

/** GitHub's answer to a path under /repos/<owner>/<repository>/pulls. */
function github(all: Pull[], state: string | null, n?: string, what?: string): unknown[] | undefined {
  if (n === undefined) {
    return all.filter((p) => state === "all" || !p.closed).map((p) => ({
      number: p.number, title: p.title, state: p.closed ? "closed" : "open", draft: false, user: { login: p.author },
      head: { ref: p.source, sha: "1".repeat(40) }, base: { ref: p.target, sha: "2".repeat(40) },
    }));
  }
  const p = all.find((x) => x.number === Number(n));
  if (p && what === "files") {
    return p.files.map((f) => (typeof f === "string" ? { filename: f, status: "modified" } : { filename: f.to, previous_filename: f.from, status: "renamed" }));
  }
  const review = (login: string, s: string) => ({ user: { login }, state: s });
  const reviews: Record<Approval, unknown[]> = {
    // A comment after the approval doesn't take it back.
    approved: [review("bo", "CHANGES_REQUESTED"), review("bo", "APPROVED"), review("bo", "COMMENTED")],
    changes_requested: [review("bo", "APPROVED"), review("cy", "APPROVED"), review("bo", "CHANGES_REQUESTED")],
    // GitHub turns a dismissed approval's own state into DISMISSED.
    pending: [review("bo", "DISMISSED"), review("cy", "COMMENTED")],
  };
  return p && what === "reviews" ? reviews[p.approval] : undefined;
}

/** GitLab's answer to a path under /projects/<id>/merge_requests. */
function gitlab(all: Pull[], state: string | null, n?: string, what?: string): unknown {
  if (n === undefined) {
    return all.filter((p) => state !== "opened" || !p.closed).map((p) => ({
      iid: p.number, id: 9000 + p.number, title: p.title, state: p.closed ? "merged" : "opened", author: { username: p.author, name: "Full Name" },
      source_branch: p.source, target_branch: p.target, sha: "1".repeat(40),
      detailed_merge_status: p.approval === "changes_requested" ? "requested_changes" : "mergeable",
    }));
  }
  const p = all.find((x) => x.number === Number(n));
  if (p && what === "diffs") {
    return p.files.map((f) => (typeof f === "string" ? { old_path: f, new_path: f, diff: "" } : { old_path: f.from, new_path: f.to, renamed_file: true, diff: "" }));
  }
  // With no approval required GitLab says approved: true before anybody approved.
  if (p && what === "approvals") return { approved: true, approvals_left: 0, approved_by: p.approval === "approved" ? [{ user: { username: "bo" } }] : [] };
  return undefined;
}

function api(kind: Kind, req: IncomingMessage, res: ServerResponse, url: URL): void {
  calls.push(url.pathname);
  const sent = String(req.headers.authorization ?? req.headers["private-token"] ?? "");
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(JSON.stringify(body));
  };
  if (mode === "gone") return void req.socket.destroy();
  if (mode === "error") return json(500, { message: "boom" });
  // The forge repeats the credential it was sent.
  if (mode === "refuse") return json(401, { message: `Bad credentials ${sent}` });
  if (mode === "limited") {
    return json(kind === "github" ? 403 : 429, { message: "API rate limit exceeded" }, { "x-ratelimit-remaining": "0", "ratelimit-remaining": "0" });
  }
  const parts = url.pathname.split("/").slice(1);
  const onGitHub = kind === "github";
  const rest = parts.slice(3);
  const project = onGitHub ? rest.slice(0, 2).join("/") : decodeURIComponent(rest[0] ?? "");
  const [list, n, what] = rest.slice(onGitHub ? 2 : 1);
  const known = parts[1] === (onGitHub ? "v3" : "v4") && parts[2] === (onGitHub ? "repos" : "projects") && list === (onGitHub ? "pulls" : "merge_requests");
  const name = project.replace("acme/", "");
  const all = known ? pulls.get(`${kind}/${name}`) : undefined;
  // A private repository is not found without its token, as on both forges.
  if (!all || (name.startsWith("private") && sent.replace(/^(Bearer|token) /, "") !== TOKEN)) return json(404, { message: "Not Found" });
  if (mode === "files" && (what === "files" || what === "diffs")) return json(500, { message: "boom" });
  const body = (onGitHub ? github : gitlab)(all, url.searchParams.get("state"), n, what);
  if (body === undefined) return json(404, { message: "Not Found" });
  if (!Array.isArray(body)) return json(200, body);
  const page = Number(url.searchParams.get("page") ?? "1");
  const next = new URL(url);
  next.searchParams.set("page", String(page + 1));
  const more = body.length > page * 2;
  json(200, body.slice((page - 1) * 2, page * 2), {
    ...(more ? { link: `<${next.href}>; rel="next"` } : {}),
    ...(onGitHub ? {} : { "x-next-page": more ? String(page + 1) : "" }),
  });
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

/** Attaches `url` to a new workspace `ws`: the repository's path in the hub's API. */
async function attachUrl(ws: string, url: string, token?: string): Promise<string> {
  const made = await admin({ method: "POST", url: "/api/workspaces", payload: { name: ws } });
  expect(made.statusCode, made.body).toBe(201);
  const res = await admin({
    method: "POST", url: `/api/workspaces/${ws}/spec-repos`, payload: { url, credential: token ? "token" : "none", ...(token ? { token } : {}) },
  });
  expect(res.statusCode, res.body).toBe(201);
  return `/api/workspaces/${ws}/spec-repos/${res.json().id}`;
}

/** A repository of the fake forge with these open pull requests, attached to a workspace of its own. */
async function attach(kind: Kind, name: string, open: Pull[], token?: string): Promise<string> {
  pulls.set(`${kind}/${name}`, open);
  return attachUrl(`${kind}-${name}`, `${bases[kind]}/acme/${name}.git`, token);
}

const setRules = (repo: string, rules: unknown) => admin({ method: "PUT", url: `${repo}/rules`, payload: { rules } });
const preview = (repo: string, rule: unknown) => admin({ method: "POST", url: `${repo}/rules/preview`, payload: rule as Rule });
const get = (repo: string, all = false) => admin({ method: "GET", url: `${repo}/pulls${all ? "?all=1" : ""}` });

async function saved(repo: string, rules: Rule[]): Promise<void> {
  const res = await setRules(repo, rules);
  expect(res.statusCode, res.body).toBe(200);
  expect(res.json()).toEqual({ rules });
}

async function listed(repo: string, all = false): Promise<PullList> {
  const res = await get(repo, all);
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
}
const numbersOf = (rows: Row[]): number[] => rows.map((p) => p.number).sort((a, b) => a - b);
const numbers = async (repo: string, all = false): Promise<number[]> => numbersOf((await listed(repo, all)).pulls);

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "beepost-hub-spec-pulls-"));
  const work = join(root, "work");
  bare = join(root, "bare.git");
  await mkdir(join(work, "specs", "A1-alpha"), { recursive: true });
  await writeFile(join(work, ALPHA), SPEC);
  await git(["init", "-q", "-b", "main"], work);
  await git(["add", "-A"], work);
  await git(["commit", "-q", "-m", "specs"], work);
  await git(["clone", "-q", "--bare", work, bare]);
  await git(["update-server-info"], bare);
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
    // Two host names, so that an ssh URL, which has no web port, tells the forges apart.
    bases[kind] = `https://${kind === "github" ? "127.0.0.1" : "localhost"}:${(server.address() as AddressInfo).port}`;
  }
  const forges = { githubUrl: bases.github, gitlabUrl: bases.gitlab };
  hub = await startHub(undefined, { git: { allowPrivate: true, caFile, pullInterval: 0 }, ...forges });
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

describe.each(KINDS)("US-H11.5 pull requests on %s", (kind) => {
  it("AC1: with the rule spec/* → feature/*, shows spec/a → feature/b and neither of the others", async () => {
    const repo = await attach(kind, "rule", [
      pull(1, "spec/a", "feature/b"), pull(2, "feature/b", "main"), pull(3, "fix/c", "feature/b"), pull(4, "spec/a", "main"),
      pull(5, "spec/z", "feature/b", { closed: true }),
    ]);
    await saved(repo, [{ source: "spec/*", target: "feature/*" }]);
    const res = await get(repo);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-SPECPULL-LIST");
    const list = res.json() as PullList;
    expect(list).toMatchObject({ forge: kind, unavailable: null, rules: [{ source: "spec/*", target: "feature/*" }] });
    expect(numbersOf(list.pulls)).toEqual([1]);
  });

  it("AC2: * also matches /, the rest of a pattern is literal and matches the whole name, and one matching rule is enough", async () => {
    const repo = await attach(kind, "patterns", [
      pull(1, "spec/team/a", "main"), pull(2, "myspec/a", "main"), pull(3, "spec", "main"),
      pull(4, "docs", "release/1.0"), pull(5, "docs", "release/1x0"), pull(6, "spec/a", "main-old"),
    ]);
    await saved(repo, [{ source: "spec/*", target: "main" }]);
    expect(await numbers(repo)).toEqual([1]);
    await saved(repo, [{ source: "spec/*", target: "main" }, { source: "*", target: "release/1.0" }]);
    expect(await numbers(repo)).toEqual([1, 4]);
    await saved(repo, [{ source: "*spec*", target: "*" }]);
    expect(await numbers(repo)).toEqual([1, 2, 3, 6]);
  });

  it("AC3: without a rule, shows every open pull request that changes a file under specs/, and only those", async () => {
    const repo = await attach(kind, "no-rule", [
      pull(1, "a", "main"),
      pull(2, "b", "main", { files: ["src/app.ts", "docs/specs/x.md", "specs-old/a.md"] }),
      // On the second page of its files.
      pull(3, "c", "d", { files: ["a.ts", "b.ts", "specs/notes.md"] }),
      // Moved out of specs/.
      pull(4, "e", "main", { files: [{ from: ALPHA, to: "docs/alpha.md" }] }),
      pull(5, "f", "main", { closed: true }),
    ]);
    const list = await listed(repo);
    expect(list.rules).toEqual([]);
    expect(numbersOf(list.pulls)).toEqual([1, 3, 4]);
    expect(await numbers(repo, true)).toEqual([1, 3, 4]);
  });

  it("AC4: only those that touch specs/ by default; ?all=1 adds the ones that match a rule without changing specs/", async () => {
    const repo = await attach(kind, "touching", [
      pull(1, "spec/a", "main"), pull(2, "spec/b", "main", { files: ["src/app.ts"] }), pull(3, "fix/c", "main", { files: ["src/app.ts"] }),
    ]);
    await saved(repo, [{ source: "spec/*", target: "main" }]);
    expect(await numbers(repo)).toEqual([1]);
    const { pulls: all } = await listed(repo, true);
    expect(numbersOf(all)).toEqual([1, 2]);
    expect(all.find((p) => p.number === 2)!.specs).toEqual([]);
  });

  it("AC5: a rule is previewed without being saved, whether or not the pull requests change specs/", async () => {
    const repo = await attach(kind, "preview", [
      pull(1, "spec/a", "feature/b"), pull(2, "feature/b", "main"), pull(3, "spec/c", "feature/d", { files: ["src/app.ts"] }),
    ]);
    await saved(repo, [{ source: "feature/*", target: "main" }]);
    const res = await preview(repo, { source: "spec/*", target: "feature/*" });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-SPECRULE-PREVIEW");
    const shown = res.json() as Pick<PullList, "pulls" | "unavailable">;
    expect(shown.unavailable).toBeNull();
    expect(numbersOf(shown.pulls)).toEqual([1, 3]);
    const rules = await admin({ method: "GET", url: `${repo}/rules` });
    expect(rules.headers["x-api-id"]).toBe("API-SPECRULE-LIST");
    expect(rules.json()).toEqual({ rules: [{ source: "feature/*", target: "main" }] });
  });

  it("AC6: each row has the number, title, author, branches, changed specs and approval state", async () => {
    const repo = await attach(kind, "rows", [
      pull(11, "spec/a", "feature/b", {
        title: "Approve <b>refunds</b>", author: "bao", approval: "approved",
        files: [ALPHA, "specs/A1-alpha/US-A1.1-one.md", "src/app.ts", "specs/_archive/B2-beta/spec.md", "specs/README.md"],
      }),
      pull(12, "spec/c", "feature/b", { approval: "changes_requested" }),
      pull(13, "spec/d", "feature/b"),
    ]);
    const { pulls: rows } = await listed(repo);
    const row = (number: number) => {
      const found = rows.find((p) => p.number === number)!;
      return { ...found, specs: [...found.specs].sort() };
    };
    expect(rows).toHaveLength(3);
    expect(row(11)).toEqual({
      number: 11, title: "Approve <b>refunds</b>", author: "bao", source: "spec/a", target: "feature/b",
      specs: ["specs/A1-alpha", "specs/README.md", "specs/_archive/B2-beta"], approval: "approved",
    });
    expect(row(12)).toMatchObject({ specs: ["specs/A1-alpha"], approval: "changes_requested" });
    expect(row(13)).toMatchObject({ approval: "pending" });
  });

  it("AC6: a private repository is read with its own token, also one kept as user:token, which no answer holds", async () => {
    for (const [name, token] of [["private-a", TOKEN], ["private-b", `oauth2:${TOKEN}`]] as const) {
      const repo = await attach(kind, name, [pull(1, "spec/a", "main")], token);
      const res = await get(repo);
      expect(res.statusCode, res.body).toBe(200);
      expect(numbersOf((res.json() as PullList).pulls), name).toEqual([1]);
      expect(res.body).not.toContain(TOKEN);
    }
  });

  it("AC7: a forge that is down, refuses the token or limits the calls is an error, never an empty list", async () => {
    const repo = await attach(kind, "private-failing", [pull(1, "spec/a", "main")], TOKEN);
    const reasons = { gone: LABEL[kind], error: LABEL[kind], files: LABEL[kind], refuse: "token", limited: "rate limit" };
    for (const [how, reason] of Object.entries(reasons)) {
      mode = how as typeof mode;
      for (const res of [await get(repo), await preview(repo, { source: "spec/*", target: "*" })]) {
        // Not 401: that one is for the caller's own session.
        expect(res.statusCode, `${how} ${res.body}`).toBe(502);
        expect(res.json().error.toLowerCase(), how).toContain(reason.toLowerCase());
        expect(res.json().pulls, how).toBeUndefined();
        expect(res.body, how).not.toContain(TOKEN);
      }
    }
    mode = "ok";
    expect(await numbers(repo)).toEqual([1]);
  });

  it("AC7: a repository attached with a deploy key says that it needs a token, and the forge isn't asked", async () => {
    const repo = await attach(kind, "keyed", [pull(1, "spec/a", "main")]);
    const host = new URL(bases[kind]).hostname;
    await hub.app.store.database.exec(`UPDATE spec_repos SET credential = 'ssh', url = 'git@${host}:acme/keyed.git' WHERE id = '${repo.split("/").at(-1)}'`);
    expect(await listed(repo)).toEqual({ forge: kind, unavailable: { why: "token", message: expect.stringMatching(/token/i) }, rules: [], pulls: [] });
    expect(calls).toEqual([]);
  });

  it("AC7: the private-address guard covers the calls to the forge", async () => {
    const repo = await attach(kind, "guarded", [pull(1, "spec/a", "main")]);
    const forges = { githubUrl: bases.github, gitlabUrl: bases.gitlab };
    // The same data, without HUB_GIT_ALLOW_PRIVATE.
    const guarded = await startHub(hub.dataDir, { keepDatabase: true, git: { caFile, pullInterval: 0 }, ...forges });
    try {
      const res = await guarded.app.inject({ method: "GET", url: `${repo}/pulls` });
      expect(res.statusCode, res.body).toBeGreaterThanOrEqual(400);
      expect(res.json().error).toMatch(/private or loopback/);
      expect(calls).toEqual([]);
    } finally {
      // Not guarded.close(), which deletes the data folder.
      await guarded.app.close();
    }
  });
});

describe("US-H11.5/AC5 API-SPECRULE-SET", () => {
  it("keeps the rules in order, replaces them as a whole, and refuses what isn't a rule", async () => {
    const repo = await attach("github", "saved", []);
    const rules = [{ source: "spec/*", target: "feature/*" }, { source: "a/*", target: "main" }, { source: "*", target: "b" }];
    const res = await setRules(repo, rules);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-SPECRULE-SET");
    const read = async () => (await admin({ method: "GET", url: `${repo}/rules` })).json();
    expect(await read()).toEqual({ rules });
    for (const bad of [undefined, "spec/*", [{ source: "spec/*" }], [{ source: "", target: "main" }], [{ source: 1, target: "main" }], [null]]) {
      expect((await setRules(repo, bad)).statusCode, JSON.stringify(bad)).toBe(400);
    }
    expect((await preview(repo, { source: "spec/*", target: "" })).statusCode).toBe(400);
    expect(await read()).toEqual({ rules });
    await saved(repo, [rules[2]!, rules[0]!]);
    expect(await read()).toEqual({ rules: [rules[2], rules[0]] });
  });

  it("rules belong to their repository: another workspace gets 404, and they go with it", async () => {
    const repo = await attach("github", "owned", []);
    await saved(repo, [{ source: "only-here/*", target: "main" }]);
    const elsewhere = repo.replace("/workspaces/github-owned/", "/workspaces/github-other/");
    await attach("github", "other", []);
    expect((await setRules(elsewhere, [])).statusCode).toBe(404);
    expect((await admin({ method: "GET", url: `${elsewhere}/rules` })).statusCode).toBe(404);
    expect((await get(elsewhere)).statusCode).toBe(404);
    const stored = async () => JSON.stringify(await hub.app.store.database.query("SELECT * FROM spec_rules"));
    expect(await stored()).toContain("only-here/*");
    expect((await admin({ method: "DELETE", url: repo })).statusCode).toBe(204);
    expect(await stored()).not.toContain("only-here/*");
  });

  it("a pattern with many * is matched at once", async () => {
    const repo = await attach("github", "stars", [pull(1, "a".repeat(200), "main")]);
    const start = performance.now();
    const res = await preview(repo, { source: `${"*a".repeat(30)}*b`, target: "*" });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().pulls).toEqual([]);
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});

describe("US-H11.5/AC7 a host that is neither the configured GitHub nor GitLab", () => {
  it("keeps its spec pages, and says why it has no pull requests", async () => {
    // GitHub's port under GitLab's host name: the address of neither.
    const repo = await attachUrl("elsewhere", `${bases.github.replace("127.0.0.1", "localhost")}/acme/elsewhere.git`);
    expect(await listed(repo)).toEqual({ forge: null, unavailable: { why: "host", message: expect.stringContaining("localhost") }, rules: [], pulls: [] });
    expect(calls).toEqual([]);
    const specs = await admin({ method: "GET", url: `${repo}/specs` });
    expect(specs.statusCode, specs.body).toBe(200);
    expect(specs.json().specs.map((s: { id: string }) => s.id)).toEqual(["A1"]);
  });

  it("HUB_GITHUB_URL and HUB_GITLAB_URL name the forges, github.com and gitlab.com by default", () => {
    expect(configFromEnv({})).toMatchObject({ githubUrl: "https://github.com", gitlabUrl: "https://gitlab.com" });
    expect(configFromEnv({ HUB_GITHUB_URL: "https://ghe.acme.test", HUB_GITLAB_URL: "https://git.acme.test" }))
      .toMatchObject({ githubUrl: "https://ghe.acme.test", gitlabUrl: "https://git.acme.test" });
  });
});
