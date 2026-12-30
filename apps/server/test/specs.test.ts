// US-H11.3 — API-SPEC-LIST through the hub's HTTP API, against local bare repos served over HTTPS (git's static-file
// protocol, a self-signed certificate the hub is told to trust), on a hub with HUB_GIT_ALLOW_PRIVATE=1. AC1: the default
// branch's specs; AC2: another branch, and one that is gone; AC5: approved here and not on the default branch; AC6: malformed
// files and a repository without specs/; and the spec's limit of 1 s for 150 specs. Who may call it: also roles.test.ts.
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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

type Files = Record<string, string>;
interface SpecRow { path: string; id: string; title: string; status: string; archived: boolean; done: number; total: number; onlyHere: boolean }
interface SpecList {
  ref: string; defaultBranch: string; branches: string[]; commit: string; folder: boolean;
  specs: SpecRow[]; problems: { file: string; reason: string }[];
}

const spec = (id: string, title: string, status: string): string => `---\nid: ${id}\ntitle: ${title}\nstatus: ${status}\n---\n# ${id} — ${title}\n\nThe goal.\n`;
const story = (id: string, status: string): string => `---\nid: ${id}\ntitle: Story ${id}\nstatus: ${status}\n---\n# ${id}\n\n- [ ] **AC1** It works as written.\n`;

let root = "";
let repos = "";
let server: Server;
let base = "";
let hub: Hub;

const git = async (args: string[], cwd?: string): Promise<string> =>
  (await run("git", args, { cwd, env: GIT_ENV, maxBuffer: 64 * 1024 * 1024 })).stdout.trim();
const bare = (name: string): string => join(repos, `${name}.git`);
const workOf = (name: string): string => join(root, "work", name);
const admin: Send = (o) => hub.app.inject(o);

/** Commits `files` as the whole content of the work tree: the commit's id. */
async function commit(work: string, files: Files): Promise<string> {
  await git(["rm", "-r", "-q", "--ignore-unmatch", "."], work);
  for (const [file, text] of Object.entries(files)) {
    await mkdir(dirname(join(work, file)), { recursive: true });
    await writeFile(join(work, file), text);
  }
  await git(["add", "-A"], work);
  await git(["commit", "-q", "--allow-empty", "-m", "specs"], work);
  return git(["rev-parse", "HEAD"], work);
}

/** A bare repo whose default branch is main, with these files on each branch: the branches' commits. */
async function remote(name: string, main: Files, others: Record<string, Files> = {}): Promise<Record<string, string>> {
  const work = workOf(name);
  await mkdir(work, { recursive: true });
  await git(["init", "-q", "-b", "main"], work);
  const commits: Record<string, string> = { main: await commit(work, main) };
  for (const [branch, files] of Object.entries(others)) {
    await git(["checkout", "-q", "-b", branch, "main"], work);
    commits[branch] = await commit(work, files);
  }
  await git(["checkout", "-q", "main"], work);
  await git(["clone", "-q", "--bare", work, bare(name)]);
  // One pack: the static-file protocol asks for each loose object on its own.
  await git(["repack", "-a", "-d", "-q"], bare(name));
  await git(["update-server-info"], bare(name));
  return commits;
}

/** Attaches remote `name` to a new workspace `ws`: API-SPEC-LIST's URL. */
async function attach(ws: string, name: string): Promise<string> {
  const made = await admin({ method: "POST", url: "/api/workspaces", payload: { name: ws } });
  expect(made.statusCode, made.body).toBe(201);
  const res = await admin({ method: "POST", url: `/api/workspaces/${ws}/spec-repos`, payload: { url: `${base}/${name}.git`, credential: "none" } });
  expect(res.statusCode, res.body).toBe(201);
  return `/api/workspaces/${ws}/spec-repos/${res.json().id}/specs`;
}

const get = (url: string, ref?: string, send: Send = admin) =>
  send({ method: "GET", url: ref === undefined ? url : `${url}?ref=${encodeURIComponent(ref)}` });

