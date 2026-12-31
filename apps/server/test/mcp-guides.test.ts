// US-H4.3 — the MCP tools that write guides and notebook docs, called with API tokens on the hub's own tool list. The hub
// runs with HUB_ENV_SETUP_ROLE=owner, so an env's doc needs an owner, as on API-NOTEBOOK-SAVE. H14.4 — the guide tools in a
// workspace with git repositories, on the tokens' second workspace. US-H12.4/AC2: the tools that write guides, on a
// workspace whose git source is read only in the hub. UC-004/AC4 (H15.2): a guide folder limited to groups.
import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ROLES, type Role } from "../src/auth/roles";
import { addUser, bearer, collection, fixture, importBytes, login, setRole, sha256, startHub, withSession, type Hub } from "./hub";
import { startGitRemote, type GitRemote } from "./testdata/git-remote";

const WRITERS = ["create_guide", "update_guide", "edit_notebook_doc"];
const guideText = (title: string, body: string) => `---\ntitle: ${title}\n---\n${body}\n`;
/** Characters that String.replace and JSON treat specially. */
const TRICKY = "# Echo\n\nCosts $$5, `$` then $& and $1, \"quoted\" café.\n";
const TWINS = JSON.stringify({
  format: "melaio.notebook", version: 1, kind: "request", name: "Twins",
  cells: [
    { kind: "markdown", text: "Same words" },
    { kind: "beepost", variant: "request", data: { method: "GET", url: "https://example.com" } },
    { kind: "markdown", text: "Same words" },
  ],
});

/** Whose token calls: a member's with their own role, one of UC-004/AC4's two editor tokens, or an editor's in workspace docs (H14.4). */
type Caller = Role | "docs" | "billing" | "owner as editor";

let hub: Hub;
let remote: GitRemote;
const tokens = {} as Record<Caller, string>;

function must(res: { statusCode: number; body: string }, code: number): void {
  if (res.statusCode !== code) throw new Error(`${res.statusCode} ${res.body}`);
}

/** Makes `caller`'s token: one with `role`, of the user `email` that addUser made. */
async function makeToken(caller: Caller, email: string, role: Role): Promise<void> {
  const session = await login(hub.raw, email, `${email}-password`);
  const made = await hub.raw(withSession(session, { method: "POST", url: "/api/tokens", payload: { workspace: "w", role } }));
  must(made, 201);
  tokens[caller] = made.json().token;
}

async function rpc(role: Caller, method: string, params: object = {}) {
  const res = await hub.raw(bearer(tokens[role], {
    method: "POST", url: "/mcp", headers: { accept: "application/json, text/event-stream" }, payload: { jsonrpc: "2.0", id: 1, method, params },
  }));
  expect(res.statusCode, res.body).toBe(200);
  return res.json().result;
}

/** The tool's JSON answer; fails on a tool error. */
async function call(role: Caller, name: string, args: object = {}) {
  const result = await rpc(role, "tools/call", { name, arguments: args });
  expect(result.isError, JSON.stringify(result)).toBeFalsy();
  return JSON.parse(result.content[0].text);
}

/** The tool error's `{ error, status, … }`; fails when the call succeeds. */
async function refused(role: Caller, name: string, args: object = {}) {
  const result = await rpc(role, "tools/call", { name, arguments: args });
  expect(result.isError, JSON.stringify(result)).toBe(true);
  return JSON.parse(result.content[0].text);
}

const notebookFile = (file: string) => join(hub.dataDir, "w", "c", ...file.split("/"));
const guideFile = (path: string) => join(hub.dataDir, "w", "guides", ...`${path}.md`.split("/"));
const onDisk = (file: string) => readFile(file, "utf8");
const versionOf = async (file: string): Promise<string> => (await call("viewer", "read_notebook", { collection: "c", file })).version;

/** `text` with the JSON string of `from` swapped for the one of `to`, every other character as it was. */
function swapped(text: string, from: string, to: string): string {
  const was = JSON.stringify(from);
  const at = text.indexOf(was);
  expect(at).toBeGreaterThan(-1);
  return text.slice(0, at) + JSON.stringify(to) + text.slice(at + was.length);
}

beforeAll(async () => {
  remote = await startGitRemote();
  hub = await startHub(undefined, { envSetupRole: "owner", git: { allowPrivate: true, caFile: remote.caFile, pullInterval: 0 } });
  await collection(hub.app);
  for (const file of ["example-get.json", "example-post.json", "example.json", "meta-data.json", "cases.json", "escaped.json", "env/staging.json"]) {
    must(await importBytes(hub.app, file, fixture(file)), 201);
  }
  must(await importBytes(hub.app, "env/dropped.json", fixture("env/staging.json")), 201);
  must(await importBytes(hub.app, "twins.json", TWINS), 201);
  for (const role of ROLES) {
    const { email } = await addUser(hub, `${role}@hub.test`, role);
    await makeToken(role, email, role);
  }
}, 60_000);
afterAll(async () => {
  await hub?.close();
  await remote?.close();
});

