// US-H7.7 — every guide write on an attached workspace is a commit by the hub user and a push, against a local bare repo
// that git http-backend serves over HTTPS (a self-signed certificate the hub trusts) on a hub with HUB_GIT_ALLOW_PRIVATE=1.
// A second clone (the laptop) pushes to the same bare repo between the hub's reads and its saves, and once at the same
// time. AC1: one commit per API-GUIDE-SAVE, -ASSET-UPLOAD, -MOVE, -DELETE; AC2: the rebase after a non-fast-forward; AC3:
// a conflict's 409 and its resolution; AC4: a remote that is down (the git server answers 503); AC5: no hub state in a
// commit; AC6: no git command on a workspace with no repo (runGit is wrapped to record its calls).
// US-H12.4 — the same source turned read only in the hub: refused while commits wait to be pushed (AC5), and what still
// works once it is on (AC4).
import { execFile, spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { exists } from "../src/storage/files";
import { login, setRole, sha256, startHub, withSession, type Hub, type Send, type Session } from "./hub";

/** Every git command the hub runs, by its arguments (AC4: no force; AC6: none at all). */
const gitCalls = vi.hoisted(() => [] as string[][]);
vi.mock("../src/git/run", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/git/run")>();
  return {
    ...real,
    runGit: (args: string[], opts?: Parameters<typeof real.runGit>[1]) => {
      gitCalls.push(args);
      return real.runGit(args, opts);
    },
  };
});

const run = promisify(execFile);
const GIT_ENV = {
  ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Laptop", GIT_AUTHOR_EMAIL: "laptop@example.test", GIT_COMMITTER_NAME: "Laptop", GIT_COMMITTER_EMAIL: "laptop@example.test",
};
const MD = { "content-type": "text/markdown" };
const ANN = { email: "ann@hub.test", password: "ann@hub.test-password", name: "Ann Editor" };
const AUTHOR = "Ann Editor <ann@hub.test>";
const COMMITTER = "Beepost Hub <hub@beepost-hub.invalid>";
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
const GUIDE = ["# Guide", "", "Line one.", "", "Two.", "", "Three.", "", "Four.", "", "Five.", "", "Line six.", ""].join("\n");

let root = "";
let repos = "";
let caFile = "";
let server: Server;
let base = "";
let hub: Hub;
let ann: Session;
/** AC4: while the remote is down, the git server answers 503 to everything. */
let down = false;
/** AC2: how long the git server waits before it answers each request. */
let lag = 0;

const git = async (args: string[], cwd?: string): Promise<string> =>
  (await run("git", args, { cwd, env: GIT_ENV, maxBuffer: 64 * 1024 * 1024 })).stdout;
const bare = (): string => join(repos, "docs.git");
const laptop = (): string => join(root, "laptop");
const guides = (ws = "w"): string => join(hub.dataDir, ws, "guides");
const remoteGit = (args: string[]) => git(["--git-dir", bare(), ...args]);
const remoteHead = async (): Promise<string> => (await remoteGit(["rev-parse", "main"])).trim();
const hubHead = async (): Promise<string> => (await git(["rev-parse", "HEAD"], guides())).trim();
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const admin: Send = (o) => hub.app.inject(o);
const ed: Send = (o: InjectOptions) => hub.raw(withSession(ann, o));
const guideUrl = (ws: string, page: string): string => `/api/workspaces/${ws}/guides/${page}`;
const source = async () => (await admin({ method: "GET", url: "/api/workspaces/w/source" })).json().source;

async function read(page: string, ws = "w"): Promise<{ text: string; etag: string }> {
  const res = await ed({ method: "GET", url: guideUrl(ws, page) });
  expect(res.statusCode, res.body).toBe(200);
  return { text: res.json().text, etag: String(res.headers.etag) };
}
const save = (page: string, text: string, etag: string, ws = "w") =>
  ed({ method: "PUT", url: guideUrl(ws, page), headers: { ...MD, "if-match": etag }, payload: text });

