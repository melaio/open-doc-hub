// US-H7.5 — a git repo as the workspace's source, against local bare repos that git http-backend serves over HTTPS (a
// self-signed certificate the hub is told to trust) on a hub with HUB_GIT_ALLOW_PRIVATE=1: the deploy key, the access test
// and the attach (AC1, AC2), what API-SOURCE-GET answers and how the credential is kept (AC3), the URL, host and size
// guards (AC4), detaching (AC5), and who may call each endpoint (AC6).
import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ACCESS } from "../src/auth/roles";
import { configFromEnv, DEFAULT_GIT_MAX_MB } from "../src/config";
import { exists } from "../src/storage/files";
import { addUser, filesUnder, login, startHub, withSession, type Hub, type Send, type Session } from "./hub";

const run = promisify(execFile);
const TOKEN = "glpat-test-token-0123456789";
const BASIC = `Basic ${Buffer.from(`x-access-token:${TOKEN}`).toString("base64")}`;
const GIT_ENV = {
  ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Docs", GIT_AUTHOR_EMAIL: "docs@example.test", GIT_COMMITTER_NAME: "Docs", GIT_COMMITTER_EMAIL: "docs@example.test",
};
const MD = { "content-type": "text/markdown" };
type Who = "editor" | "viewer";

let root = "";
let repos = "";
let caFile = "";
let server: Server;
let base = "";
let hub: Hub;
const heads: Record<string, { main: string; release?: string }> = {};
const sessions = {} as Record<Who, Session>;

const git = async (args: string[], cwd?: string): Promise<string> =>
  (await run("git", args, { cwd, env: GIT_ENV, maxBuffer: 64 * 1024 * 1024 })).stdout;
const remote = (name: string): string => `${base}/${name}.git`;
const src = (ws: string): string => `/api/workspaces/${ws}/source`;
type Node = { kind: string; title: string; children?: Node[] };
const titles = (nodes: Node[]): string[] => nodes.flatMap((n) => [n.title, ...titles(n.children ?? [])]);
const admin: Send = (o) => hub.app.inject(o);
const as = (who: Who): Send => (o: InjectOptions) => hub.raw(withSession(sessions[who], o));

/** A bare repo `<name>.git` whose main branch holds `files` (and a release branch `release`, if given); its heads. */
async function repo(name: string, files: Record<string, string | Buffer>, release?: Record<string, string>): Promise<{ main: string; release?: string }> {
  const work = join(root, "work", name);
  await mkdir(work, { recursive: true });
  await git(["init", "-q", "-b", "main"], work);
  const commit = async (set: Record<string, string | Buffer>): Promise<string> => {
    for (const [file, body] of Object.entries(set)) {
      await mkdir(dirname(join(work, file)), { recursive: true });
      await writeFile(join(work, file), body);
    }
    await git(["add", "-A"], work);
    await git(["commit", "-q", "-m", "docs"], work);
    return (await git(["rev-parse", "HEAD"], work)).trim();
  };
  const main = await commit(files);
  let other: string | undefined;
  if (release) {
    await git(["checkout", "-q", "-b", "release"], work);
    other = await commit(release);
    await git(["checkout", "-q", "main"], work);
  }
  const bare = join(repos, `${name}.git`);
  await mkdir(dirname(bare), { recursive: true });
  await git(["clone", "-q", "--bare", work, bare]);
  return other ? { main, release: other } : { main };
}