async function listed(url: string, ref?: string): Promise<SpecList> {
  const res = await get(url, ref);
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "beepost-hub-specs-"));
  repos = join(root, "repos");
  await mkdir(repos, { recursive: true });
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
  base = `https://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // No schedule, so every fetch is the test's own.
  hub = await startHub(undefined, { git: { allowPrivate: true, caFile, pullInterval: 0 } });
}, 60_000);

afterAll(async () => {
  await hub?.close();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  if (root) await rm(root, { recursive: true, force: true });
});

describe("US-H11.3/AC1 API-SPEC-LIST: the default branch", () => {
  it("lists each spec's id, title, draft or approved, and stories done out of the total", async () => {
    const commits = await remote("list", {
      "specs/A1-alpha/spec.md": spec("A1", "Alpha", "draft"),
      "specs/A1-alpha/US-A1.1-one.md": story("US-A1.1", "done"),
      "specs/A1-alpha/US-A1.2-two.md": story("US-A1.2", "doing"),
      // Built is not done: its tests haven't run yet.
      "specs/A1-alpha/US-A1.3-three.md": story("US-A1.3", "built"),
      "specs/A2-beta/spec.md": spec("A2", "Beta", "approved"),
      // As in Melaio, any status other than draft reads as approved.
      "specs/A3-gamma/spec.md": spec("A3", "Gamma", "done"),
      "specs/A3-gamma/US-A3.1-one.md": story("US-A3.1", "done"),
      "specs/_archive/A0-old/spec.md": spec("A0", "Old", "approved"),
    }, { "spec/a": { "specs/A9-other/spec.md": spec("A9", "Other", "draft") } });
    const url = await attach("list", "list");
    const res = await get(url);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-SPEC-LIST");
    const { specs, ...rest } = res.json() as SpecList;
    expect(rest).toEqual({ ref: "main", defaultBranch: "main", branches: ["main", "spec/a"], commit: commits.main, folder: true, problems: [] });
    const row = (path: string, id: string, title: string, status: string, done: number, total: number, archived = false): SpecRow =>
      ({ path, id, title, status, archived, done, total, onlyHere: false });
    expect([...specs].sort((a, b) => a.id.localeCompare(b.id))).toEqual([
      row("specs/_archive/A0-old", "A0", "Old", "approved", 0, 0, true),
      row("specs/A1-alpha", "A1", "Alpha", "draft", 1, 3),
      row("specs/A2-beta", "A2", "Beta", "approved", 0, 0),
      row("specs/A3-gamma", "A3", "Gamma", "approved", 1, 1),
    ]);
  });

  it("a viewer reads it; a non-member, and a repository asked for through another workspace, get 404", async () => {
    await remote("access", { "specs/A1-alpha/spec.md": spec("A1", "Alpha", "draft") });
    const url = await attach("access", "access");
    const viewer = await addUser(hub, "viewer@specs.test", "viewer", "access");
    const outsider = await addUser(hub, "outsider@specs.test");
    const sendAs = async (u: { email: string; password: string }): Promise<Send> => {
      const session = await login(hub.raw, u.email, u.password);
      return (o) => hub.raw(withSession(session, o));
    };
    const read = await get(url, undefined, await sendAs(viewer));
    expect(read.statusCode, read.body).toBe(200);
    expect((await get(url, undefined, await sendAs(outsider))).statusCode).toBe(404);
    expect((await admin({ method: "POST", url: "/api/workspaces", payload: { name: "elsewhere" } })).statusCode).toBe(201);
    expect((await get(url.replace("/workspaces/access/", "/workspaces/elsewhere/"))).statusCode).toBe(404);
  });
});

describe("US-H11.3/AC2 API-SPEC-LIST: another branch", () => {
  it("?ref= lists that branch; a branch that doesn't exist, or a ref that isn't a branch's name, answers 404", async () => {
    const commits = await remote("branches", { "specs/A1-alpha/spec.md": spec("A1", "Alpha", "draft") }, {
      "spec/b": { "specs/B1-beta/spec.md": spec("B1", "Beta", "draft") },
    });
    const url = await attach("branches", "branches");
    const other = await listed(url, "spec/b");
    expect(other).toMatchObject({ ref: "spec/b", defaultBranch: "main", commit: commits["spec/b"] });
    expect(other.specs.map((s) => s.id)).toEqual(["B1"]);
    expect((await listed(url, "main")).specs.map((s) => s.id)).toEqual(["A1"]);
    const gone = await get(url, "spec/gone");
    expect(gone.statusCode, gone.body).toBe(404);
    expect(gone.json().error).toContain("spec/gone");
    for (const ref of [commits.main!, "main~0", "--all", "HEAD"]) expect((await get(url, ref)).statusCode, ref).toBe(404);
  });

  it("after a push the branch's new commit is listed, not the one read before", async () => {
    await remote("pushed", { "specs/A1-alpha/spec.md": spec("A1", "Alpha", "draft") });
    const url = await attach("pushed", "pushed");
    expect((await listed(url)).specs.map((s) => s.status)).toEqual(["draft"]);
    const head = await commit(workOf("pushed"), { "specs/A1-alpha/spec.md": spec("A1", "Alpha", "approved") });
    await git(["push", "-q", bare("pushed"), "HEAD:refs/heads/main"], workOf("pushed"));
    await git(["update-server-info"], bare("pushed"));
    const hook = (await admin({ method: "GET", url: url.replace(/specs$/, "webhook") })).json() as { path: string; secret: string };
    const queued = await hub.raw({
      method: "POST", url: hook.path, payload: { ref: "refs/heads/main" }, headers: { "x-gitlab-event": "Push Hook", "x-gitlab-token": hook.secret },
    });
    expect(queued.statusCode, queued.body).toBe(202);
    await expect.poll(async () => (await listed(url)).commit, { timeout: 8_000, interval: 100 }).toBe(head);
    expect((await listed(url)).specs.map((s) => s.status)).toEqual(["approved"]);
  });
});

describe("US-H11.3/AC5 API-SPEC-LIST: approved on this branch only", () => {
  it("marks a spec approved here and not on the default branch, matched by id, so an archived one counts as approved", async () => {
    await remote("only", {
      "specs/A1-alpha/spec.md": spec("A1", "Alpha", "draft"),
      "specs/_archive/B1-beta/spec.md": spec("B1", "Beta", "approved"),
      "specs/E1-same/spec.md": spec("E1", "Same", "approved"),
    }, {
      "spec/a": {
        "specs/A1-alpha/spec.md": spec("A1", "Alpha", "approved"),
        "specs/B1-beta/spec.md": spec("B1", "Beta", "approved"),
        "specs/C1-new/spec.md": spec("C1", "New", "approved"),
        "specs/D1-draft/spec.md": spec("D1", "Draft", "draft"),
        "specs/E1-renamed/spec.md": spec("E1", "Same", "approved"),
      },
    });
    const url = await attach("only", "only");
    const marks = async (ref?: string) => Object.fromEntries((await listed(url, ref)).specs.map((s) => [s.id, s.onlyHere]));
    expect(await marks("spec/a")).toEqual({ A1: true, B1: false, C1: true, D1: false, E1: false });
    // What one branch shows doesn't change what the default one answers.
    expect(await marks()).toEqual({ A1: false, B1: false, E1: false });
    expect(await marks("spec/a")).toEqual({ A1: true, B1: false, C1: true, D1: false, E1: false });
  });
});

describe("US-H11.3/AC6 API-SPEC-LIST: malformed files, no specs/", () => {
  it("answers a malformed file's path and reason, and still lists the rest", async () => {
    await remote("broken", {
      "specs/A1-alpha/spec.md": spec("A1", "Alpha", "draft"),
      "specs/A1-alpha/US-A1.1-one.md": story("US-A1.1", "done"),
      "specs/A1-alpha/US-A1.2-two.md": "# A story without frontmatter\n",
    });
    const list = await listed(await attach("broken", "broken"));
    expect(list.problems).toEqual([{ file: "specs/A1-alpha/US-A1.2-two.md", reason: expect.stringContaining("no frontmatter") }]);
    expect(list.specs).toEqual([expect.objectContaining({ id: "A1", done: 1, total: 1 })]);
  });

  it("tells a repository without specs/ from one with an empty list", async () => {
    await remote("none", { "README.md": "# Code only\n" }, { "spec/empty": { "specs/notes.md": "Nothing yet.\n" } });
    const url = await attach("none", "none");
    expect(await listed(url)).toMatchObject({ folder: false, specs: [], problems: [] });
    expect(await listed(url, "spec/empty")).toMatchObject({ folder: true, specs: [], problems: [] });
  });
});

describe("US-H11.3 API-SPEC-LIST: 150 specs", () => {
  it("answers in under 1 s the first time the commit is read", async () => {
    const files: Files = {};
    for (let n = 1; n <= 150; n++) {
      files[`specs/P${n}-spec/spec.md`] = spec(`P${n}`, `Spec ${n}`, n % 2 ? "draft" : "approved");
      for (let s = 1; s <= 4; s++) files[`specs/P${n}-spec/US-P${n}.${s}-story.md`] = story(`US-P${n}.${s}`, s === 1 ? "done" : "todo");
    }
    await remote("many", files);
    const url = await attach("many", "many");
    const start = performance.now();
    const res = await get(url);
    const took = performance.now() - start;
    expect(res.statusCode, res.body.slice(0, 500)).toBe(200);
    const { specs } = res.json() as SpecList;
    expect(specs).toHaveLength(150);
    expect(specs.every((s) => s.done === 1 && s.total === 4)).toBe(true);
    expect(took).toBeLessThan(1_000);
  }, 60_000);
});