/** A commit from the laptop on the remote's latest main, pushed (taking the remote's new commits first when refused): its id. */
async function laptopPush(files: Record<string, string | ((old: string) => string)>): Promise<string> {
  const work = laptop();
  await git(["pull", "-q", "--rebase", bare(), "main"], work);
  for (const [file, body] of Object.entries(files)) {
    const abs = join(work, file);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, typeof body === "string" ? body : body(await readFile(abs, "utf8")));
  }
  await git(["add", "-A"], work);
  await git(["commit", "-q", "-m", `laptop: ${Object.keys(files).join(", ")}`], work);
  for (let i = 0; ; i++) {
    try {
      await git(["push", "-q", bare(), "HEAD:refs/heads/main"], work);
      return (await git(["rev-parse", "HEAD"], work)).trim();
    } catch (e) {
      if (i >= 4) throw e;
      await sleep(100);
      await git(["pull", "-q", "--rebase", bare(), "main"], work);
    }
  }
}

/** The remote's last commit on main. */
async function lastCommit(): Promise<{ author?: string; committer?: string; subject?: string; id?: string }> {
  const [author, committer, subject, id] = (await remoteGit(["log", "-1", "--format=%an <%ae>%n%cn <%ce>%n%s%n%H", "main"])).trim().split("\n");
  return { author, committer, subject, id };
}

/** AC1: the remote's main is one commit after `before`, authored by Ann, committed by the hub, named `subject`: the hub's HEAD. */
async function oneCommit(before: string, subject: string): Promise<void> {
  expect((await remoteGit(["rev-list", "--count", `${before}..main`])).trim()).toBe("1");
  const last = await lastCommit();
  expect(last).toMatchObject({ author: AUTHOR, committer: COMMITTER, subject });
  expect(await hubHead()).toBe(last.id);
}