describe("US-H4.3/AC1 create_guide", () => {
  const text = guideText("Quickstart", "Install it, then run it.");

  it("writes a new guide at a path in a group", async () => {
    const made = await call("editor", "create_guide", { path: "getting-started/quickstart", text });
    expect(made).toEqual({ path: "getting-started/quickstart", title: "Quickstart", version: sha256(text), created: true });
    expect(await onDisk(guideFile("getting-started/quickstart"))).toBe(text);
    const { tree } = await call("viewer", "guide_tree");
    expect(tree).toContainEqual(expect.objectContaining({
      kind: "group", path: "getting-started", children: [{ kind: "page", path: "getting-started/quickstart", slug: "quickstart", title: "Quickstart" }],
    }));
  });

  it("an existing path is an \"already exists\" error and keeps the guide", async () => {
    await call("editor", "create_guide", { path: "taken", text });
    const e = await refused("editor", "create_guide", { path: "taken", text: guideText("Other", "Other words.") });
    expect(e).toEqual({ error: expect.stringContaining("already exists"), status: 409, version: sha256(text) });
    expect(await onDisk(guideFile("taken"))).toBe(text);
  });

  it("a guide without a title, or a path outside the guides, writes nothing", async () => {
    expect((await refused("editor", "create_guide", { path: "untitled", text: "No frontmatter." })).status).toBe(422);
    expect((await refused("editor", "create_guide", { path: "../c/out", text })).status).toBe(400);
    expect((await refused("viewer", "read_guide", { path: "untitled" })).status).toBe(404);
  });
});

describe("US-H4.3/AC2 update_guide", () => {
  const path = "ops/deploy";
  const first = guideText("Deploy", "First words.");
  const second = guideText("Deploy", "Second words.");

  it("saves on the version read_guide gave; a changed guide answers its current version and isn't written", async () => {
    await call("editor", "create_guide", { path, text: first });
    const { version } = await call("editor", "read_guide", { path });
    const saved = await call("editor", "update_guide", { path, version, text: second });
    expect(saved).toEqual({ path, title: "Deploy", version: sha256(second), created: false });
    expect(await onDisk(guideFile(path))).toBe(second);

    const e = await refused("editor", "update_guide", { path, version, text: guideText("Deploy", "Stale words.") });
    expect(e).toEqual({ error: expect.stringContaining("has changed"), status: 409, version: saved.version });
    expect(await onDisk(guideFile(path))).toBe(second);
  });

  it("needs a version, and a guide that exists", async () => {
    const e = await refused("editor", "update_guide", { path, text: second });
    expect(e.status).toBe(400);
    expect(e.error).toContain("version");
    expect((await refused("editor", "update_guide", { path: "ops/nope", version: "v1", text: second })).status).toBe(404);
  });
});

describe("H14.4 create_guide and update_guide in a workspace with repositories", () => {
  const BILLING = "services/billing";
  const AUTHOR = "editor <editor@hub.test>";
  const path = `${BILLING}/faq`;

  beforeAll(async () => {
    must(await hub.app.inject({ method: "POST", url: "/api/workspaces", payload: { name: "docs" } }), 201);
    await remote.repo("team", { "index.md": "# Team docs\n" });
    await remote.repo("billing", { "index.md": "# Billing\n", "setup.md": "# Setup\n" });
    for (const [mount, name] of [["", "team"], [BILLING, "billing"]] as const) {
      must(await hub.app.inject({ method: "PUT", url: "/api/workspaces/docs/sources", payload: { mount, url: remote.url(name), credential: "none" } }), 200);
    }
    await setRole(hub, "editor@hub.test", "editor", "docs");
    const session = await login(hub.raw, "editor@hub.test", "editor@hub.test-password");
    const made = await hub.raw(withSession(session, { method: "POST", url: "/api/tokens", payload: { workspace: "docs", role: "editor" } }));
    must(made, 201);
    tokens.docs = made.json().token;
  });

  it("UC-003/AC2 a page created, then updated, at services/billing is committed and pushed there, and the answer names it", async () => {
    const team = await remote.head("team");
    let before = await remote.head("billing");
    const text = guideText("FAQ", "Who pays?");
    const made = await call("docs", "create_guide", { path, text });
    expect(await remote.since("billing", before)).toEqual([{ author: AUTHOR, files: ["faq.md"] }]);
    expect(await remote.text("billing", "faq.md")).toBe(text);
    expect(made).toEqual({ path, title: "FAQ", version: sha256(text), created: true, git: { mount: BILLING, commit: await remote.head("billing"), pushed: true } });

    before = await remote.head("billing");
    const next = guideText("FAQ", "The customer pays.");
    const saved = await call("docs", "update_guide", { path, version: made.version, text: next });
    expect(await remote.since("billing", before)).toEqual([{ author: AUTHOR, files: ["faq.md"] }]);
    expect(await remote.text("billing", "faq.md")).toBe(next);
    expect(saved).toMatchObject({ path, created: false, git: { mount: BILLING, commit: await remote.head("billing"), pushed: true } });
    expect(await remote.head("team")).toBe(team);
  });
});

