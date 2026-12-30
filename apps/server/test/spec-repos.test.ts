// US-H11.2 — spec repositories, through the hub's HTTP API, against local bare repos: over HTTPS (static files, a
// self-signed certificate the hub is told to trust; repos under private/ ask for TOKEN) and over SSH (a fake `ssh` first on
// PATH that lets in only the deploy key in `authorized`), on a hub with HUB_GIT_ALLOW_PRIVATE=1. AC1: API-SPECREPO-ADD and
// API-SPECREPO-KEY; AC2: API-SPECREPO-LIST; AC3: API-SPECREPO-WEBHOOK and the schedule (last: it restarts the hub); AC4: a
// failed fetch; AC5: API-SPECREPO-REMOVE; AC6: the workspace's H7 source and guides stay as they are.
import { execFile } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { exists } from "../src/storage/files";
import { addUser, filesUnder, login, sha256, startHub, withSession, type Hub, type Send, type Session } from "./hub";

/** The folder of the fake `ssh`; on PATH before src/git/run.ts reads it. */
const sshDir = await vi.hoisted(async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "beepost-hub-ssh-"));
  fs.writeFileSync(path.join(dir, "authorized"), "");
  fs.writeFileSync(path.join(dir, "ssh"), [
    "#!/bin/sh",
    "key=; prev=",
    'for last; do [ "$prev" = -i ] && key=$last; prev=$last; done',
    "mine=$(ssh-keygen -y -f \"$key\" | cut -d' ' -f2)",
    `grep -qF "$mine" '${dir}/authorized' || { echo 'fatal: Permission denied (publickey).' >&2; exit 255; }`,
    'eval "exec git ${last#git-}"',
    "",
  ].join("\n"), { mode: 0o755 });
  process.env.PATH = `${dir}:${process.env.PATH}`;
  return dir;
});

const run = promisify(execFile);
const TOKEN = "glpat-spec-token-0123456789";
const BASIC = Buffer.from(`x-access-token:${TOKEN}`).toString("base64");
const GIT_ENV = {
  ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Specs", GIT_AUTHOR_EMAIL: "specs@example.test", GIT_COMMITTER_NAME: "Specs", GIT_COMMITTER_EMAIL: "specs@example.test",
};
const SPEC = "---\nid: A1\ntitle: Alpha\nstatus: draft\n---\n# A1 — Alpha\n";

/** API-SPECREPO-LIST's repository. */
interface Repo {
  id: string; url: string; credential: string; publicKey: string | null; defaultBranch: string; head: string;
  lastFetchAt: string; lastError: string | null; addedAt: string; addedBy: string | null;
}
type Who = "editor" | "viewer" | "outsider";

let root = "";
let repos = "";
let caFile = "";
let server: Server;
let base = "";
let hub: Hub;
/** AC4: the forge refuses every request and repeats the credential it was sent in its error. */
let refusing = false;
/** AC5: the HTTP methods the forge was called with. */
const methods = new Set<string>();
const sessions = {} as Record<Who, Session>;

const git = async (args: string[], cwd?: string): Promise<string> =>
  (await run("git", args, { cwd, env: GIT_ENV, maxBuffer: 64 * 1024 * 1024 })).stdout.trim();
