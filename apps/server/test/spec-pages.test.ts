// US-H11.4 — API-SPEC-GET through the hub's HTTP API, against a local bare repo served over HTTPS (git's static-file protocol,
// a self-signed certificate the hub is told to trust), on a hub with HUB_GIT_ALLOW_PRIVATE=1. AC1: a spec with its stories and
// its design; AC2: a story with its criteria, the stories it waits for and its report; AC7: paths outside specs/ and missing
// files. And that a page's address, which ends in .md, opens the web UI. Who may call it: also roles.test.ts.
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addUser, login, startHub, withSession, type Hub, type Send } from "./hub";

const run = promisify(execFile);
const GIT_ENV = {
  ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Specs", GIT_AUTHOR_EMAIL: "specs@example.test", GIT_COMMITTER_NAME: "Specs", GIT_COMMITTER_EMAIL: "specs@example.test",
};
const SECRET = "TOP-SECRET, not a spec";
const BRANCH = "spec/p1";

const MAIN: Record<string, string> = {
  "secret.md": `${SECRET}\n`,
  "docs/guide.md": `${SECRET}\n`,
  "specs/README.md": "# How to\n",
  "specs/P1-pay/spec.md": "---\nid: P1\ntitle: Pay\nstatus: draft\n---\n# P1 — Pay\n\nOn main.\n",
  "specs/P1-pay/design.md": "# Design\n",
  "specs/P1-pay/US-P1.1-one.md": "---\nid: US-P1.1\ntitle: One\nstatus: done\npriority: M\n---\n- [x] **AC1** It pays.\n",
  "specs/P1-pay/US-P1.2-two.md": "---\nid: US-P1.2\ntitle: Two\nafter: [US-P1.1, US-P9.9]\n---\n- [ ] **AC1** It prints.\n- [x] **AC2** It ships.\n",
  "specs/P1-pay/reports/US-P1.1.md": "# Report one\n",
  "specs/P2-bare/US-P2.1-alone.md": "---\nid: US-P2.1\ntitle: Alone\n---\n",
  "specs/P2-bare/tệp lạ.md": "Odd name.\n",
  "specs/P2-bare/notes.txt": "text\n",
  "specs/_archive/P0-old/spec.md": "---\nid: P0\ntitle: Old\nstatus: approved\n---\n# P0\n",
};
/** Added on the branch, where P1 is approved and its first story is gone. */
const ON_BRANCH: Record<string, string> = {
  "specs/P1-pay/spec.md": "---\nid: P1\ntitle: Pay\nstatus: approved\n---\n# P1 — Pay\n\nOn the branch.\n",
  "specs/P1-pay/new.md": "Only here.\n",
};

interface StoryRow { id: string; title: string; path: string; status: string; done: number; total: number }
interface SpecDoc {
  kind: string; url: string; ref: string; defaultBranch: string; commit: string; path: string; body: string;
  spec: { path: string; id: string; title: string; status: string; archived: boolean } | null;
  design: string; stories: StoryRow[];
  story: { id: string; title: string; status: string; priority: string; acDone: number; ac: { id: string; text: string; done: boolean }[] } | null;
  after: StoryRow[]; report: { path: string; body: string } | null;
}

let root = "";
let server: Server;
let hub: Hub;
let remote = "";
/** API-SPEC-GET's URL up to the path under specs/. */
let api = "";
const commits: Record<string, string> = {};

const git = async (args: string[], cwd?: string): Promise<string> => (await run("git", args, { cwd, env: GIT_ENV })).stdout.trim();
const admin: Send = (o) => hub.app.inject(o);
const query = (ref?: string): string => (ref === undefined ? "" : `?ref=${encodeURIComponent(ref)}`);
const get = (path: string, ref?: string, send: Send = admin) => send({ method: "GET", url: `${api}/${path}${query(ref)}` });

async function read(path: string, ref?: string): Promise<SpecDoc> {
  const res = await get(path, ref);
  expect(res.statusCode, `${path}: ${res.body}`).toBe(200);
  return res.json();
}

async function write(work: string, files: Record<string, string>): Promise<void> {
  for (const [file, text] of Object.entries(files)) {
    await mkdir(dirname(join(work, file)), { recursive: true });
    await writeFile(join(work, file), text);
  }
}