describe("US-H4.3/AC3 edit_notebook_doc", () => {
  const cases: { file: string; cell: number }[] = [
    { file: "example-get.json", cell: 0 },
    { file: "example.json", cell: 0 },
    { file: "meta-data.json", cell: 0 },
    { file: "cases.json", cell: 2 },
  ];
  for (const { file, cell } of cases) {
    it(`${file}: replaces doc cell ${cell} and keeps every other byte`, async () => {
      const before = await onDisk(notebookFile(file));
      const read = await call("editor", "read_notebook", { collection: "c", file });
      const saved = await call("editor", "edit_notebook_doc", { collection: "c", file, version: read.version, cell, markdown: TRICKY });
      const after = await onDisk(notebookFile(file));
      expect(after).toBe(swapped(before, read.notebook.cells[cell].text, TRICKY));
      expect(saved).toMatchObject({ file, version: sha256(after) });
    });
  }

  it("needs the notebook's version: a stale one answers the current version and writes nothing", async () => {
    const at = { collection: "c", file: "example-post.json", cell: 0 };
    const version = await versionOf(at.file);
    const saved = await call("editor", "edit_notebook_doc", { ...at, version, markdown: "First edit." });
    const bytes = await onDisk(notebookFile(at.file));
    const e = await refused("editor", "edit_notebook_doc", { ...at, version, markdown: "Stale edit." });
    expect(e).toEqual({ error: expect.stringContaining("has changed"), status: 409, version: saved.version });
    const none = await refused("editor", "edit_notebook_doc", { ...at, markdown: "No version." });
    expect(none.status).toBe(400);
    expect(none.error).toContain("version");
    expect(await onDisk(notebookFile(at.file))).toBe(bytes);
  });

  it("refuses a cell that isn't a doc cell and names the ones that are", async () => {
    const version = await versionOf("cases.json");
    for (const cell of [1, 9]) {
      const e = await refused("editor", "edit_notebook_doc", { collection: "c", file: "cases.json", version, cell, markdown: "x" });
      expect(e.status).toBe(422);
      expect(e.error).toContain("0, 2");
    }
  });

  it("refuses an edit that would change other bytes: an unusual escaping, or the same text in an earlier cell", async () => {
    for (const { file, cell } of [{ file: "escaped.json", cell: 0 }, { file: "twins.json", cell: 2 }]) {
      const bytes = await onDisk(notebookFile(file));
      const e = await refused("editor", "edit_notebook_doc", { collection: "c", file, version: await versionOf(file), cell, markdown: "New words." });
      expect(e.status, file).toBe(422);
      expect(await onDisk(notebookFile(file)), file).toBe(bytes);
    }
  });

  it("an env's doc needs the env-setup role, and keeps its secrets", async () => {
    const file = "env/staging.json";
    const before = await onDisk(notebookFile(file));
    const read = await call("owner", "read_notebook", { collection: "c", file });
    const args = { collection: "c", file, version: read.version, cell: 0, markdown: "# Staging\n\nNew words.\n" };
    expect((await refused("editor", "edit_notebook_doc", args)).status).toBe(403);
    expect(await onDisk(notebookFile(file))).toBe(before);
    await call("owner", "edit_notebook_doc", args);
    expect(await onDisk(notebookFile(file))).toBe(swapped(before, read.notebook.cells[0].text, args.markdown));
    const now = await call("owner", "read_notebook", { collection: "c", file });
    expect(now.notebook.cells[1]).toEqual(read.notebook.cells[1]);
  });

  it("refuses an env file that still holds secret values, rather than losing them", async () => {
    const file = "env/dropped.json";
    const plain = fixture("env/staging.json").toString();
    await writeFile(notebookFile(file), plain);
    const e = await refused("owner", "edit_notebook_doc", { collection: "c", file, version: await versionOf(file), cell: 0, markdown: "x" });
    expect(e.status).toBe(422);
    expect(JSON.stringify(e)).not.toContain("hunter2");
    expect(await onDisk(notebookFile(file))).toBe(plain);
  });
});