/** git's smart HTTP (git http-backend as a CGI) over HTTPS; repos under private/ ask for TOKEN as Basic credentials. */
function gitServer(key: Buffer, cert: Buffer): Server {
  return createServer({ key, cert }, (req, res) => {
    const url = new URL(req.url ?? "/", "https://127.0.0.1");
    if (url.pathname.startsWith("/private/") && req.headers.authorization !== BASIC) {
      res.writeHead(401, { "www-authenticate": 'Basic realm="docs"' });
      res.end();
      return;
    }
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

async function workspace(send: Send, name: string): Promise<void> {
  const res = await send({ method: "POST", url: "/api/workspaces", payload: { name } });
  expect(res.statusCode, res.body).toBe(201);
}

async function page(send: Send, ws: string, path: string, text: string): Promise<void> {
  const res = await send({ method: "PUT", url: `/api/workspaces/${ws}/guides/${path}`, headers: { ...MD, "if-none-match": "*" }, payload: text });
  expect(res.statusCode, res.body).toBe(201);
}

const tree = async (send: Send, ws: string): Promise<Node[]> => (await send({ method: "GET", url: `/api/workspaces/${ws}/guides` })).json().tree;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "beepost-hub-git-test-"));
  repos = join(root, "repos");
  await mkdir(repos, { recursive: true });
  const key = join(root, "tls.key");
  caFile = join(root, "tls.crt");
  await run("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1,DNS:localhost",
    "-keyout", key, "-out", caFile, "-days", "1",
  ]);
  heads.docs = await repo("docs", {
    "README.md": "# Acme repo\n\nNot a guide: outside docs/.\n",
    "docs/01-getting-started/README.md": "# Getting started\n\nWelcome.\n",
    "docs/01-getting-started/install.md": "# Install the CLI\n\nRun it.\n",
    "docs/02-reference.md": "# Reference\n",
  }, { "docs/02-reference.md": "# Reference (release)\n" });
  heads.plain = await repo("plain", { "index.md": "# Home\n", "guide.md": "# Guide\n" });
  heads.secret = await repo("private/secret", { "index.md": "# Secret docs\n" });
  heads.big = await repo("big", { "index.md": "# Big\n", "blob.bin": randomBytes(3 * 1024 * 1024) });
  server = gitServer(await readFile(key), await readFile(caFile));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `https://127.0.0.1:${(server.address() as AddressInfo).port}`;
  hub = await startHub(undefined, { git: { allowPrivate: true, caFile } });
  await workspace(admin, "w");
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

describe("US-H7.5/AC1 SCR-MANAGE-SOURCES: deploy key and API-SOURCE-TEST", () => {
  it("an owner generates an SSH deploy key and sees its public half to copy, never the private one", async () => {
    await workspace(admin, "keyed");
    const res = await admin({ method: "POST", url: `${src("keyed")}/key` });
    expect(res.statusCode, res.body).toBe(200);
    const { publicKey } = res.json();
    expect(publicKey).toMatch(/^ssh-ed25519 [A-Za-z0-9+\/=]+ beepost-hub keyed$/);
    const got = await admin({ method: "GET", url: src("keyed") });
    expect(got.json()).toEqual({ source: null, deployKey: publicKey });
    expect(got.body).not.toMatch(/PRIVATE KEY/);
  });

  it("checks access and answers the branch's head commit (default: the remote's default branch) without writing anything", async () => {
    await workspace(admin, "probe");
    const before = await filesUnder(hub.dataDir);
    const test = (body: Record<string, unknown>) => admin({ method: "POST", url: `${src("probe")}/test`, payload: { url: remote("docs"), credential: "none", ...body } });
    const main = await test({});
    expect(main.statusCode, main.body).toBe(200);
    expect(main.json()).toEqual({ branch: "main", defaultBranch: "main", head: heads.docs!.main });
    const release = await test({ branch: "release", folder: "docs/" });
    expect(release.json()).toEqual({ branch: "release", defaultBranch: "main", head: heads.docs!.release });
    const missing = await test({ branch: "nope" });
    expect(missing.statusCode).toBe(422);
    expect(missing.json().error).toMatch(/no branch nope/);
    expect(await filesUnder(hub.dataDir)).toEqual(before);
    expect((await admin({ method: "GET", url: src("probe") })).json()).toEqual({ source: null, deployKey: null });
  });

  it("an HTTPS token reaches a private repo; without it the test fails", async () => {
    const test = (body: Record<string, unknown>) => admin({ method: "POST", url: `${src("probe")}/test`, payload: { url: remote("private/secret"), ...body } });
    const anonymous = await test({ credential: "none" });
    expect(anonymous.statusCode).toBe(422);
    expect(anonymous.json().error).toMatch(/^git: /);
    expect((await test({ credential: "token" })).statusCode).toBe(400);
    const withToken = await test({ credential: "token", token: TOKEN });
    expect(withToken.statusCode, withToken.body).toBe(200);
    expect(withToken.json().head).toBe(heads.secret!.main);
  });
});