async function commit(work: string): Promise<string> {
  await git(["add", "-A"], work);
  await git(["commit", "-q", "-m", "specs"], work);
  return git(["rev-parse", "HEAD"], work);
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "beepost-hub-spec-pages-"));
  const work = join(root, "work");
  await mkdir(work);
  await git(["init", "-q", "-b", "main"], work);
  await write(work, MAIN);
  await symlink("../secret.md", join(work, "specs", "link.md"));
  commits.main = await commit(work);
  await git(["checkout", "-q", "-b", BRANCH], work);
  await write(work, ON_BRANCH);
  await rm(join(work, "specs/P1-pay/US-P1.1-one.md"));
  commits[BRANCH] = await commit(work);
  await git(["checkout", "-q", "main"], work);
  const repos = join(root, "repos");
  await mkdir(repos);
  await git(["clone", "-q", "--bare", work, join(repos, "pages.git")]);
  await git(["repack", "-a", "-d", "-q"], join(repos, "pages.git"));
  await git(["update-server-info"], join(repos, "pages.git"));

  const key = join(root, "tls.key");
  const caFile = join(root, "tls.crt");
  await run("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1,DNS:localhost",
    "-keyout", key, "-out", caFile, "-days", "1",
  ]);
  server = createServer({ key: await readFile(key), cert: await readFile(caFile) }, async (req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? "/", "https://127.0.0.1").pathname);
    const bytes = await readFile(join(repos, path)).catch(() => undefined);
    res.writeHead(bytes ? 200 : 404);
    res.end(bytes);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  remote = `https://127.0.0.1:${(server.address() as AddressInfo).port}/pages.git`;

  hub = await startHub(undefined, { git: { allowPrivate: true, caFile, pullInterval: 0 } });
  for (const name of ["pages", "elsewhere"]) {
    const made = await admin({ method: "POST", url: "/api/workspaces", payload: { name } });
    expect(made.statusCode, made.body).toBe(201);
  }
  const added = await admin({ method: "POST", url: "/api/workspaces/pages/spec-repos", payload: { url: remote, credential: "none" } });
  expect(added.statusCode, added.body).toBe(201);
  api = `/api/workspaces/pages/spec-repos/${added.json().id}/specs`;
}, 60_000);

afterAll(async () => {
  await hub?.close();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  if (root) await rm(root, { recursive: true, force: true });
});

describe("US-H11.4/AC1 API-SPEC-GET: a spec", () => {
  it("answers its text without the frontmatter, its stories and its design's path, by its folder or its file", async () => {
    for (const path of ["P1-pay", "P1-pay/", "P1-pay/spec.md"]) {
      const doc = await read(path);
      expect(doc, path).toMatchObject({
        kind: "spec", url: remote, ref: "main", defaultBranch: "main", commit: commits.main,
        path: "specs/P1-pay/spec.md", body: "# P1 — Pay\n\nOn main.\n", design: "specs/P1-pay/design.md",
        spec: { path: "specs/P1-pay", id: "P1", title: "Pay", status: "draft", archived: false },
        story: null, report: null,
      });
      expect(doc.stories, path).toEqual([
        { id: "US-P1.1", title: "One", path: "specs/P1-pay/US-P1.1-one.md", status: "done", done: 1, total: 1 },
        { id: "US-P1.2", title: "Two", path: "specs/P1-pay/US-P1.2-two.md", status: "todo", done: 1, total: 2 },
      ]);
    }
    expect((await get("P1-pay")).headers["x-api-id"]).toBe("API-SPEC-GET");
  });

  it("answers the design as a page of its spec, and no design for a folder without one", async () => {
    expect(await read("P1-pay/design.md")).toMatchObject({
      kind: "spec", path: "specs/P1-pay/design.md", body: "# Design\n", design: "specs/P1-pay/design.md", spec: { id: "P1" },
    });
    // A folder with stories only is a spec without a text.
    const bare = await read("P2-bare");
    expect(bare).toMatchObject({ kind: "spec", body: "", design: "" });
    expect(bare.stories.map((s) => s.id)).toEqual(["US-P2.1"]);
    expect((await read("_archive/P0-old")).spec).toMatchObject({ id: "P0", archived: true });
  });

  it("reads the branch it is asked for", async () => {
    expect(await read("P1-pay", BRANCH)).toMatchObject({
      ref: BRANCH, commit: commits[BRANCH], body: "# P1 — Pay\n\nOn the branch.\n", spec: { status: "approved" },
    });
  });

  it("any other Markdown file under specs/ is a document", async () => {
    for (const [path, body] of [
      ["README.md", "# How to\n"], ["P1-pay/reports/US-P1.1.md", "# Report one\n"], [`P2-bare/${encodeURIComponent("tệp lạ.md")}`, "Odd name.\n"],
    ] as const) {
      expect(await read(path), path).toMatchObject({ kind: "doc", path: `specs/${decodeURIComponent(path)}`, body, story: null });
    }
  });

  it("a viewer reads it; a non-member, and a repository asked for through another workspace, get 404", async () => {
    const sendAs = async (u: { email: string; password: string }): Promise<Send> => {
      const session = await login(hub.raw, u.email, u.password);
      return (o) => hub.raw(withSession(session, o));
    };
    const viewer = await sendAs(await addUser(hub, "viewer@pages.test", "viewer", "pages"));
    const outsider = await sendAs(await addUser(hub, "outsider@pages.test"));
    const res = await get("P1-pay", undefined, viewer);
    expect(res.statusCode, res.body).toBe(200);
    expect((await get("P1-pay", undefined, outsider)).statusCode).toBe(404);
    const other = await admin({ method: "GET", url: `${api.replace("/workspaces/pages/", "/workspaces/elsewhere/")}/P1-pay` });
    expect(other.statusCode).toBe(404);
  });
});