describe("US-H4.3/AC4 search and last editor", () => {
  const by = { email: "editor@hub.test" };

  it("a created and an updated guide are found within 2 s, with the token's user as last editor", async () => {
    const path = "animals/fish";
    const found = async (query: string) => (await call("viewer", "search", { query, scope: "guides" })).hits.map((h: { path: string }) => h.path);

    let start = Date.now();
    const made = await call("editor", "create_guide", { path, text: guideText("Fish", "The zebrafish swims.") });
    expect(await found("zebrafish")).toEqual([path]);
    expect(Date.now() - start).toBeLessThan(2000);
    expect((await call("viewer", "read_guide", { path })).updatedBy).toMatchObject(by);

    start = Date.now();
    await call("owner", "update_guide", { path, version: made.version, text: guideText("Fish", "The axolotl swims.") });
    expect(await found("axolotl")).toEqual([path]);
    expect(Date.now() - start).toBeLessThan(2000);
    expect(await found("zebrafish")).toEqual([]);
    expect((await call("viewer", "read_guide", { path })).updatedBy).toMatchObject({ email: "owner@hub.test" });
  });

  it("an edited doc is found within 2 s, with the token's user as last editor", async () => {
    const file = "twins.json";
    const version = await versionOf(file);
    const start = Date.now();
    await call("editor", "edit_notebook_doc", { collection: "c", file, version, cell: 0, markdown: "The wolverine digs." });
    const { hits } = await call("viewer", "search", { query: "wolverine", scope: "collections" });
    expect(Date.now() - start).toBeLessThan(2000);
    expect(hits).toEqual([expect.objectContaining({ kind: "notebook", collection: "c", path: file })]);
    const { notebooks } = await call("viewer", "list_notebooks", { collection: "c" });
    expect(notebooks.find((n: { file: string }) => n.file === file).updatedBy).toMatchObject(by);
  });
});

describe("UC-004/AC4 a guide folder limited to groups", () => {
  it("an editor token of a user outside the group, an owner's too, creates and updates nothing there and is told who may", async () => {
    const path = "services/billing/invoices";
    const text = guideText("Invoices", "First words.");
    const other = guideText("Invoices", "Not allowed.");
    const { version } = await call("owner", "create_guide", { path, text });
    const group = await hub.app.inject({ method: "POST", url: "/api/groups", payload: { name: "Billing team" } });
    must(group, 201);
    const { email } = await addUser(hub, "billing@hub.test", "editor");
    must(await hub.app.inject({ method: "PUT", url: `/api/groups/${group.json().id}/members/${email}` }), 200);
    must(await hub.app.inject({ method: "PUT", url: "/api/workspaces/w/guide-editors?folder=services/billing", payload: { groups: [group.json().id] } }), 200);
    await makeToken("billing", email, "editor");
    await makeToken("owner as editor", "owner@hub.test", "editor");

    const forbidden = { error: "only Billing team and owners edit services/billing", status: 403 };
    for (const caller of ["editor", "owner as editor"] as const) {
      expect(await refused(caller, "create_guide", { path: "services/billing/new", text: other }), caller).toEqual(forbidden);
      expect(await refused(caller, "update_guide", { path, version, text: other }), caller).toEqual(forbidden);
      expect((await refused("viewer", "read_guide", { path: "services/billing/new" })).status).toBe(404);
      expect(await onDisk(guideFile(path))).toBe(text);
    }

    // The group's editor token and an owner's owner token write there; anyone's editor token writes elsewhere.
    const saved = await call("billing", "update_guide", { path, version, text: guideText("Invoices", "By the team.") });
    await call("billing", "create_guide", { path: "services/billing/new", text });
    await call("owner", "update_guide", { path, version: saved.version, text });
    await call("editor", "create_guide", { path: "services/search/query", text });
  });
});