const bare = (name: string): string => join(repos, `${name}.git`);
const remote = (name: string): string => `${base}/${name}.git`;
const sshRemote = (name: string): string => `git@specs.example.test:${bare(name)}`;
const specRepos = (ws: string): string => `/api/workspaces/${ws}/spec-repos`;
const admin: Send = (o) => hub.app.inject(o);
const as = (who: Who): Send => (o: InjectOptions) => hub.raw(withSession(sessions[who], o));
const list = async (ws: string): Promise<{ repos: Repo[]; deployKey: string | null }> => {
  const res = await admin({ method: "GET", url: specRepos(ws) });
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
};
const add = (ws: string, payload: Record<string, unknown>, send: Send = admin) => send({ method: "POST", url: specRepos(ws), payload });
const remove = (ws: string, id: string, send: Send = admin) => send({ method: "DELETE", url: `${specRepos(ws)}/${id}` });
const cloneOf = (id: string): string => join(hub.dataDir, ".spec-repos", id);
/** The commit of `branch` in the hub's clone; "" when the clone has no such branch. */
const inClone = (id: string, branch: string): Promise<string> =>
  git(["--git-dir", cloneOf(id), "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]).catch(() => "");
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function workspace(name: string): Promise<void> {
  const res = await admin({ method: "POST", url: "/api/workspaces", payload: { name } });
  expect(res.statusCode, res.body).toBe(201);
}

/** An attached repository of `ws`. */
async function attached(ws: string, payload: Record<string, unknown>): Promise<Repo> {
  const res = await add(ws, payload);
  expect(res.statusCode, res.body).toBe(201);
  return res.json();
}

/** Polls `check` until it holds ("within seconds": 8 s at most). */
async function until(check: () => Promise<boolean>, what: string): Promise<void> {
  const end = Date.now() + 8_000;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
}

async function commitIn(work: string, files: Record<string, string | Buffer>): Promise<string> {
  for (const [file, body] of Object.entries(files)) {
    await mkdir(dirname(join(work, file)), { recursive: true });
    await writeFile(join(work, file), body);
  }
  await git(["add", "-A"], work);
  await git(["commit", "-q", "-m", "specs"], work);
  return git(["rev-parse", "HEAD"], work);
}

/** What git's static-file (dumb) HTTP protocol reads the branches from. */
const publish = (name: string) => git(["update-server-info"], bare(name));

/** A bare repo `<name>.git` whose main branch holds `files`: its head. */
async function repo(name: string, files: Record<string, string | Buffer> = { "specs/A1-alpha/spec.md": SPEC }): Promise<string> {
  const work = join(root, "work", name);
  await mkdir(work, { recursive: true });
  await git(["init", "-q", "-b", "main"], work);
  const head = await commitIn(work, files);
  await mkdir(dirname(bare(name)), { recursive: true });
  await git(["clone", "-q", "--bare", work, bare(name)]);
  await publish(name);
  return head;
}

/** A commit pushed to the remote's `branch` from a laptop: its id. */
async function push(name: string, branch: string, text: string): Promise<string> {
  const work = join(root, "work", name);
  const head = await commitIn(work, { "specs/A1-alpha/spec.md": `${SPEC}\n${text}\n` });
  await git(["push", "-q", bare(name), `HEAD:refs/heads/${branch}`], work);
  await publish(name);
  return head;
}

/** API-SPECREPO-WEBHOOK-GET as an owner. */
async function webhookOf(ws: string, id: string): Promise<{ path: string; secret: string }> {
  const res = await admin({ method: "GET", url: `${specRepos(ws)}/${id}/webhook` });
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
}
/** API-SPECREPO-WEBHOOK as a forge calls it: no session, the body as signed. */
const hook = (path: string, headers: Record<string, string>, body: string) =>
  hub.raw({ method: "POST", url: path, headers: { "content-type": "application/json", ...headers }, payload: body });
const hmac = (secret: string, body: string): string => createHmac("sha256", secret).update(body).digest("hex");
const github = ({ path, secret }: { path: string; secret: string }, branch: string) => {
  const body = JSON.stringify({ ref: `refs/heads/${branch}` });
  return hook(path, { "x-github-event": "push", "x-hub-signature-256": `sha256=${hmac(secret, body)}` }, body);
};

const pkt = (s: string): string => (s.length + 4).toString(16).padStart(4, "0") + s;

/** Serves the bare repos' files over HTTPS (git's dumb protocol); while `refusing`, git's own error packet. */
function gitServer(key: Buffer, cert: Buffer): Server {
  return createServer({ key, cert }, async (req, res) => {
    methods.add(req.method ?? "");
    const path = decodeURIComponent(new URL(req.url ?? "/", "https://127.0.0.1").pathname);
    const sent = req.headers.authorization ?? "";
    if (refusing) {
      const plain = Buffer.from(sent.replace(/^Basic /, ""), "base64").toString();
      res.writeHead(200, { "content-type": "application/x-git-upload-pack-advertisement" });
      res.end(`${pkt("# service=git-upload-pack\n")}0000${pkt(`ERR refused ${sent} (${plain})`)}`);
      return;
    }
    if (path.startsWith("/private/") && sent !== `Basic ${BASIC}`) {
      res.writeHead(401, { "www-authenticate": 'Basic realm="specs"' });
      res.end();
      return;
    }
    const bytes = await readFile(join(repos, path)).catch(() => undefined);
    res.writeHead(bytes ? 200 : 404);
    res.end(bytes);
  });
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "beepost-hub-spec-repos-"));
  repos = join(root, "repos");
  await mkdir(repos, { recursive: true });
  const key = join(root, "tls.key");
  caFile = join(root, "tls.crt");
  await run("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1,DNS:localhost",
    "-keyout", key, "-out", caFile, "-days", "1",
  ]);
  server = gitServer(await readFile(key), await readFile(caFile));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `https://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // No schedule here, so every fetch is the test's own.
  hub = await startHub(undefined, { git: { allowPrivate: true, caFile, pullInterval: 0 } });
  await workspace("w");
  for (const who of ["editor", "viewer", "outsider"] as const) {
    const u = await addUser(hub, `${who}@hub.test`, who === "outsider" ? undefined : who, "w");
    sessions[who] = await login(hub.raw, u.email, u.password);
  }
}, 60_000);

afterAll(async () => {
  await hub?.close();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  for (const dir of [root, sshDir]) if (dir) await rm(dir, { recursive: true, force: true });
});

describe("US-H11.2/AC1 API-SPECREPO-ADD", () => {
  it("attaches a public repository: a bare clone with every branch, outside the workspace's folder", async () => {
    const main = await repo("specs");
    const draft = await push("specs", "spec/a", "A draft.");
    await workspace("add");
    const res = await add("add", { url: remote("specs"), credential: "none" });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.headers["x-api-id"]).toBe("API-SPECREPO-ADD");
    const added = res.json() as Repo;
    expect(added).toMatchObject({ url: remote("specs"), credential: "none", defaultBranch: "main", head: main, lastError: null });
    expect(await git(["--git-dir", cloneOf(added.id), "rev-parse", "--is-bare-repository"])).toBe("true");
    expect(await inClone(added.id, "main")).toBe(main);
    expect(await inClone(added.id, "spec/a")).toBe(draft);
  });

  it("a workspace has several; the same URL twice answers 409, also when both come at once; another workspace may attach it", async () => {
    await repo("one");
    await repo("two");
    await workspace("several");
    await workspace("other");
    const one = { url: remote("one"), credential: "none" };
    const two = { url: remote("two"), credential: "none" };
    await attached("several", one);
    const again = await add("several", one);
    expect(again.statusCode, again.body).toBe(409);
    const both = await Promise.all([add("several", two), add("several", two)]);
    expect(both.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    expect((await list("several")).repos.map((r) => r.url).sort()).toEqual([remote("one"), remote("two")]);
    await attached("other", one);
  });

  it("a token reaches a private repository; without it git's error is answered and nothing is kept", async () => {
    const head = await repo("private/secret");
    await workspace("token");
    const url = remote("private/secret");
    const anonymous = await add("token", { url, credential: "none" });
    expect(anonymous.statusCode, anonymous.body).toBe(422);
    expect(anonymous.json().error).toMatch(/^git: /);
    expect((await add("token", { url, credential: "token" })).statusCode).toBe(400);
    expect((await list("token")).repos).toEqual([]);
    expect(await attached("token", { url, credential: "token", token: TOKEN })).toMatchObject({ credential: "token", head });
  });

  it("a deploy key (API-SPECREPO-KEY) attaches over SSH once the forge has its public half; each repository gets its own", async () => {
    const head = await repo("keyed");
    await workspace("ssh");
    const body = { url: sshRemote("keyed"), credential: "ssh" };
    const made = await admin({ method: "POST", url: `${specRepos("ssh")}/key` });
    expect(made.statusCode, made.body).toBe(200);
    expect(made.headers["x-api-id"]).toBe("API-SPECREPO-KEY");
    const { publicKey } = made.json();
    expect(publicKey).toMatch(/^ssh-ed25519 [A-Za-z0-9+\/=]+/);
    expect(made.body).not.toMatch(/PRIVATE KEY/);
    // Not added on the forge yet: refused, and the key stays to be used.
    expect((await add("ssh", body)).statusCode).toBe(422);
    expect(await list("ssh")).toEqual({ repos: [], deployKey: publicKey });
    await writeFile(join(sshDir, "authorized"), `${publicKey}\n`);
    const added = await attached("ssh", body);
    expect(added).toMatchObject({ credential: "ssh", publicKey, head });
    expect((await list("ssh")).deployKey).toBeNull();
    // The attached repository keeps its key; the next one needs a new key.
    const next = (await admin({ method: "POST", url: `${specRepos("ssh")}/key` })).json().publicKey;
    expect(next).not.toBe(publicKey);
    expect((await list("ssh")).repos[0]!.publicKey).toBe(publicKey);
    const pushed = await push("keyed", "main", "Pushed after the attach.");
    expect((await github(await webhookOf("ssh", added.id), "main")).statusCode).toBe(202);
    await until(async () => (await inClone(added.id, "main")) === pushed, "the fetch with the deploy key");
  });

  it("keeps H7's guards: the URL's scheme, private hosts and HUB_GIT_MAX_MB", async () => {
    await workspace("guards");
    for (const url of ["file:///srv/specs.git", "ext::sh -c id", "http://git.example.com/s.git", "https://user:secret@git.example.com/s.git", "/srv/specs.git"]) {
      const res = await add("guards", { url, credential: "none" });
      expect(res.statusCode, `${url} ${res.body}`).toBe(400);
    }
    await repo("big", { "specs/A1-alpha/spec.md": SPEC, "blob.bin": randomBytes(3 * 1024 * 1024) });
    const guarded = await startHub(undefined, { keepDatabase: true, git: { caFile, pullInterval: 0 } });
    try {
      const res = await guarded.app.inject({ method: "POST", url: specRepos("guards"), payload: { url: remote("big"), credential: "none" } });
      // On SQLite the second hub has its own database, so the workspace is made there first.
      if (res.statusCode === 404) {
        expect((await guarded.app.inject({ method: "POST", url: "/api/workspaces", payload: { name: "guards" } })).statusCode).toBe(201);
      }
      const refused = await guarded.app.inject({ method: "POST", url: specRepos("guards"), payload: { url: remote("big"), credential: "none" } });
      expect(refused.statusCode, refused.body).toBe(400);
      expect(refused.json().error).toMatch(/private or loopback/);
    } finally {
      await guarded.close();
    }
    const small = await startHub(undefined, { keepDatabase: true, git: { allowPrivate: true, caFile, maxMb: 1, pullInterval: 0 } });
    try {
      expect((await small.app.inject({ method: "POST", url: "/api/workspaces", payload: { name: "small" } })).statusCode).toBe(201);
      const res = await small.app.inject({ method: "POST", url: specRepos("small"), payload: { url: remote("big"), credential: "none" } });
      expect(res.statusCode, res.body).toBe(413);
      expect((await small.app.inject({ method: "GET", url: specRepos("small") })).json().repos).toEqual([]);
      expect((await filesUnder(small.dataDir)).filter((f) => f.startsWith(".spec-repos/"))).toEqual([]);
    } finally {
      await small.close();
    }
  });
});

describe("US-H11.2/AC2 API-SPECREPO-LIST", () => {
  it("every member sees the repositories, only owners change them, a non-member gets 404, and no answer holds a credential", async () => {
    const head = await repo("private/listed");
    const url = remote("private/listed");
    const res = await add("w", { url, credential: "token", token: TOKEN });
    expect(res.statusCode, res.body).toBe(201);
    const { id } = res.json() as Repo;
    const { secret } = await webhookOf("w", id);
    const answers = [res.body];
    for (const send of [admin, as("editor"), as("viewer")]) {
      const got = await send({ method: "GET", url: specRepos("w") });
      expect(got.statusCode, got.body).toBe(200);
      expect(got.headers["x-api-id"]).toBe("API-SPECREPO-LIST");
      expect(got.json()).toEqual({
        repos: [{
          id, url, credential: "token", publicKey: null, defaultBranch: "main", head, lastFetchAt: expect.any(String), lastError: null,
          addedAt: expect.any(String), addedBy: expect.any(String),
        }],
        deployKey: null,
      });
      answers.push(got.body);
    }
    for (const body of answers) {
      for (const hidden of [TOKEN, BASIC, secret]) expect(body).not.toContain(hidden);
    }
    for (const who of ["editor", "viewer"] as const) {
      expect((await add("w", { url: remote("x"), credential: "none" }, as(who))).statusCode, who).toBe(403);
      expect((await remove("w", id, as(who))).statusCode, who).toBe(403);
      expect((await as(who)({ method: "GET", url: `${specRepos("w")}/${id}/webhook` })).statusCode, who).toBe(403);
    }
    const outsider = as("outsider");
    expect((await outsider({ method: "GET", url: specRepos("w") })).statusCode).toBe(404);
    expect((await add("w", { url, credential: "none" }, outsider)).statusCode).toBe(404);
    expect((await remove("w", id, outsider)).statusCode).toBe(404);
    expect((await list("w")).repos).toHaveLength(1);
  });

  it("the token is sealed in the database and in no file of the hub", async () => {
    await repo("private/sealed");
    await workspace("sealed");
    const { id } = await attached("sealed", { url: remote("private/sealed"), credential: "token", token: TOKEN });
    const rows = await hub.app.store.database.query<Record<string, unknown>>("SELECT * FROM spec_repos");
    const row = rows.find((r) => r.id === id)!;
    expect(row).toBeDefined();
    for (const hidden of [TOKEN, BASIC, (await webhookOf("sealed", id)).secret]) expect(JSON.stringify(row)).not.toContain(hidden);
    for (const file of await filesUnder(hub.dataDir)) {
      const bytes = await readFile(join(hub.dataDir, file));
      expect(bytes.includes(TOKEN) || bytes.includes(BASIC), file).toBe(false);
    }
  });
});

describe("US-H11.2/AC3 API-SPECREPO-WEBHOOK", () => {
  let added: Repo;
  let info: { path: string; secret: string };
  beforeAll(async () => {
    await repo("hooked");
    await workspace("hooks");
  });

  it("a signed push to any branch is fetched within seconds, and a branch deleted on the forge goes", async () => {
    added = await attached("hooks", { url: remote("hooked"), credential: "none" });
    info = await webhookOf("hooks", added.id);
    expect(info).toEqual({ path: `${specRepos("hooks")}/${added.id}/webhook`, secret: expect.stringMatching(/^[0-9a-f]{64}$/) });
    const draft = await push("hooked", "spec/b", "A branch.");
    const res = await github(info, "spec/b");
    expect(res.statusCode, res.body).toBe(202);
    expect(res.headers["x-api-id"]).toBe("API-SPECREPO-WEBHOOK");
    expect(res.json()).toEqual({ queued: true });
    await until(async () => (await inClone(added.id, "spec/b")) === draft, "the pushed branch");

    const head = await push("hooked", "main", "The default branch.");
    expect((await github(info, "main")).json()).toEqual({ queued: true });
    await until(async () => (await list("hooks")).repos[0]!.head === head, "the new head");
    const [now] = (await list("hooks")).repos;
    expect(now!.lastFetchAt > added.lastFetchAt).toBe(true);

    await git(["update-ref", "-d", "refs/heads/spec/b"], bare("hooked"));
    await publish("hooked");
    expect((await github(info, "spec/b")).statusCode).toBe(202);
    await until(async () => (await inClone(added.id, "spec/b")) === "", "the deleted branch");
  });

  it("takes GitLab's token and Gitea's signature too", async () => {
    const body = JSON.stringify({ ref: "refs/heads/spec/c" });
    let head = await push("hooked", "spec/c", "By GitLab.");
    expect((await hook(info.path, { "x-gitlab-event": "Push Hook", "x-gitlab-token": info.secret }, body)).json()).toEqual({ queued: true });
    await until(async () => (await inClone(added.id, "spec/c")) === head, "GitLab's push");
    head = await push("hooked", "spec/c", "By Gitea.");
    expect((await hook(info.path, { "x-gitea-event": "push", "x-gitea-signature": hmac(info.secret, body) }, body)).json()).toEqual({ queued: true });
    await until(async () => (await inClone(added.id, "spec/c")) === head, "Gitea's push");
  });

  it("a bad or missing signature answers 401 and fetches nothing; an event that isn't a push is ignored", async () => {
    // The fetch of the test above saves its time only after the clone has the branch: wait until that has settled.
    let before = (await list("hooks")).repos[0]!;
    await until(async () => {
      const last = before.lastFetchAt;
      await sleep(500);
      before = (await list("hooks")).repos[0]!;
      return before.lastFetchAt === last;
    }, "the last fetch to be saved");
    await push("hooked", "spec/d", "Not fetched.");
    const body = JSON.stringify({ ref: "refs/heads/spec/d" });
    const refused: Record<string, string>[] = [
      {}, { "x-hub-signature-256": `sha256=${hmac("wrong", body)}` }, { "x-hub-signature-256": `sha256=${hmac(info.secret, `${body} `)}` },
      { "x-gitea-signature": hmac("wrong", body) }, { "x-gitlab-token": "wrong" },
    ];
    for (const headers of refused) expect((await hook(info.path, headers, body)).statusCode, JSON.stringify(headers)).toBe(401);
    // An unknown repository, or one of another workspace, is told apart from a bad signature by nothing.
    for (const path of [`${specRepos("hooks")}/none/webhook`, `${specRepos("w")}/${added.id}/webhook`]) {
      expect((await hook(path, { "x-gitlab-token": info.secret }, body)).statusCode, path).toBe(401);
    }
    const ping = JSON.stringify({ zen: "Keep it simple." });
    const pinged = await hook(info.path, { "x-github-event": "ping", "x-hub-signature-256": `sha256=${hmac(info.secret, ping)}` }, ping);
    expect(pinged.statusCode, pinged.body).toBe(202);
    expect(pinged.json()).toMatchObject({ queued: false });
    await sleep(800);
    expect((await list("hooks")).repos[0]).toEqual(before);
    expect(await inClone(added.id, "spec/d")).toBe("");
  });
});

describe("US-H11.2/AC4 a failed fetch", () => {
  it("keeps the last commit and time, shows git's error with the credential masked, and clears it on the next good fetch", async () => {
    await repo("private/flaky");
    await workspace("flaky");
    const added = await attached("flaky", { url: remote("private/flaky"), credential: "token", token: TOKEN });
    const info = await webhookOf("flaky", added.id);
    refusing = true;
    try {
      expect((await github(info, "main")).statusCode).toBe(202);
      await until(async () => (await list("flaky")).repos[0]!.lastError !== null, "the failed fetch");
    } finally {
      refusing = false;
    }
    const failed = (await list("flaky")).repos[0]!;
    expect(failed).toMatchObject({ head: added.head, lastFetchAt: added.lastFetchAt, defaultBranch: "main" });
    expect(failed.lastError).toMatch(/remote error: refused/);
    expect(failed.lastError).not.toContain(TOKEN);
    expect(failed.lastError).not.toContain(BASIC);
    expect(await inClone(added.id, "main")).toBe(added.head);

    const head = await push("private/flaky", "main", "Back again.");
    expect((await github(info, "main")).statusCode).toBe(202);
    await until(async () => (await list("flaky")).repos[0]!.head === head, "the next fetch");
    expect((await list("flaky")).repos[0]!.lastError).toBeNull();
  });

  it("an attach that fails masks the credential too", async () => {
    await workspace("masked");
    refusing = true;
    try {
      const res = await add("masked", { url: remote("private/flaky"), credential: "token", token: TOKEN });
      expect(res.statusCode, res.body).toBe(422);
      expect(res.json().error).toMatch(/remote error: refused/);
      expect(res.body).not.toContain(TOKEN);
      expect(res.body).not.toContain(BASIC);
    } finally {
      refusing = false;
    }
  });
});

describe("US-H11.2/AC5 API-SPECREPO-REMOVE", () => {
  it("deletes the clone, the credential and the row, leaves the other repositories, and changes nothing on the forge", async () => {
    await repo("private/gone");
    await repo("stays");
    await workspace("rm");
    const gone = await attached("rm", { url: remote("private/gone"), credential: "token", token: TOKEN });
    const stays = await attached("rm", { url: remote("stays"), credential: "none" });
    const info = await webhookOf("rm", gone.id);
    const refs = await git(["for-each-ref"], bare("private/gone"));
    // By another workspace's address it is not found.
    expect((await remove("w", gone.id)).statusCode).toBe(404);
    expect(await exists(cloneOf(gone.id))).toBe(true);

    const res = await remove("rm", gone.id);
    expect(res.statusCode, res.body).toBe(204);
    expect(res.headers["x-api-id"]).toBe("API-SPECREPO-REMOVE");
    expect((await list("rm")).repos.map((r) => r.id)).toEqual([stays.id]);
    expect((await filesUnder(hub.dataDir)).filter((f) => f.includes(gone.id))).toEqual([]);
    expect(await exists(cloneOf(gone.id))).toBe(false);
    expect(await exists(cloneOf(stays.id))).toBe(true);
    const rows = await hub.app.store.database.query<{ id: string }>("SELECT id FROM spec_repos");
    expect(rows.map((r) => r.id)).toContain(stays.id);
    expect(rows.map((r) => r.id)).not.toContain(gone.id);
    expect((await github(info, "main")).statusCode).toBe(401);
    expect((await remove("rm", gone.id)).statusCode).toBe(404);

    expect(await git(["for-each-ref"], bare("private/gone"))).toBe(refs);
    expect([...methods]).toEqual(["GET"]);
    // It can be attached again.
    await attached("rm", { url: remote("private/gone"), credential: "token", token: TOKEN });
  });

  it("a workspace in the trash keeps its clones; deleted for good, they go", async () => {
    await repo("trashed");
    await workspace("bin");
    const { id } = await attached("bin", { url: remote("trashed"), credential: "none" });
    const trashed = await admin({ method: "DELETE", url: "/api/workspaces/bin" });
    expect(trashed.statusCode, trashed.body).toBe(200);
    expect(await exists(cloneOf(id))).toBe(true);
    const purged = await admin({ method: "DELETE", url: `/api/trash/${trashed.json().id}` });
    expect(purged.statusCode, purged.body).toBeLessThan(300);
    expect(await exists(cloneOf(id))).toBe(false);
  });
});

describe("US-H11.2/AC6 the workspace's H7 source and guides", () => {
  it("stay byte for byte as they were when a spec repository, even the same one, is attached and removed", async () => {
    await repo("both", { "index.md": "# Home\n", "specs/A1-alpha/spec.md": SPEC });
    await workspace("h7");
    const source = `/api/workspaces/h7/source`;
    const set = await admin({ method: "PUT", url: source, payload: { url: remote("both"), credential: "none" } });
    expect(set.statusCode, set.body).toBe(200);
    const state = async () => {
      const answers = [source, `${source}/events`, "/api/workspaces/h7/guides"].map(async (url) => (await admin({ method: "GET", url })).json());
      const dir = join(hub.dataDir, "h7");
      const files = (await filesUnder(dir)).map(async (f) => [f, sha256(await readFile(join(dir, f)))]);
      return { answers: await Promise.all(answers), files: await Promise.all(files) };
    };
    await state();
    const before = await state();
    const { id } = await attached("h7", { url: remote("both"), credential: "none" });
    expect(await state()).toEqual(before);
    expect((await remove("h7", id)).statusCode).toBe(204);
    expect(await state()).toEqual(before);
  });
});

describe("US-H11.2/AC3 the schedule", () => {
  it("every HUB_GIT_PULL_INTERVAL each repository is fetched by itself, all its branches", async () => {
    await hub.close();
    hub = await startHub(undefined, { git: { allowPrivate: true, caFile, pullInterval: 0.3 } });
    await repo("timed");
    await repo("timed-too");
    await workspace("s");
    const ids: Record<string, string> = {};
    for (const name of ["timed", "timed-too"]) ids[name] = (await attached("s", { url: remote(name), credential: "none" })).id;
    for (const [name, id] of Object.entries(ids)) {
      const draft = await push(name, "spec/new", "A new branch.");
      await until(async () => (await inClone(id, "spec/new")) === draft, `the scheduled fetch of ${name}`);
      const head = await push(name, "main", "A new head.");
      await until(async () => (await list("s")).repos.find((r) => r.id === id)?.head === head, `the new head of ${name}`);
    }
  }, 40_000);
});