describe("US-H7.5/AC2 API-SOURCE-SET", () => {
  it("clones the branch into the guides folder and the Content tree shows the repo's pages from its folder", async () => {
    const res = await admin({ method: "PUT", url: src("w"), payload: { url: remote("docs"), folder: "docs/", credential: "none" } });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ url: remote("docs"), branch: "main", folder: "docs", head: heads.docs!.main });
    const t = await tree(admin, "w");
    expect(t[0]).toMatchObject({ kind: "group", title: "Getting started" });
    expect(titles(t)).toEqual(expect.arrayContaining(["Getting started", "Install the CLI", "Reference"]));
    expect(titles(t)).not.toContain("Acme repo");
    const guides = join(hub.dataDir, "w", "guides");
    expect(await exists(join(guides, ".git"))).toBe(true);
    // The hub's own state (.beepost-hub/editors.json) stays out of git: US-H7.7 commits the new page and nothing else.
    await page(admin, "w", "notes", "# Notes\n");
    expect(await readFile(join(guides, ".git", "info", "exclude"), "utf8")).toContain(".beepost-hub/");
    expect(await exists(join(guides, "docs", ".beepost-hub", "editors.json"))).toBe(true);
    expect(await git(["status", "--porcelain", "--untracked-files=all"], guides)).toBe("");
    expect(await git(["show", "--name-only", "--format=", "HEAD"], guides)).toBe("docs/notes.md\n");
  });

  it("on a guides folder with pages answers 409, and with confirm moves them to the trash (H3.2)", async () => {
    await workspace(admin, "held");
    await page(admin, "held", "old", "# Old\n");
    const body = { url: remote("plain"), credential: "none" };
    const refused = await admin({ method: "PUT", url: src("held"), payload: body });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ pages: 1, files: 0 });
    expect(titles(await tree(admin, "held"))).toEqual(["Old"]);
    expect(await exists(join(hub.dataDir, "held", "guides", ".git"))).toBe(false);
    const confirmed = await admin({ method: "PUT", url: src("held"), payload: { ...body, confirm: true } });
    expect(confirmed.statusCode, confirmed.body).toBe(200);
    expect(titles(await tree(admin, "held"))).toEqual(expect.arrayContaining(["Home", "Guide"]));
    expect(titles(await tree(admin, "held"))).not.toContain("Old");
    const items = (await admin({ method: "GET", url: "/api/trash" })).json().items as { kind: string; name: string; workspace: string }[];
    expect(items).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "guide", name: "old", workspace: "held" })]));
  });

  it("an empty guides folder is attached without asking; a second attach answers 409", async () => {
    await workspace(admin, "again");
    const body = { url: remote("plain"), credential: "none" };
    expect((await admin({ method: "PUT", url: src("again"), payload: body })).statusCode).toBe(200);
    const second = await admin({ method: "PUT", url: src("again"), payload: body });
    expect(second.statusCode).toBe(409);
    expect(second.json().error).toMatch(/detach it first/);
  });
});

describe("US-H7.5/AC3 API-SOURCE-GET and the stored credential", () => {
  it("answers the source and its sync state, never the token; the token is sealed by SecretService and in no file", async () => {
    await workspace(admin, "sealed");
    const url = remote("private/secret");
    const set = await admin({ method: "PUT", url: src("sealed"), payload: { url, credential: "token", token: TOKEN } });
    expect(set.statusCode, set.body).toBe(200);
    const got = await admin({ method: "GET", url: src("sealed") });
    expect(got.json()).toEqual({
      source: {
        url, branch: "main", folder: null, credential: "token", publicKey: null, lastPullAt: expect.any(String), lastPushAt: null,
        head: heads.secret!.main, lastError: null, warning: null, attachedAt: expect.any(String), attachedBy: expect.any(String),
      },
      deployKey: null,
    });
    expect(got.body).not.toContain(TOKEN);
    const database = hub.app.store.database;
    const rows = await database.query<{ url: string; token: string | null; private_key: string | null; key_id: string | null }>(
      "SELECT url, token, private_key, key_id FROM docs_sources",
    );
    const row = rows.find((r) => r.url === url)!;
    expect(row.token).toBeTruthy();
    expect(row.token).not.toContain(TOKEN);
    expect(Buffer.from(row.token!, "base64").toString("latin1")).not.toContain(TOKEN);
    expect(row.key_id).toBe(hub.app.store.secrets.cipher.keyId);
    // Never in a git remote URL or any other file on disk (the clone's .git/config included).
    for (const file of await filesUnder(hub.dataDir)) {
      expect((await readFile(join(hub.dataDir, file))).includes(TOKEN), file).toBe(false);
    }
    // The deploy key of AC1: sealed too, its private half never answered.
    const keyed = rows.find((r) => r.private_key !== null && r.url === "")!;
    expect(keyed.private_key).not.toMatch(/PRIVATE KEY/);
    expect(Buffer.from(keyed.private_key!, "base64").toString("latin1")).not.toMatch(/PRIVATE KEY/);
  });
});