/** git's smart HTTP (git http-backend as a CGI) over HTTPS; REMOTE_USER turns receive-pack (push) on. */
function gitServer(key: Buffer, cert: Buffer): Server {
  return createServer({ key, cert }, async (req, res) => {
    if (lag) await sleep(lag);
    if (down) {
      req.resume();
      res.writeHead(503);
      res.end("down");
      return;
    }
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
  root = await mkdtemp(join(tmpdir(), "beepost-hub-push-test-"));
  repos = join(root, "repos");
  await mkdir(repos, { recursive: true });
  const key = join(root, "tls.key");
  caFile = join(root, "tls.crt");
  await run("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1,DNS:localhost",
    "-keyout", key, "-out", caFile, "-days", "1",
  ]);
  const work = laptop();
  await mkdir(join(work, "docs"), { recursive: true });
  await git(["init", "-q", "-b", "main"], work);
  await writeFile(join(work, "README.md"), "# Acme repo\n");
  await writeFile(join(work, "docs", "index.md"), "# Docs\n\nHome.\n");
  await writeFile(join(work, "docs", "guide.md"), GUIDE);
  await writeFile(join(work, "docs", "other.md"), "# Other\n\nFirst.\n");
  await git(["add", "-A"], work);
  await git(["commit", "-q", "-m", "docs"], work);
  await git(["clone", "-q", "--bare", work, bare()]);
  server = gitServer(await readFile(key), await readFile(caFile));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `https://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // No schedule: every pull here is the test's own.
  hub = await startHub(undefined, { publicDocs: true, git: { allowPrivate: true, caFile, pullInterval: 0 } });
  for (const ws of ["w", "plain"]) {
    const res = await admin({ method: "POST", url: "/api/workspaces", payload: { name: ws } });
    expect(res.statusCode, res.body).toBe(201);
  }
  const attached = await admin({ method: "PUT", url: "/api/workspaces/w/source", payload: { url: `${base}/docs.git`, folder: "docs/", credential: "none" } });
  expect(attached.statusCode, attached.body).toBe(200);
  const made = await admin({ method: "POST", url: "/api/users", payload: ANN });
  expect(made.statusCode, made.body).toBe(201);
  for (const ws of ["w", "plain"]) await setRole(hub, ANN.email, "editor", ws);
  ann = await login(hub.raw, ANN.email, ANN.password);
}, 60_000);

afterAll(async () => {
  await hub?.close();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  if (root) await rm(root, { recursive: true, force: true });
});

describe("US-H7.7/AC1 one commit per write, by the hub user, pushed", () => {
  it("API-GUIDE-SAVE, -ASSET-UPLOAD, -MOVE and -DELETE each make one commit authored by the editor, committed by the hub, pushed to main", async () => {
    let before = await remoteHead();
    const g = await read("guide");
    const saved = await save("guide", g.text.replace("Line one.", "Line one, saved."), g.etag);
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.headers["x-api-id"]).toBe("API-GUIDE-SAVE");
    expect(saved.json().git).toMatchObject({ pushed: true, commit: expect.stringMatching(/^[0-9a-f]{40}$/) });
    await oneCommit(before, "docs: update docs/guide.md");
    expect(await remoteGit(["show", "main:docs/guide.md"])).toBe(g.text.replace("Line one.", "Line one, saved."));

    before = await remoteHead();
    const up = await ed({ method: "POST", url: "/api/workspaces/w/guide-assets?page=guide&name=shot.png", headers: { "content-type": "image/png" }, payload: PNG });
    expect(up.statusCode, up.body).toBe(201);
    await oneCommit(before, `docs: add docs/${up.json().path}`);

    before = await remoteHead();
    const moved = await ed({ method: "POST", url: "/api/workspaces/w/guides/move", payload: { from: "other", to: "moved" } });
    expect(moved.statusCode, moved.body).toBe(200);
    await oneCommit(before, "docs: move docs/other.md to docs/moved.md");
    expect((await remoteGit(["show", "--no-renames", "--name-status", "--format=", "main"])).trim().split("\n").sort()).toEqual(["A\tdocs/moved.md", "D\tdocs/other.md"]);

    before = await remoteHead();
    const m = await read("moved");
    const deleted = await ed({ method: "DELETE", url: guideUrl("w", "moved"), headers: { "if-match": m.etag } });
    expect(deleted.statusCode, deleted.body).toBe(204);
    await oneCommit(before, "docs: delete docs/moved.md");
    await expect(remoteGit(["cat-file", "-e", "main:docs/moved.md"])).rejects.toThrow();
  });
});

describe("US-H7.7/AC5 no hub state in a commit", () => {
  it("a save commits the page alone: .beepost-hub/ is in no commit and git status is clean", async () => {
    const g = await read("guide");
    const res = await save("guide", `${g.text}\nAC5.\n`, g.etag);
    expect(res.statusCode, res.body).toBe(200);
    expect(await exists(join(guides(), "docs", ".beepost-hub", "editors.json"))).toBe(true);
    expect(await git(["status", "--porcelain", "--untracked-files=all"], guides())).toBe("");
    expect(await git(["show", "--name-only", "--format=", "HEAD"], guides())).toBe("docs/guide.md\n");
    const everything = await remoteGit(["log", "--all", "--name-only", "--format="]);
    expect(everything).toContain("docs/guide.md");
    expect(everything).not.toMatch(/\.beepost-hub|\.editors\.json/);
  });
});

describe("US-H7.7/AC2 a push rejected as non-fast-forward", () => {
  it("fetches, rebases the hub's commit and pushes again when the laptop changed other lines of the same page", async () => {
    const g = await read("guide");
    // The laptop pushes after the hub's read: the hub's push is refused as non-fast-forward.
    const theirs = await laptopPush({
      "docs/guide.md": (t) => t.replace("Line six.", "Line six, from the laptop."),
      "docs/index.md": "# Docs\n\nHome, from the laptop.\n",
    });
    const mine = g.text.replace("Line one, saved.", "Line one, from the hub.");
    const res = await save("guide", mine, g.etag);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().git).toMatchObject({ pushed: true });
    const both = mine.replace("Line six.", "Line six, from the laptop.");
    expect(await hubHead()).toBe(await remoteHead());
    expect((await remoteGit(["rev-parse", "main^"])).trim()).toBe(theirs);
    expect(await lastCommit()).toMatchObject({ author: AUTHOR, committer: COMMITTER, subject: "docs: update docs/guide.md" });
    expect(await remoteGit(["show", "main:docs/guide.md"])).toBe(both);
    expect(await readFile(join(guides(), "docs", "guide.md"), "utf8")).toBe(both);
    expect(res.json().version).toBe(sha256(both));
    expect((await read("index")).text).toBe("# Docs\n\nHome, from the laptop.\n");
    expect((await source()).lastError).toBeNull();
  });

  it("a hub save and a laptop push at the same time both land", async () => {
    const g = await read("index");
    const [res] = await (async () => {
      lag = 150;
      try {
        return await Promise.all([
          save("index", `${g.text}\nRacing, from the hub.\n`, g.etag),
          laptopPush({ "docs/race.md": "# Race\n\nFrom the laptop.\n" }),
        ]);
      } finally {
        lag = 0;
      }
    })();
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().git).toMatchObject({ pushed: true });
    expect(await hubHead()).toBe(await remoteHead());
    expect(await remoteGit(["show", "main:docs/index.md"])).toContain("Racing, from the hub.");
    expect(await remoteGit(["show", "main:docs/race.md"])).toBe("# Race\n\nFrom the laptop.\n");
  });
});

describe("US-H7.7/AC3 a rebase that conflicts", () => {
  it("answers 409 with the remote's text and mine, keeps the remote's version on disk, and the resolved text saves on it", async () => {
    const g = await read("guide");
    const theirs = await laptopPush({ "docs/guide.md": (t) => t.replace("Line one, from the hub.", "Line one, the laptop's.") });
    const remoteText = g.text.replace("Line one, from the hub.", "Line one, the laptop's.");
    const mine = g.text.replace("Line one, from the hub.", "Line one, the hub's.");
    const res = await save("guide", mine, g.etag);
    expect(res.statusCode, res.body).toBe(409);
    expect(res.json()).toMatchObject({
      error: expect.stringMatching(/same lines.*nothing was pushed/),
      conflict: { path: "guide", remote: remoteText, mine, version: sha256(remoteText) },
    });
    // Nothing pushed, nothing lost: the remote keeps the laptop's commit and the hub's files are the remote's.
    expect(await remoteHead()).toBe(theirs);
    expect(await hubHead()).toBe(theirs);
    expect(await readFile(join(guides(), "docs", "guide.md"), "utf8")).toBe(remoteText);
    expect(await git(["status", "--porcelain", "--untracked-files=all"], guides())).toBe("");
    expect(await git(["rev-parse", "--abbrev-ref", "HEAD"], guides())).toBe("main\n");
    expect(await read("guide")).toEqual({ text: remoteText, etag: `"${sha256(remoteText)}"` });

    const resolved = g.text.replace("Line one, from the hub.", "Line one, the laptop's and the hub's.");
    const again = await save("guide", resolved, `"${res.json().conflict.version}"`);
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json().git).toMatchObject({ pushed: true });
    expect((await remoteGit(["rev-parse", "main^"])).trim()).toBe(theirs);
    expect(await remoteGit(["show", "main:docs/guide.md"])).toBe(resolved);
    expect(await lastCommit()).toMatchObject({ author: AUTHOR, committer: COMMITTER, subject: "docs: update docs/guide.md" });
    expect((await source()).lastError).toBeNull();
  });
});

describe("US-H7.7/AC4 a push that fails for another reason", () => {
  it("keeps the commit, answers Not pushed on the save and on API-SOURCE-GET, and the next save pushes it", async () => {
    const before = await remoteHead();
    const g = await read("index");
    down = true;
    const res = await save("index", `${g.text}\nOffline.\n`, g.etag).finally(() => {
      down = false;
    });
    expect(res.statusCode, res.body).toBe(200);
    const kept = res.json().git as { commit: string; pushed: boolean; error: string };
    expect(kept).toMatchObject({ pushed: false, commit: expect.stringMatching(/^[0-9a-f]{40}$/), error: expect.stringMatching(/503/) });
    expect(await hubHead()).toBe(kept.commit);
    expect(await remoteHead()).toBe(before);
    // SCR-MANAGE-SOURCES shows the source's last error.
    expect((await source()).lastError).toMatch(/^Not pushed: .*503/);

    const h = await read("guide");
    const next = await save("guide", `${h.text}\nOnline again.\n`, h.etag);
    expect(next.statusCode, next.body).toBe(200);
    expect(next.json().git).toMatchObject({ pushed: true });
    expect(await remoteHead()).toBe(await hubHead());
    expect((await remoteGit(["rev-parse", "main^"])).trim()).toBe(kept.commit);
    expect(await source()).toMatchObject({ lastError: null, lastPushAt: expect.any(String) });
  });

  it("is pushed by the next pull", async () => {
    const g = await read("index");
    down = true;
    const res = await save("index", `${g.text}\nOffline again.\n`, g.etag).finally(() => {
      down = false;
    });
    expect(res.statusCode, res.body).toBe(200);
    const { commit, pushed } = res.json().git as { commit: string; pushed: boolean };
    expect(pushed).toBe(false);
    expect(await remoteHead()).not.toBe(commit);
    const pulled = await admin({ method: "POST", url: "/api/workspaces/w/source/pull" });
    expect(pulled.statusCode, pulled.body).toBe(200);
    expect(await remoteHead()).toBe(commit);
    expect(pulled.json().source).toMatchObject({ lastError: null });
    expect((await source()).lastError).toBeNull();
  });

  it("the hub never force-pushes: every push it ran is a plain HEAD:refs/heads/main", () => {
    const pushes = gitCalls.filter((a) => a[0] === "push");
    expect(pushes.length).toBeGreaterThan(5);
    for (const a of pushes) {
      expect(a.filter((x) => /^(-f|--force.*|--mirror|--delete|-d|--prune)$/.test(x))).toEqual([]);
      expect(a.at(-1)).toBe("HEAD:refs/heads/main");
    }
  });
});

describe("US-H7.7/AC6 a workspace with no repo", () => {
  it("saves, uploads, moves and deletes write files as before and run no git command", async () => {
    gitCalls.length = 0;
    const dir = guides("plain");
    const created = await ed({ method: "PUT", url: guideUrl("plain", "notes"), headers: { ...MD, "if-none-match": "*" }, payload: "# Notes\n" });
    expect(created.statusCode, created.body).toBe(201);
    expect(created.json().git).toBeUndefined();
    const n = await read("notes", "plain");
    const saved = await save("notes", "# Notes\n\nSaved.\n", n.etag, "plain");
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json().git).toBeUndefined();
    expect(await readFile(join(dir, "notes.md"), "utf8")).toBe("# Notes\n\nSaved.\n");
    const up = await ed({ method: "POST", url: "/api/workspaces/plain/guide-assets?page=notes&name=shot.png", headers: { "content-type": "image/png" }, payload: PNG });
    expect(up.statusCode, up.body).toBe(201);
    expect(await readFile(join(dir, ...(up.json().path as string).split("/")))).toEqual(PNG);
    const moved = await ed({ method: "POST", url: "/api/workspaces/plain/guides/move", payload: { from: "notes", to: "notes-2" } });
    expect(moved.statusCode, moved.body).toBe(200);
    expect(await exists(join(dir, "notes-2.md"))).toBe(true);
    const m = await read("notes-2", "plain");
    const deleted = await ed({ method: "DELETE", url: guideUrl("plain", "notes-2"), headers: { "if-match": m.etag } });
    expect(deleted.statusCode, deleted.body).toBe(204);
    expect(await exists(join(dir, "notes-2.md"))).toBe(false);
    expect(await exists(join(dir, ".git"))).toBe(false);
    expect(gitCalls).toEqual([]);
  });
});

/** API-SOURCE-SET on the attached source: read only in the hub, or not. */
const setReadOnly = (readOnly: boolean) => admin({ method: "PUT", url: "/api/workspaces/w/source", payload: { readOnly } });

describe("US-H12.4/AC5 turning read-only on with commits that aren't pushed", () => {
  it("answers 409 with how many and changes nothing; once they are pushed it turns on and saves are refused", async () => {
    for (const line of ["Waiting one.", "Waiting two."]) {
      const g = await read("index");
      down = true;
      const res = await save("index", `${g.text}\n${line}\n`, g.etag).finally(() => {
        down = false;
      });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().git).toMatchObject({ pushed: false });
    }
    const waiting = await hubHead();
    const refused = await setReadOnly(true);
    expect(refused.statusCode, refused.body).toBe(409);
    expect(refused.json()).toMatchObject({ error: expect.stringMatching(/\b2 commits\b/), unpushed: 2 });
    expect(await source()).toMatchObject({ readOnly: false });
    expect(await hubHead()).toBe(waiting);

    // Still editable: the next save pushes all of them.
    const g = await read("index");
    const next = await save("index", `${g.text}\nPushed.\n`, g.etag);
    expect(next.statusCode, next.body).toBe(200);
    expect(next.json().git).toMatchObject({ pushed: true });
    const on = await setReadOnly(true);
    expect(on.statusCode, on.body).toBe(200);
    expect(await source()).toMatchObject({ readOnly: true });

    const head = await hubHead();
    const h = await read("index");
    const late = await save("index", `${h.text}\nToo late.\n`, h.etag);
    expect(late.statusCode, late.body).toBe(409);
    expect(late.json()).toMatchObject({ repository: `${base}/docs.git` });
    expect(await read("index")).toEqual(h);
    expect(await hubHead()).toBe(head);
    expect(await remoteHead()).toBe(head);
  });
});

describe("US-H12.4/AC4 what still works on a read-only source", () => {
  it("pulls, the webhook, audiences, slugs and comments work as before, and make no commit", async () => {
    const on = await setReadOnly(true);
    expect(on.statusCode, on.body).toBe(200);

    // API-SOURCE-PULL
    const first = await laptopPush({ "docs/index.md": "# Docs\n\nPulled by hand.\n" });
    const pulled = await admin({ method: "POST", url: "/api/workspaces/w/source/pull" });
    expect(pulled.statusCode, pulled.body).toBe(200);
    expect(pulled.json()).toMatchObject({ result: "updated", head: first, changed: ["index"], source: { readOnly: true } });
    expect((await read("index")).text).toBe("# Docs\n\nPulled by hand.\n");

    // API-SOURCE-WEBHOOK
    const second = await laptopPush({ "docs/index.md": "# Docs\n\nPulled by the webhook.\n" });
    const { path, secret } = (await admin({ method: "GET", url: "/api/workspaces/w/source/webhook" })).json() as { path: string; secret: string };
    const body = JSON.stringify({ ref: "refs/heads/main" });
    const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
    const hooked = await hub.raw({
      method: "POST", url: path, headers: { "content-type": "application/json", "x-github-event": "push", "x-hub-signature-256": signature }, payload: body,
    });
    expect(hooked.statusCode, hooked.body).toBe(202);
    expect(hooked.json()).toEqual({ queued: true });
    await vi.waitFor(async () => expect((await source()).head).toBe(second), { timeout: 15_000, interval: 100 });
    expect((await read("index")).text).toBe("# Docs\n\nPulled by the webhook.\n");

    // API-AUDIENCE-SET, API-PAGE-SLUG-SET and API-COMMENT-CREATE
    const shared = await admin({ method: "PUT", url: "/api/workspaces/w/audience", payload: { page: "guide", audience: "public" } });
    expect(shared.statusCode, shared.body).toBe(200);
    const slug = await admin({ method: "PUT", url: "/api/workspaces/w/slug", payload: { page: "guide", slug: "the-guide" } });
    expect(slug.statusCode, slug.body).toBe(200);
    const view = await admin({ method: "GET", url: "/api/workspaces/w/audience?page=guide" });
    expect(view.json()).toMatchObject({ slug: { slug: "the-guide", own: true } });
    const comment = await ed({ method: "POST", url: "/api/workspaces/w/comments", payload: { target: { kind: "guide", path: "guide" }, text: "Please fix this in the repository." } });
    expect(comment.statusCode, comment.body).toBe(201);

    expect(await hubHead()).toBe(second);
    expect(await remoteHead()).toBe(second);
    expect(await git(["status", "--porcelain", "--untracked-files=all"], guides())).toBe("");
  });
});