describe("US-H4.3/AC5 viewer token", () => {
  const names = async (role: Role): Promise<string[]> => (await rpc(role, "tools/list")).tools.map((t: { name: string }) => t.name);

  it("is offered no writing tool; an editor token is offered all of them", async () => {
    const viewer = await names("viewer");
    expect(viewer).toContain("read_guide");
    for (const name of WRITERS) expect(viewer).not.toContain(name);
    expect(await names("editor")).toEqual(expect.arrayContaining(WRITERS));
  });

  it("a call by name is refused with \"forbidden\" and writes nothing", async () => {
    const path = "locked/page";
    const text = guideText("Locked", "Locked words.");
    const { version } = await call("editor", "create_guide", { path, text });
    const file = "example.json";
    const bytes = await onDisk(notebookFile(file));
    const other = guideText("Viewer", "Viewer words.");
    const attempts: [string, object][] = [
      ["create_guide", { path: "locked/new", text: other }],
      ["update_guide", { path, version, text: other }],
      ["edit_notebook_doc", { collection: "c", file, version: await versionOf(file), cell: 0, markdown: "Viewer words." }],
    ];
    for (const [name, args] of attempts) {
      expect(await refused("viewer", name, args), name).toEqual({ error: expect.stringMatching(/^forbidden/), status: 403 });
    }
    expect((await refused("viewer", "read_guide", { path: "locked/new" })).status).toBe(404);
    expect(await onDisk(guideFile(path))).toBe(text);
    expect(await onDisk(notebookFile(file))).toBe(bytes);
  });
});

// Last in this file: from here on the workspace's guides are a git repository that is read only in the hub.
describe("US-H12.4/AC2 the MCP tools on a read-only git source", () => {
  // A loopback address: the hub refuses to reach it, so no test here touches the network.
  const REPOSITORY = "https://127.0.0.1/acme/docs.git";
  const GIT_ENV = {
    ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Docs", GIT_AUTHOR_EMAIL: "docs@example.test", GIT_COMMITTER_NAME: "Docs", GIT_COMMITTER_EMAIL: "docs@example.test",
  };
  const path = "from-git/page";
  const text = guideText("From git", "The repository's words.");
  const git = async (...args: string[]): Promise<string> =>
    (await promisify(execFile)("git", args, { cwd: join(hub.dataDir, "w", "guides"), env: GIT_ENV })).stdout.trim();
  let version = "";
  let head = "";
  let turnedOn: { statusCode: number; body: string };

  beforeAll(async () => {
    version = (await call("editor", "create_guide", { path, text })).version;
    // The guides folder as an attach leaves it: a clone whose HEAD is the remote's branch.
    await git("init", "-q", "-b", "main");
    const info = join(hub.dataDir, "w", "guides", ".git", "info");
    await mkdir(info, { recursive: true });
    await writeFile(join(info, "exclude"), ".beepost-hub/\n");
    await git("add", "-A");
    await git("commit", "-q", "-m", "docs");
    head = await git("rev-parse", "HEAD");
    await git("update-ref", "refs/remotes/origin/main", head);
    const { database } = hub.app.store;
    const [ws] = await database.query<{ id: string }>("SELECT id FROM workspaces WHERE name = 'w'");
    await database.db.insert(database.t.docsSources).values({
      id: ws!.id, workspaceId: ws!.id, mount: "", sealId: ws!.id, state: "attached", url: REPOSITORY, branch: "main", credential: "none", head, updatedAt: new Date().toISOString(),
    });
    turnedOn = await hub.app.inject({ method: "PUT", url: "/api/workspaces/w/source", payload: { readOnly: true } });
  });

  it("create_guide, update_guide and delete_guide answer 409 with the repository; no file and no commit changes", async () => {
    const attempts: [string, object][] = [
      ["create_guide", { path: "from-git/new", text: guideText("New", "New words.") }],
      ["update_guide", { path, version, text: guideText("From git", "The hub's words.") }],
      ["delete_guide", { path, version }],
    ];
    for (const [name, args] of attempts) {
      expect(await refused("editor", name, args), name).toMatchObject({ error: expect.stringContaining(REPOSITORY), status: 409, repository: REPOSITORY });
    }
    expect(turnedOn.statusCode, turnedOn.body).toBe(200);
    expect((await refused("viewer", "read_guide", { path: "from-git/new" })).status).toBe(404);
    expect(await onDisk(guideFile(path))).toBe(text);
    expect(await git("rev-parse", "HEAD")).toBe(head);
    expect(await git("status", "--porcelain", "--untracked-files=all")).toBe("");
  });

  it("guides are still read, and notebook docs, which aren't in the repository, are still edited", async () => {
    expect(turnedOn.statusCode, turnedOn.body).toBe(200);
    expect((await call("editor", "read_guide", { path })).version).toBe(version);
    const file = "twins.json";
    const saved = await call("editor", "edit_notebook_doc", { collection: "c", file, version: await versionOf(file), cell: 0, markdown: "Edited beside a read-only source." });
    expect(await versionOf(file)).toBe(saved.version);
  });
});