describe("US-H7.5/AC4 URL, host and size guards", () => {
  it("HUB_GIT_ALLOW_PRIVATE is off and HUB_GIT_MAX_MB is 200 unless set", () => {
    expect(configFromEnv({}).gitAllowPrivate).toBe(false);
    expect(configFromEnv({ HUB_GIT_ALLOW_PRIVATE: "1" }).gitAllowPrivate).toBe(true);
    expect(configFromEnv({}).gitMaxMb).toBe(DEFAULT_GIT_MAX_MB);
    expect(DEFAULT_GIT_MAX_MB).toBe(200);
    expect(configFromEnv({ HUB_GIT_MAX_MB: "5" }).gitMaxMb).toBe(5);
  });

  it.each([
    "file:///srv/docs.git", "ext::sh -c touch% /tmp/pwned", "ext::ssh", "ftp://git.example.com/docs.git", "http://git.example.com/docs.git",
    "git://git.example.com/docs.git", "https://user:secret@git.example.com/docs.git", "-uhttps://git.example.com/x", "/srv/docs.git", "../docs.git",
  ])("%s answers 400 on API-SOURCE-TEST and API-SOURCE-SET", async (url) => {
    await workspace(admin, `u${Math.random().toString(36).slice(2, 8)}`).catch(() => undefined);
    for (const req of [{ method: "POST" as const, url: `${src("probe")}/test` }, { method: "PUT" as const, url: src("probe") }]) {
      const res = await admin({ ...req, payload: { url, credential: "none" } });
      expect(res.statusCode, res.body).toBe(400);
    }
    expect((await admin({ method: "GET", url: src("probe") })).json().source).toBeNull();
  });

  it("a host resolving to a private or loopback address answers 400 unless HUB_GIT_ALLOW_PRIVATE=1", async () => {
    const resolve = async (host: string) => [{ address: host === "intranet.example.test" ? "10.1.2.3" : "203.0.113.9", family: 4 }];
    const guarded = await startHub(undefined, { keepDatabase: true, git: { caFile, resolve } });
    try {
      const send: Send = (o) => guarded.app.inject(o);
      await workspace(send, "guarded");
      for (const url of [remote("docs"), "https://intranet.example.test/docs.git", "git@intranet.example.test:acme/docs.git", "ssh://git@[::1]/docs.git", "https://169.254.169.254/latest"]) {
        for (const req of [{ method: "POST" as const, url: `${src("guarded")}/test` }, { method: "PUT" as const, url: src("guarded") }]) {
          const res = await send({ ...req, payload: { url, credential: "none" } });
          expect(res.statusCode, `${url} ${res.body}`).toBe(400);
          expect(res.json().error).toMatch(/private or loopback/);
        }
      }
    } finally {
      await guarded.close();
    }
  });

  it("a repo over HUB_GIT_MAX_MB stops the clone with 413 and leaves the guides folder as it was", async () => {
    const small = await startHub(undefined, { keepDatabase: true, git: { allowPrivate: true, caFile, maxMb: 1 } });
    try {
      const send: Send = (o) => small.app.inject(o);
      await workspace(send, "small");
      await page(send, "small", "kept", "# Kept\n");
      const before = await filesUnder(join(small.dataDir, "small"));
      const res = await send({ method: "PUT", url: src("small"), payload: { url: remote("big"), credential: "none", confirm: true } });
      expect(res.statusCode, res.body).toBe(413);
      expect(res.json().error).toMatch(/HUB_GIT_MAX_MB/);
      expect(await filesUnder(join(small.dataDir, "small"))).toEqual(before);
      expect(titles(await tree(send, "small"))).toEqual(["Kept"]);
      expect((await send({ method: "GET", url: src("small") })).json().source).toBeNull();
      const left = (await filesUnder(small.dataDir)).filter((f) => f.startsWith(".git-sources/") && f.includes("/clone-"));
      expect(left).toEqual([]);
    } finally {
      await small.close();
    }
  });
});

