// US-H7.6 — pulls of an attached git source, against local bare repos that git http-backend serves over HTTPS (a
// self-signed certificate the hub is told to trust) on a hub with HUB_GIT_ALLOW_PRIVATE=1. A push "from a laptop" is a
// commit in a work tree pushed to the bare repo. AC1: API-SOURCE-PULL and what it refreshes; AC2: API-SOURCE-WEBHOOK's
// signatures (GitHub, GitLab, Gitea) and the events it ignores; AC4: one git job at a time (the git server can be slowed
// down by `lag`); AC5: the rebase and a failed pull; AC3: the schedule (last: it restarts the hub with a short interval).
import { execFile, spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { configFromEnv, DEFAULT_GIT_PULL_INTERVAL } from "../src/config";
import { addUser, login, startHub, withSession, type Hub, type Send, type Session } from "./hub";

const run = promisify(execFile);
const GIT_ENV = {
  ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Docs", GIT_AUTHOR_EMAIL: "docs@example.test", GIT_COMMITTER_NAME: "Docs", GIT_COMMITTER_EMAIL: "docs@example.test",
};
type Who = "editor" | "viewer";
type Node = { kind: string; title: string; children?: Node[] };

let root = "";
let repos = "";
let caFile = "";
let server: Server;
let base = "";
let hub: Hub;
/** AC4: how long the git server waits before it answers each request, to make a pull slow. */
let lag = 0;
const sessions = {} as Record<Who, Session>;

const git = async (args: string[], cwd?: string): Promise<string> =>
  (await run("git", args, { cwd, env: GIT_ENV, maxBuffer: 64 * 1024 * 1024 })).stdout;
const remote = (name: string): string => `${base}/${name}.git`;
const src = (ws: string): string => `/api/workspaces/${ws}/source`;
const titles = (nodes: Node[]): string[] => nodes.flatMap((n) => [n.title, ...titles(n.children ?? [])]);
const admin: Send = (o) => hub.app.inject(o);
const as = (who: Who): Send => (o: InjectOptions) => hub.raw(withSession(sessions[who], o));
const tree = async (ws: string): Promise<Node[]> => (await admin({ method: "GET", url: `/api/workspaces/${ws}/guides` })).json().tree;
const source = async (ws = "w") => (await admin({ method: "GET", url: src(ws) })).json().source;
const pull = (send: Send = admin, ws = "w") => send({ method: "POST", url: `${src(ws)}/pull` });
const guidesOf = (ws: string): string => join(hub.dataDir, ws, "guides");
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const hmac = (secret: string, body: string): string => createHmac("sha256", secret).update(body).digest("hex");
const secretOf = async (ws = "w"): Promise<string> => (await admin({ method: "GET", url: `${src(ws)}/webhook` })).json().secret;
type SyncEvent = { at: string; kind: string; result: string; commit: string | null; error: string | null };
/** API-SOURCE-EVENTS: newest first. */
const events = async (ws = "w"): Promise<SyncEvent[]> => (await admin({ method: "GET", url: `${src(ws)}/events` })).json().events;
const guideUrl = (ws: string, page: string): string => `/api/workspaces/${ws}/guides/${page}`;
/** API-SOURCE-WEBHOOK as a git host calls it: no session, the body as signed. */
const hook = (headers: Record<string, string>, body: string, ws = "w") =>
  hub.raw({ method: "POST", url: `${src(ws)}/webhook`, headers: { "content-type": "application/json", ...headers }, payload: body });
const github = (secret: string, ref = "refs/heads/main") => {
  const body = JSON.stringify({ ref });
  return hook({ "x-github-event": "push", "x-hub-signature-256": `sha256=${hmac(secret, body)}` }, body);
};

/** Polls `check` until it holds (15 s at most). */
async function until(check: () => Promise<boolean>, what: string): Promise<void> {
  const end = Date.now() + 15_000;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
}

async function commitIn(work: string, files: Record<string, string>, message = "docs"): Promise<string> {
  for (const [file, body] of Object.entries(files)) {
    await mkdir(dirname(join(work, file)), { recursive: true });
    await writeFile(join(work, file), body);
  }
  await git(["add", "-A"], work);
  await git(["commit", "-q", "-m", message], work);
  return (await git(["rev-parse", "HEAD"], work)).trim();
}

/** A bare repo `<name>.git` whose main branch holds `files`, beside the work tree later pushes come from. */
async function repo(name: string, files: Record<string, string>): Promise<string> {
  const work = join(root, "work", name);
  await mkdir(work, { recursive: true });
  await git(["init", "-q", "-b", "main"], work);
  const head = await commitIn(work, files);
  await git(["clone", "-q", "--bare", work, join(repos, `${name}.git`)]);
  return head;
}

/** A commit pushed to the remote's `branch` (main by default) from a laptop: its id. */
async function push(name: string, files: Record<string, string>, branch = "main"): Promise<string> {
  const work = join(root, "work", name);
  // US-H7.7: the hub pushes its saves and its rebased commits too: the laptop takes them first, as `git pull` would.
  await git(["pull", "-q", "--rebase", join(repos, `${name}.git`), branch], work).catch(() => undefined);
  const head = await commitIn(work, files, `edit ${Object.keys(files).join(", ")}`);
  await git(["push", "-q", join(repos, `${name}.git`), `HEAD:refs/heads/${branch}`], work);
  return head;
}

/** git's smart HTTP (git http-backend as a CGI) over HTTPS. */
function gitServer(key: Buffer, cert: Buffer): Server {
  return createServer({ key, cert }, async (req, res) => {
    if (lag) await sleep(lag);
    const url = new URL(req.url ?? "/", "https://127.0.0.1");
    const cgi = spawn("git", ["http-backend"], {
      env: {
        PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
        GIT_PROJECT_ROOT: repos, GIT_HTTP_EXPORT_ALL: "1", PATH_INFO: decodeURIComponent(url.pathname), QUERY_STRING: url.search.slice(1),
        REQUEST_METHOD: req.method ?? "GET", CONTENT_TYPE: String(req.headers["content-type"] ?? ""),
        HTTP_CONTENT_ENCODING: String(req.headers["content-encoding"] ?? ""), HTTP_GIT_PROTOCOL: String(req.headers["git-protocol"] ?? ""),
        REMOTE_ADDR: "127.0.0.1", REMOTE_USER: "docs",
      },
    });
    cgi.stdin.on("error", () => undefined);
    req.pipe(cgi.stdin);
    let head = Buffer.alloc(0);
    let started = false;
    cgi.stdout.on("data", (chunk: Buffer) => {
      if (started) {
        res.write(chunk);
        return;
      }
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf("\r\n\r\n");
      if (end < 0) return;
      let status = 200;
      const headers: Record<string, string> = {};
      for (const line of head.subarray(0, end).toString("latin1").split("\r\n")) {
        const at = line.indexOf(":");
        const name = line.slice(0, at).trim();
        const value = line.slice(at + 1).trim();
        if (name.toLowerCase() === "status") status = Number.parseInt(value, 10);
        else if (name) headers[name] = value;
      }
      res.writeHead(status, headers);
      started = true;
      res.write(head.subarray(end + 4));
    });
    cgi.on("close", () => {
      if (!started) res.writeHead(500);
      res.end();
    });
  });
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "beepost-hub-pull-test-"));
  repos = join(root, "repos");
  await mkdir(repos, { recursive: true });
  const key = join(root, "tls.key");
  caFile = join(root, "tls.crt");
  await run("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1,DNS:localhost",
    "-keyout", key, "-out", caFile, "-days", "1",
  ]);
  await repo("docs", {
    "README.md": "# Acme repo\n",
    "docs/01-getting-started/README.md": "# Getting started\n\nWelcome.\n",
    "docs/01-getting-started/install.md": "# Install the CLI\n\nRun it.\n",
    "docs/02-reference.md": "# Reference\n\nThe first version.\n",
  });
  server = gitServer(await readFile(key), await readFile(caFile));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `https://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // AC3: no schedule here, so every pull of AC1, AC2 is the test's own.
  hub = await startHub(undefined, { git: { allowPrivate: true, caFile, pullInterval: 0 } });
  for (const ws of ["w", "bare"]) {
    const res = await admin({ method: "POST", url: "/api/workspaces", payload: { name: ws } });
    expect(res.statusCode, res.body).toBe(201);
  }
  const attached = await admin({ method: "PUT", url: src("w"), payload: { url: remote("docs"), folder: "docs/", credential: "none" } });
  expect(attached.statusCode, attached.body).toBe(200);
  for (const who of ["editor", "viewer"] as const) {
    const u = await addUser(hub, `${who}@hub.test`, who, "w");
    sessions[who] = await login(hub.raw, u.email, u.password);
  }
}, 60_000);

afterAll(async () => {
  await hub?.close();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  if (root) await rm(root, { recursive: true, force: true });
});

describe("US-H7.6/AC1 API-SOURCE-PULL", () => {
  it("an editor pulls: the branch is fast-forwarded and the tree, the search index, the head and the last pull time follow", async () => {
    const before = await source();
    const head = await push("docs", {
      "docs/02-reference.md": "# Reference v2\n\nRefunds take zebracorn days.\n",
      "docs/04-faq.md": "# FAQ\n\nAsk away.\n",
      "README.md": "# Acme repo v2\n",
    });
    expect((await pull(as("viewer"))).statusCode).toBe(403);
    const res = await pull(as("editor"));
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-SOURCE-PULL");
    // README.md is outside docs/: not a page of this workspace.
    expect(res.json()).toMatchObject({ result: "updated", head, changed: ["02-reference", "04-faq"] });
    expect((await git(["rev-parse", "HEAD"], guidesOf("w"))).trim()).toBe(head);
    expect(titles(await tree("w"))).toEqual(expect.arrayContaining(["Getting started", "Install the CLI", "Reference v2", "FAQ"]));
    expect(titles(await tree("w"))).not.toContain("Reference");
    const found = await admin({ method: "GET", url: "/api/search?q=zebracorn" });
    expect(found.statusCode, found.body).toBe(200);
    expect(found.json().total, found.body).toBeGreaterThan(0);
    expect(JSON.stringify(found.json().groups)).toContain("Reference v2");
    const after = await source();
    expect(after.head).toBe(head);
    expect(after.lastPullAt > before.lastPullAt).toBe(true);
    expect(after.lastError).toBeNull();
  });

  it("a pull with nothing new answers unchanged and keeps the head; with no repo attached it answers 404", async () => {
    const { head } = await source();
    const res = await pull();
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ result: "unchanged", head, changed: [] });
    const none = await pull(admin, "bare");
    expect(none.statusCode).toBe(404);
    expect(none.json().error).toMatch(/no git repository/);
  });
});

describe("US-H7.6/AC2 API-SOURCE-WEBHOOK", () => {
  it("an owner reads the webhook's path and secret, made on attach; editors and viewers get 403 and API-SOURCE-GET never shows it", async () => {
    const res = await admin({ method: "GET", url: `${src("w")}/webhook` });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-SOURCE-WEBHOOK-GET");
    const { path, secret } = res.json();
    expect(path).toBe("/api/workspaces/w/source/webhook");
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    expect(await secretOf()).toBe(secret);
    for (const who of ["editor", "viewer"] as const) expect((await as(who)({ method: "GET", url: `${src("w")}/webhook` })).statusCode).toBe(403);
    for (const send of [admin, as("viewer")]) expect((await send({ method: "GET", url: src("w") })).body).not.toContain(secret);
  });

  it("a GitHub push signed with X-Hub-Signature-256 answers 202 and its queued pull brings the commit", async () => {
    const secret = await secretOf();
    const head = await push("docs", { "docs/04-faq.md": "# FAQ\n\nAsk away, by GitHub.\n" });
    const res = await github(secret);
    expect(res.statusCode, res.body).toBe(202);
    expect(res.headers["x-api-id"]).toBe("API-SOURCE-WEBHOOK");
    expect(res.json()).toEqual({ queued: true });
    await until(async () => (await source()).head === head, "the webhook's pull");
    expect((await git(["rev-parse", "HEAD"], guidesOf("w"))).trim()).toBe(head);
  });

  it("GitLab's X-Gitlab-Token and Gitea's X-Gitea-Signature queue a pull too", async () => {
    const secret = await secretOf();
    const gitlabBody = JSON.stringify({ object_kind: "push", ref: "refs/heads/main" });
    let head = await push("docs", { "docs/04-faq.md": "# FAQ\n\nBy GitLab.\n" });
    const gitlab = await hook({ "x-gitlab-event": "Push Hook", "x-gitlab-token": secret }, gitlabBody);
    expect(gitlab.statusCode, gitlab.body).toBe(202);
    expect(gitlab.json()).toEqual({ queued: true });
    await until(async () => (await source()).head === head, "the GitLab webhook's pull");
    const giteaBody = JSON.stringify({ ref: "refs/heads/main", after: "x" });
    head = await push("docs", { "docs/04-faq.md": "# FAQ\n\nBy Gitea.\n" });
    const gitea = await hook({ "x-gitea-event": "push", "x-gitea-signature": hmac(secret, giteaBody) }, giteaBody);
    expect(gitea.statusCode, gitea.body).toBe(202);
    expect(gitea.json()).toEqual({ queued: true });
    await until(async () => (await source()).head === head, "the Gitea webhook's pull");
  });

  it("a bad or missing signature answers 401 and pulls nothing; a push to another branch, or another event, answers 202 and is ignored", async () => {
    const secret = await secretOf();
    const before = await source();
    await push("docs", { "docs/04-faq.md": "# FAQ\n\nNot pulled yet.\n" });
    const body = JSON.stringify({ ref: "refs/heads/main" });
    const refused: Record<string, string>[] = [
      {},
      { "x-hub-signature-256": `sha256=${hmac("wrong", body)}` },
      { "x-hub-signature-256": "sha256=" },
      { "x-gitea-signature": hmac("wrong", body) },
      { "x-gitlab-token": "wrong" },
    ];
    for (const headers of refused) {
      const res = await hook({ "x-github-event": "push", ...headers }, body);
      expect(res.statusCode, JSON.stringify(headers)).toBe(401);
    }
    // Signed, but not the body that was signed.
    const tampered = await hook({ "x-hub-signature-256": `sha256=${hmac(secret, body)}` }, JSON.stringify({ ref: "refs/heads/main", x: 1 }));
    expect(tampered.statusCode).toBe(401);
    // A workspace with no repo answers the same as a bad signature.
    expect((await hook({ "x-gitlab-token": secret }, body, "bare")).statusCode).toBe(401);
    expect((await hook({ "x-gitlab-token": secret }, body, "nope")).statusCode).toBe(401);
    await push("docs", { "docs/02-reference.md": "# Reference (release)\n" }, "release");
    const other = await github(secret, "refs/heads/release");
    expect(other.statusCode, other.body).toBe(202);
    expect(other.json()).toMatchObject({ queued: false, reason: expect.stringMatching(/refs\/heads\/release/) });
    const ping = JSON.stringify({ zen: "Keep it simple." });
    const pinged = await hook({ "x-github-event": "ping", "x-hub-signature-256": `sha256=${hmac(secret, ping)}` }, ping);
    expect(pinged.statusCode, pinged.body).toBe(202);
    expect(pinged.json()).toMatchObject({ queued: false });
    await sleep(800);
    const after = await source();
    expect(after.head).toBe(before.head);
    expect(after.lastPullAt).toBe(before.lastPullAt);
  });
});

describe("US-H7.6/AC4 one git job at a time", () => {
  it("a save during a pull waits for it and then succeeds", async () => {
    const page = "01-getting-started/install";
    const read = await admin({ method: "GET", url: guideUrl("w", page) });
    expect(read.statusCode, read.body).toBe(200);
    const head = await push("docs", { "docs/02-reference.md": "# Reference v3\n\nA slow pull.\n" });
    const text = "# Install the CLI\n\nSaved during a pull.\n";
    const order: string[] = [];
    lag = 700;
    try {
      const pulling = pull().then((r) => { order.push("pull"); return r; });
      await sleep(150);
      const saving = admin({
        method: "PUT", url: guideUrl("w", page), headers: { "content-type": "text/markdown", "if-match": String(read.headers.etag) }, payload: text,
      }).then((r) => { order.push("save"); return r; });
      const [pulled, saved] = await Promise.all([pulling, saving]);
      expect(pulled.statusCode, pulled.body).toBe(200);
      expect(pulled.json()).toMatchObject({ result: "updated", head });
      expect(saved.statusCode, saved.body).toBe(200);
    } finally {
      lag = 0;
    }
    // Without the queue the save would answer in a few ms, long before the pull's slowed-down fetch.
    expect(order).toEqual(["pull", "save"]);
    expect(await readFile(join(guidesOf("w"), "docs", "01-getting-started", "install.md"), "utf8")).toBe(text);
    // US-H7.7: the save is a commit on the pulled one.
    expect((await git(["rev-parse", "HEAD^"], guidesOf("w"))).trim()).toBe(head);
  });

  it("ten webhook calls in a second run at most two pulls", async () => {
    const secret = await secretOf();
    const head = await push("docs", { "docs/04-faq.md": "# FAQ\n\nTen webhooks.\n" });
    const since = new Date().toISOString();
    lag = 300;
    try {
      const t0 = Date.now();
      const answers = await Promise.all(Array.from({ length: 10 }, () => github(secret)));
      expect(Date.now() - t0).toBeLessThan(1000);
      for (const res of answers) {
        expect(res.statusCode, res.body).toBe(202);
        expect(res.json()).toEqual({ queued: true });
      }
      await until(async () => (await source()).head === head, "the webhooks' pull");
      // Room for a second pull to run and end.
      await sleep(2500);
    } finally {
      lag = 0;
    }
    const pulls = (await events()).filter((e) => e.kind === "webhook" && e.at >= since);
    expect(pulls.length).toBeGreaterThanOrEqual(1);
    expect(pulls.length).toBeLessThanOrEqual(2);
    expect(pulls.every((e) => e.result !== "failed")).toBe(true);
  }, 30_000);
});

describe("US-H7.6/AC5 a pull that can't fast-forward", () => {
  beforeAll(async () => {
    await repo("notes", { "index.md": "# Notes\n", "a.md": "# A\n\nFirst.\n", "b.md": "# B\n\nFirst.\n" });
    expect((await admin({ method: "POST", url: "/api/workspaces", payload: { name: "r" } })).statusCode).toBe(201);
    const res = await admin({ method: "PUT", url: src("r"), payload: { url: remote("notes"), credential: "none" } });
    expect(res.statusCode, res.body).toBe(200);
  }, 30_000);

  it("rebases the hub's unpushed commits on the remote's branch", async () => {
    const dir = guidesOf("r");
    // A commit the hub made (as US-H7.7's commit on save will) and hasn't pushed yet.
    const mine = await commitIn(dir, { "a.md": "# A\n\nEdited in the hub.\n" }, "hub edit");
    const theirs = await push("notes", { "b.md": "# B\n\nEdited on a laptop.\n" });
    const res = await pull(admin, "r");
    expect(res.statusCode, res.body).toBe(200);
    const { head } = res.json();
    expect(res.json()).toMatchObject({ result: "rebased", changed: ["b"] });
    expect(head).not.toBe(mine);
    expect((await git(["rev-parse", "HEAD"], dir)).trim()).toBe(head);
    expect((await git(["rev-parse", "HEAD^"], dir)).trim()).toBe(theirs);
    expect((await git(["log", "-1", "--format=%s%n%an"], dir)).trim()).toBe("hub edit\nDocs");
    expect(await readFile(join(dir, "a.md"), "utf8")).toBe("# A\n\nEdited in the hub.\n");
    expect(await readFile(join(dir, "b.md"), "utf8")).toBe("# B\n\nEdited on a laptop.\n");
    expect(titles(await tree("r"))).toEqual(expect.arrayContaining(["Notes", "A", "B"]));
    expect(await source("r")).toMatchObject({ head, lastError: null });
  });

  it("a rebase that conflicts keeps the files as they were and leaves its error for SCR-MANAGE-SOURCES", async () => {
    const dir = guidesOf("r");
    const mine = await commitIn(dir, { "a.md": "# A\n\nThe hub says yes.\n" }, "hub yes");
    await push("notes", { "a.md": "# A\n\nThe laptop says no.\n" });
    const before = await source("r");
    const res = await pull(admin, "r");
    expect(res.statusCode, res.body).toBe(409);
    expect(res.json().error).toMatch(/can't be rebased.*nothing was changed/);
    expect((await git(["rev-parse", "HEAD"], dir)).trim()).toBe(mine);
    expect((await git(["rev-parse", "--abbrev-ref", "HEAD"], dir)).trim()).toBe("main");
    expect((await git(["status", "--porcelain"], dir)).trim()).toBe("");
    expect(await readFile(join(dir, "a.md"), "utf8")).toBe("# A\n\nThe hub says yes.\n");
    const after = await source("r");
    expect(after.head).toBe(before.head);
    expect(after.lastPullAt).toBe(before.lastPullAt);
    expect(after.lastError).toMatch(/can't be rebased/);
    const [last, previous] = await events("r");
    expect(last).toMatchObject({ kind: "manual", result: "failed", commit: mine, error: expect.stringMatching(/can't be rebased/) });
    expect(previous).toMatchObject({ kind: "manual", result: "rebased" });
    expect((await events("r")).at(-1)).toMatchObject({ kind: "attach", result: "updated" });
  });
});

describe("US-H7.6/AC3 the schedule", () => {
  it("HUB_GIT_PULL_INTERVAL is 300 s unless set; 0 turns the schedule off", async () => {
    expect(DEFAULT_GIT_PULL_INTERVAL).toBe(300);
    expect(configFromEnv({}).gitPullInterval).toBe(300);
    expect(configFromEnv({ HUB_GIT_PULL_INTERVAL: "0" }).gitPullInterval).toBe(0);
    expect(configFromEnv({ HUB_GIT_PULL_INTERVAL: "60" }).gitPullInterval).toBe(60);
    expect(configFromEnv({ HUB_GIT_PULL_INTERVAL: "soon" }).gitPullInterval).toBe(300);
    // This file's hub runs with 0: a push is not pulled by itself (with 0 as an interval it would be at once).
    const before = await source();
    const head = await push("docs", { "docs/04-faq.md": "# FAQ\n\nOnly pulled by hand.\n" });
    await sleep(1500);
    const after = await source();
    expect(after.head).toBe(before.head);
    expect(after.lastPullAt).toBe(before.lastPullAt);
    const res = await pull();
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().head).toBe(head);
  });

  it("each attached workspace pulls every HUB_GIT_PULL_INTERVAL by itself", async () => {
    await hub.close();
    hub = await startHub(undefined, { git: { allowPrivate: true, caFile, pullInterval: 0.3 } });
    await repo("plain", { "index.md": "# Home\n" });
    for (const ws of ["s1", "s2"]) {
      expect((await admin({ method: "POST", url: "/api/workspaces", payload: { name: ws } })).statusCode).toBe(201);
      const res = await admin({ method: "PUT", url: src(ws), payload: { url: remote("plain"), credential: "none" } });
      expect(res.statusCode, res.body).toBe(200);
    }
    const head = await push("plain", { "index.md": "# Home v2\n" });
    for (const ws of ["s1", "s2"]) {
      await until(async () => (await source(ws)).head === head, `the scheduled pull of ${ws}`);
      expect(titles(await tree(ws))).toContain("Home v2");
    }
  }, 30_000);
});