describe("US-H11.4/AC2 API-SPEC-GET: a story", () => {
  it("answers its status, priority, criteria and report, with the spec it belongs to", async () => {
    const one = await read("P1-pay/US-P1.1-one.md");
    expect(one).toMatchObject({
      kind: "story", path: "specs/P1-pay/US-P1.1-one.md", body: "- [x] **AC1** It pays.\n", spec: { id: "P1" }, after: [],
      story: { id: "US-P1.1", title: "One", status: "done", priority: "M", acDone: 1 },
      report: { path: "specs/P1-pay/reports/US-P1.1.md", body: "# Report one\n" },
    });
  });

  it("answers the stories it waits for in their order; one that doesn't exist has only its id", async () => {
    const two = await read("P1-pay/US-P1.2-two.md");
    expect(two.report).toBeNull();
    expect(two.story?.ac).toEqual([
      expect.objectContaining({ id: "AC1", text: "It prints.", done: false }),
      expect.objectContaining({ id: "AC2", text: "It ships.", done: true }),
    ]);
    expect(two.after).toEqual([
      { id: "US-P1.1", title: "One", path: "specs/P1-pay/US-P1.1-one.md", status: "done", done: 1, total: 1 },
      { id: "US-P9.9", title: "", path: "", status: "", done: 0, total: 0 },
    ]);
  });
});

describe("US-H11.4/AC7 API-SPEC-GET: what isn't there", () => {
  it("a path outside specs/ answers 404 and nothing of the file", async () => {
    // The read the others are compared with works, so a 404 below is about the path.
    await read("P1-pay/spec.md");
    for (const path of [
      "..%2fsecret.md", "%2e%2e%2fsecret.md", "P1-pay%2f..%2f..%2fsecret.md", "..%2fdocs%2fguide.md", "..%2f..%2fsecret.md",
      "%2fsecret.md", "..%5csecret.md", "..%2fspecs%2f..%2fsecret.md", "P1-pay%2fspec.md%00",
    ]) {
      const res = await get(path);
      expect(res.statusCode, `${path}: ${res.body}`).toBe(404);
      expect(res.body, path).not.toContain(SECRET);
    }
  });

  it("a link in specs/ to a file outside it doesn't give that file", async () => {
    await read("P1-pay/spec.md");
    expect((await get("link.md")).body).not.toContain(SECRET);
  });

  it("a file missing on the branch answers 404, also when another branch has it", async () => {
    expect(await read("P1-pay/new.md", BRANCH)).toMatchObject({ kind: "doc", body: "Only here.\n" });
    expect((await get("P1-pay/new.md")).statusCode).toBe(404);
    expect(await read("P1-pay/US-P1.1-one.md")).toMatchObject({ kind: "story" });
    expect((await get("P1-pay/US-P1.1-one.md", BRANCH)).statusCode).toBe(404);
    // Nothing there, a folder that is no spec, and a file that isn't Markdown.
    for (const path of ["P9", "P9/spec.md", "P1-pay/reports", "P2-bare/notes.txt"]) expect((await get(path)).statusCode, path).toBe(404);
  });

  it("a branch that doesn't exist, or a ref that isn't a branch's name, answers 404", async () => {
    await read("P1-pay/spec.md", "main");
    for (const ref of ["spec/gone", commits.main!, "main~0", "main:secret.md", "--all"]) {
      expect((await get("P1-pay/spec.md", ref)).statusCode, ref).toBe(404);
    }
  });
});

describe("US-H11.4/AC3 a page's address", () => {
  it("ends in .md and still opens the web UI: only the docs pages have a Markdown view (US-H2.4)", async () => {
    const web = join(root, "web");
    await mkdir(web);
    await writeFile(join(web, "index.html"), "<!doctype html><title>Hub</title><div id=\"root\"></div>");
    const ui = await startHub(undefined, { webDir: web, signIn: false, keepDatabase: true });
    try {
      const res = await ui.raw({ method: "GET", url: "/w/pages/specs/r1/specs/P1-pay/spec.md?branch=spec%2Fp1" });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.headers["content-type"]).toContain("text/html");
      expect(res.body).toContain("<div id=\"root\">");
    } finally {
      await ui.close();
    }
  });
});