describe("US-H7.5/AC5 API-SOURCE-DELETE", () => {
  it("detaches the repo: the files stay as plain guides, .git is removed, and the workspace works as one with no repo", async () => {
    await workspace(admin, "detach");
    expect((await admin({ method: "PUT", url: src("detach"), payload: { url: remote("docs"), folder: "docs", credential: "none" } })).statusCode).toBe(200);
    const shown = titles(await tree(admin, "detach"));
    const res = await admin({ method: "DELETE", url: src("detach") });
    expect(res.statusCode, res.body).toBe(204);
    const guides = join(hub.dataDir, "detach", "guides");
    expect(await exists(join(guides, ".git"))).toBe(false);
    expect(await exists(join(guides, "01-getting-started", "README.md"))).toBe(true);
    expect(await exists(join(guides, "README.md"))).toBe(false);
    expect(titles(await tree(admin, "detach"))).toEqual(shown);
    expect((await admin({ method: "GET", url: src("detach") })).json()).toEqual({ source: null, deployKey: null });
    await page(admin, "detach", "after", "# After\n");
    expect(await exists(join(guides, "after.md"))).toBe(true);
    expect((await admin({ method: "DELETE", url: src("detach") })).statusCode).toBe(404);
  });
});

describe("US-H7.5/AC6 roles, X-Api-Id, ACCESS and the table", () => {
  it("editors and viewers see the source read-only and get 403 on API-SOURCE-SET, API-SOURCE-TEST, API-SOURCE-DELETE", async () => {
    for (const who of ["editor", "viewer"] as const) {
      const send = as(who);
      const got = await send({ method: "GET", url: src("w") });
      expect(got.statusCode, `${who} ${got.body}`).toBe(200);
      expect(got.json().source).toMatchObject({ url: remote("docs"), folder: "docs" });
      const body = { url: remote("plain"), credential: "none", confirm: true };
      expect((await send({ method: "POST", url: `${src("w")}/test`, payload: body })).statusCode, who).toBe(403);
      expect((await send({ method: "PUT", url: src("w"), payload: body })).statusCode, who).toBe(403);
      expect((await send({ method: "DELETE", url: src("w") })).statusCode, who).toBe(403);
      expect((await send({ method: "POST", url: `${src("w")}/key` })).statusCode, who).toBe(403);
    }
    expect((await admin({ method: "GET", url: src("w") })).json().source).toMatchObject({ url: remote("docs") });
  });

  it("each endpoint answers X-Api-Id in a dev build, none in a release build, and has its row in ACCESS", async () => {
    expect(ACCESS).toMatchObject({
      "API-SOURCE-GET": "viewer", "API-SOURCE-KEY": "owner", "API-SOURCE-TEST": "owner", "API-SOURCE-SET": "owner", "API-SOURCE-DELETE": "owner",
    });
    await workspace(admin, "ids");
    const bad = { url: "file:///srv/docs.git" };
    const calls: [string, InjectOptions, number][] = [
      ["API-SOURCE-GET", { method: "GET", url: src("ids") }, 200],
      ["API-SOURCE-KEY", { method: "POST", url: `${src("ids")}/key` }, 200],
      ["API-SOURCE-TEST", { method: "POST", url: `${src("ids")}/test`, payload: bad }, 400],
      ["API-SOURCE-SET", { method: "PUT", url: src("ids"), payload: bad }, 400],
      ["API-SOURCE-DELETE", { method: "DELETE", url: src("ids") }, 404],
    ];
    for (const [id, req, status] of calls) {
      const res = await admin(req);
      expect(res.statusCode, `${id} ${res.body}`).toBe(status);
      expect(res.headers["x-api-id"]).toBe(id);
    }
    const release = await startHub(undefined, { keepDatabase: true, dev: false });
    try {
      const send: Send = (o) => release.app.inject(o);
      await workspace(send, "rel");
      const res = await send({ method: "GET", url: src("rel") });
      expect(res.statusCode).toBe(200);
      expect(res.headers["x-api-id"]).toBeUndefined();
    } finally {
      await release.close();
    }
  });

  it("the git_sources table is created on this database (CI runs the file on SQLite and on Postgres)", async () => {
    const database = hub.app.store.database;
    expect(["sqlite", "postgres"]).toContain(database.dialect);
    const rows = await database.query<{ workspace_id: string; state: string }>("SELECT workspace_id, state FROM docs_sources");
    expect(rows.some((r) => r.state === "attached")).toBe(true);
  });
});
