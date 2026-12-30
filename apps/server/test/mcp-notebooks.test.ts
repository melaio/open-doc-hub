// US-H4.4 — the MCP tools that write collections and notebooks, called with API tokens on the hub's own tool list. The hub
// runs with HUB_ENV_SETUP_ROLE=owner, so an env needs an owner, as on API-NOTEBOOK-SAVE. AC5 runs the notebooks with the
// real `beepost run` code (apps/cli) against a local mock server.
import { readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { itemIdOf, notebookItem, notebookOf, notebookSchema, readNotebook } from "@beepost-hub/format";
import { cli } from "../../cli/src/cli";
import { capture, ECHO_FLOW, envData, notebook, REQUESTS, SECRET } from "../../cli/test/notebooks";
import { startMock, type Mock } from "../../../packages/runner/test/mock";
import { ROLES, type Role } from "../src/auth/roles";
import { addUser, bearer, collection, invalid, login, sha256, startHub, withSession, type Hub } from "./hub";

const WRITERS = ["create_collection", "create_notebook", "update_notebook"];
const PING = notebook("request", "Ping", { method: "GET", url: "https://example.com/ping" });
const PONG = notebook("request", "Pong", { method: "GET", url: "https://example.com/pong" });

let hub: Hub;
let mock: Mock;
let url = "";
const tokens = {} as Record<Role, string>;

function must(res: { statusCode: number; body: string }, code: number): void {
  if (res.statusCode !== code) throw new Error(`${res.statusCode} ${res.body}`);
}

async function rpc(role: Role, method: string, params: object = {}) {
  const res = await hub.raw(bearer(tokens[role], {
    method: "POST", url: "/mcp", headers: { accept: "application/json, text/event-stream" }, payload: { jsonrpc: "2.0", id: 1, method, params },
  }));
  expect(res.statusCode, res.body).toBe(200);
  return res.json().result;
}

/** The tool's JSON answer; fails on a tool error. */
async function call(role: Role, name: string, args: object = {}) {
  const result = await rpc(role, "tools/call", { name, arguments: args });
  expect(result.isError, JSON.stringify(result)).toBeFalsy();
  return JSON.parse(result.content[0].text);
}

/** The tool error's `{ error, status, … }`; fails when the call succeeds. */
async function refused(role: Role, name: string, args: object = {}) {
  const result = await rpc(role, "tools/call", { name, arguments: args });
  expect(result.isError, JSON.stringify(result)).toBe(true);
  return JSON.parse(result.content[0].text);
}

const pathOf = (file: string, col = "c") => join(hub.dataDir, "w", col, ...file.split("/"));
const onDisk = (file: string, col = "c") => readFile(pathOf(file, col), "utf8");
/** create_notebook with the notebook a file's text holds. */
const create = (role: Role, file: string, text: string, col = "c") => {
  const nb = JSON.parse(text);
  return call(role, "create_notebook", { collection: col, file, kind: nb.kind, notebook: nb });
};
const absent = async (file: string) => expect((await refused("viewer", "read_notebook", { collection: "c", file })).status, file).toBe(404);
/** API-SECRET-SET and API-SECRET-REVEAL as the admin. */
async function setSecret(file: string, secret: { name: string; profile?: string; value: string }, col = "c"): Promise<void> {
  must(await hub.app.inject({ method: "PUT", url: `/api/workspaces/w/collections/${col}/secrets/${file}`, payload: secret }), 200);
}
async function reveal(file: string, ref: { name: string; profile?: string }): Promise<string> {
  const res = await hub.app.inject({ method: "POST", url: `/api/workspaces/w/collections/c/reveal/${file}`, payload: ref });
  must(res, 200);
  return res.json().value;
}

beforeAll(async () => {
  mock = await startMock();
  // The SSRF check is off for the mock's address only.
  hub = await startHub(undefined, { envSetupRole: "owner", run: { allow: "127.0.0.1/32" } });
  await collection(hub.app);
  await collection(hub.app, "other", "hidden");
  for (const role of ROLES) {
    const user = await addUser(hub, `${role}@hub.test`, role);
    const session = await login(hub.raw, user.email, user.password);
    const made = await hub.raw(withSession(session, { method: "POST", url: "/api/tokens", payload: { workspace: "w", role } }));
    must(made, 201);
    tokens[role] = made.json().token;
  }
  url = await hub.app.listen({ port: 0, host: "127.0.0.1" });
});
afterAll(async () => {
  await hub?.close();
  await mock?.close();
});

it("US-H4.4 an editor token is offered the tools; a viewer token isn't, and is refused by name", async () => {
  const names = async (role: Role): Promise<string[]> => (await rpc(role, "tools/list")).tools.map((t: { name: string }) => t.name);
  expect(await names("editor")).toEqual(expect.arrayContaining(WRITERS));
  const viewer = await names("viewer");
  for (const name of WRITERS) expect(viewer).not.toContain(name);
  const e = await refused("viewer", "create_notebook", { collection: "c", file: "viewer.json", kind: "request", notebook: JSON.parse(PING) });
  expect(e).toEqual({ error: expect.stringMatching(/^forbidden/), status: 403 });
  await absent("viewer.json");
});

describe("US-H4.4/AC1 create_collection", () => {
  const names = async () => (await call("viewer", "list_collections")).collections.map((c: { name: string }) => c.name);

  it("creates a collection in the token's workspace", async () => {
    const made = await call("editor", "create_collection", { name: "Login-tests_1.0" });
    expect(made).toMatchObject({ workspace: "w", name: "Login-tests_1.0" });
    expect(await names()).toContain("Login-tests_1.0");
  });

  it("refuses the names the route refuses, with its message", async () => {
    const before = await names();
    for (const name of ["", "..", ".hidden", "a/b", "has space", "x".repeat(65)]) {
      const route = await hub.app.inject({ method: "POST", url: "/api/workspaces/w/collections", payload: { name } });
      expect(route.statusCode, name).toBe(400);
      expect(await refused("editor", "create_collection", { name }), name).toEqual({ error: route.json().error, status: 400 });
    }
    for (const name of ["c", "guides"]) expect((await refused("editor", "create_collection", { name })).status, name).toBe(409);
    expect(await names()).toEqual(before);
  });

  it("never reaches another workspace", async () => {
    expect(await refused("owner", "create_collection", { name: "mine", workspace: "other" })).toEqual({ error: "not found", status: 404 });
  });
});

describe("US-H4.4/AC2 create_notebook", () => {
  it("writes a request, a flow and an env at their paths", async () => {
    const env = notebook("env", "Plain", { vars: [{ key: "baseUrl", value: "https://example.com" }], profiles: [] });
    for (const [file, text] of [["new/ping.json", PING], ["new/flow.json", ECHO_FLOW], ["new/env.json", env]] as const) {
      const saved = await create("owner", file, text);
      expect(saved).toMatchObject({ file, kind: JSON.parse(text).kind, name: JSON.parse(text).name, version: sha256(text) });
      expect(await onDisk(file)).toBe(text);
    }
  });

  it("an invalid notebook fails with notebookSchema's message and writes nothing", async () => {
    let tried = 0;
    for (const [name, nb] of Object.entries(invalid())) {
      const parsed = notebookSchema.safeParse(nb);
      if (parsed.success || Array.isArray(nb)) continue;
      tried++;
      const e = await refused("editor", "create_notebook", { collection: "c", file: "bad.json", kind: "request", notebook: nb });
      expect(e, name).toEqual({ error: parsed.error.issues[0]!.message, status: 422 });
    }
    expect(tried).toBeGreaterThan(8);
    // Not an object: refused with the arguments.
    expect((await refused("editor", "create_notebook", { collection: "c", file: "bad.json", kind: "request", notebook: [] })).status).toBe(400);
    await absent("bad.json");
  });

  it("a kind other than the notebook's, or a path outside the collection, writes nothing", async () => {
    const e = await refused("editor", "create_notebook", { collection: "c", file: "bad.json", kind: "flow", notebook: JSON.parse(PING) });
    expect(e.status).toBe(422);
    expect(e.error).toContain("request");
    await absent("bad.json");
    for (const file of ["../out.json", "/out.json", "notes.txt"]) {
      expect((await refused("editor", "create_notebook", { collection: "c", file, kind: "request", notebook: JSON.parse(PING) })).status, file).toBe(400);
    }
  });

  it("an existing path is an \"already exists\" error and keeps the notebook", async () => {
    await create("editor", "taken.json", PING);
    const e = await refused("editor", "create_notebook", { collection: "c", file: "taken.json", kind: "request", notebook: JSON.parse(PONG) });
    expect(e).toEqual({ error: expect.stringContaining("already exists"), status: 409 });
    expect(await onDisk("taken.json")).toBe(PING);
  });
});

describe("US-H4.4/AC3 update_notebook", () => {
  it("replaces the notebook on its version; a stale one answers the current version and writes nothing", async () => {
    const at = { collection: "c", file: "edit/ping.json" };
    await create("owner", at.file, PING);
    const { version } = await call("editor", "read_notebook", at);
    const saved = await call("editor", "update_notebook", { ...at, version, notebook: JSON.parse(PONG) });
    expect(saved).toMatchObject({ file: at.file, name: "Pong", version: sha256(PONG) });
    expect(await onDisk(at.file)).toBe(PONG);

    const e = await refused("editor", "update_notebook", { ...at, version, notebook: JSON.parse(PING) });
    expect(e).toEqual({ error: expect.stringContaining("has changed"), status: 409, version: saved.version });
    expect(await onDisk(at.file)).toBe(PONG);

    const { notebooks } = await call("viewer", "list_notebooks", { collection: "c" });
    expect(notebooks.find((n: { file: string }) => n.file === at.file).updatedBy).toMatchObject({ email: "editor@hub.test" });
    const { hits } = await call("viewer", "search", { query: "Pong", scope: "collections" });
    expect(hits).toEqual(expect.arrayContaining([expect.objectContaining({ collection: "c", path: at.file })]));
  });

  it("needs a version, a valid notebook and a notebook to replace", async () => {
    const at = { collection: "c", file: "edit/kept.json" };
    const { version } = await create("editor", at.file, PING);
    const none = await refused("editor", "update_notebook", { ...at, notebook: JSON.parse(PONG) });
    expect(none.status).toBe(400);
    expect(none.error).toContain("version");
    expect((await refused("editor", "update_notebook", { ...at, version, notebook: { ...JSON.parse(PONG), name: " " } })).status).toBe(422);
    expect((await refused("editor", "update_notebook", { ...at, file: "edit/nope.json", version, notebook: JSON.parse(PONG) })).status).toBe(404);
    expect(await onDisk(at.file)).toBe(PING);
  });
});

describe("US-H4.4/AC4 env secrets", () => {
  const KEY = "sk-live-1f2e";
  const PASSWORD = "pa55-admin";
  const ENV = notebook("env", "Staging", {
    vars: [
      { key: "baseUrl", value: "https://staging.example.com" },
      { key: "apiKey", value: "", secret: true },
      { key: "oldKey", value: "", off: true, secret: true },
    ],
    profiles: [{ id: "admin", name: "Admin", vars: [{ key: "username", value: "admin" }, { key: "password", value: "", secret: true }] }],
  });
  const dataOf = (text: string) => JSON.parse(text).cells[0].data;
  const withSecretsSet = async (file: string) => {
    await create("owner", file, ENV);
    await setSecret(file, { name: "apiKey", value: KEY });
    await setSecret(file, { name: "password", profile: "admin", value: PASSWORD });
    return call("owner", "read_notebook", { collection: "c", file });
  };

  it("declares a secret variable without a value", async () => {
    await create("owner", "env/declared.json", ENV);
    expect(await onDisk("env/declared.json")).toBe(ENV);
    const read = await call("owner", "read_notebook", { collection: "c", file: "env/declared.json" });
    expect(read.notebook.cells[0].data.vars[1]).toEqual({ name: "apiKey", secret: true, set: false });
  });

  it("refuses a value on a secret variable, names it without the value, and writes nothing", async () => {
    const cases: [string, object, string][] = [
      ["its own", { vars: [{ key: "apiKey", value: "sk-leak", secret: true }] }, "apiKey"],
      ["not a string", { vars: [{ key: "pin", value: 48151623, secret: true }] }, "pin"],
      ["as read_notebook shows it", { vars: [{ name: "apiKey", secret: true, set: true, value: "sk-leak" }] }, "apiKey"],
      ["secret by its name, in a profile", {
        vars: [{ key: "apiKey", value: "", secret: true }], profiles: [{ id: "qa", name: "QA", vars: [{ key: "apiKey", value: "sk-leak" }] }],
      }, "qa/apiKey"],
    ];
    for (const [name, data, label] of cases) {
      const nb = JSON.parse(notebook("env", "Leak", data));
      const e = await refused("owner", "create_notebook", { collection: "c", file: "env/leak.json", kind: "env", notebook: nb });
      expect(e.status, name).toBe(422);
      expect(e.error, name).toContain(label);
      expect(JSON.stringify(e), name).not.toMatch(/sk-leak|48151623/);
    }
    await absent("env/leak.json");
  });

  it("variables that aren't a list are refused, so no secret hides in them", async () => {
    const nb = JSON.parse(notebook("env", "Map", { vars: { apiKey: { value: "sk-leak", secret: true } } }));
    expect((await refused("owner", "create_notebook", { collection: "c", file: "env/map.json", kind: "env", notebook: nb })).status).toBe(422);
    await absent("env/map.json");
  });

  it("an env sent back as it was read, with an edit, keeps its stored secrets and what the read left out", async () => {
    const file = "env/kept.json";
    const read = await withSecretsSet(file);
    expect(JSON.stringify(read)).not.toContain(KEY);
    read.notebook.cells[0].data.vars.push({ key: "region", value: "eu" }, { key: "newKey", value: "", secret: true });
    await call("owner", "update_notebook", { collection: "c", file, version: read.version, notebook: read.notebook });

    const was = dataOf(ENV);
    expect(dataOf(await onDisk(file))).toEqual({
      ...was, vars: [...was.vars, { key: "region", value: "eu" }, { key: "newKey", value: "", secret: true }],
    });
    expect(await reveal(file, { name: "apiKey" })).toBe(KEY);
    expect(await reveal(file, { name: "password", profile: "admin" })).toBe(PASSWORD);
    const now = await call("owner", "read_notebook", { collection: "c", file });
    expect(now.notebook.cells[0].data.vars[1]).toEqual({ name: "apiKey", secret: true, set: true });
  });

  it("a variable that is already secret stays secret without its flag, and takes no value", async () => {
    const file = "env/unflagged.json";
    const { version } = await withSecretsSet(file);
    const before = await onDisk(file);
    const env = (value: string) => JSON.parse(notebook("env", "Staging", { vars: [{ key: "apiKey", value }], profiles: [] }));
    const e = await refused("owner", "update_notebook", { collection: "c", file, version, notebook: env("sk-leak") });
    expect(e.status).toBe(422);
    expect(JSON.stringify(e)).not.toContain("sk-leak");
    expect(await onDisk(file)).toBe(before);
    await call("owner", "update_notebook", { collection: "c", file, version, notebook: env("") });
    expect(dataOf(await onDisk(file)).vars).toEqual([{ key: "apiKey", value: "", secret: true }]);
    expect(await reveal(file, { name: "apiKey" })).toBe(KEY);
  });

  it("refuses to replace an env file that still holds secret values, rather than losing them", async () => {
    const file = "env/dropped.json";
    await create("owner", file, ENV);
    const plain = ENV.replace('"key": "apiKey",\n            "value": ""', `"key": "apiKey",\n            "value": "${KEY}"`);
    expect(plain).toContain(KEY);
    await writeFile(pathOf(file), plain);
    const { version } = await call("owner", "read_notebook", { collection: "c", file });
    const e = await refused("owner", "update_notebook", { collection: "c", file, version, notebook: JSON.parse(ENV) });
    expect(e.status).toBe(422);
    expect(JSON.stringify(e)).not.toContain(KEY);
    expect(await onDisk(file)).toBe(plain);
  });

  it("an env needs the env-setup role, as on the route", async () => {
    const e = await refused("editor", "create_notebook", { collection: "c", file: "env/editor.json", kind: "env", notebook: JSON.parse(ENV) });
    expect(e.status).toBe(403);
    await absent("env/editor.json");
    // Nor can a request become an env.
    const { version } = await create("editor", "env/request.json", PING);
    expect((await refused("editor", "update_notebook", { collection: "c", file: "env/request.json", version, notebook: JSON.parse(ENV) })).status).toBe(403);
    expect(await onDisk("env/request.json")).toBe(PING);
  });
});

describe("US-H4.4/AC5 H1 compatibility", () => {
  const COL = "suite";
  const DOCUMENTED = `${JSON.stringify({
    format: "melaio.notebook", version: 1, kind: "request", name: "Documented",
    cells: [
      { kind: "markdown", text: "# Documented\n\nCosts $$5, \"quoted\" café." },
      { kind: "beepost", variant: "request", data: { method: "GET", url: "{{baseUrl}}/doc" } },
      { kind: "test", text: "bee.test(\"ok\", () => bee.expect(bee.response.status).toBe(200));" },
    ],
  }, null, 2)}\n`;
  const files: Record<string, string> = {};

  async function run(args: string[]) {
    const c = capture({ BEEPOST_TOKEN: tokens.viewer }, tmpdir());
    const code = await cli(["run", ...args, "--hub", url], c.io);
    return { code, ...c };
  }

  beforeAll(async () => {
    await call("editor", "create_collection", { name: COL });
    Object.assign(files, {
      "echo.json": REQUESTS["echo.json"], "who.json": REQUESTS["who.json"], "documented.json": DOCUMENTED,
      "echo-flow.json": ECHO_FLOW, "env.json": notebook("env", "Mock", envData(mock.origin)),
    });
    for (const [file, text] of Object.entries(files)) await create("owner", file, text, COL);
    await setSecret("env.json", { name: "apiKey", value: SECRET }, COL);
  });

  it("opens unchanged: what the web UI loads and Melaio's file, and either's save of it gives the same bytes", async () => {
    for (const [file, text] of Object.entries(files)) {
      const base = `/api/workspaces/w/collections/${COL}`;
      // API-NOTEBOOK-GET: what the web UI opens. API-NOTEBOOK-EXPORT: the file Melaio opens.
      const opened = await hub.app.inject({ method: "GET", url: `${base}/notebooks/${file}` });
      const exported = await hub.app.inject({ method: "GET", url: `${base}/export/${file}` });
      must(opened, 200);
      must(exported, 200);
      expect(exported.body, file).toBe(text);
      expect(opened.json().notebook, file).toEqual(readNotebook(JSON.parse(text)));
      // Melaio's and the web UI's own way there and back (packages/format, golden-tested against Melaio).
      const item = notebookItem(readNotebook(JSON.parse(exported.body)), itemIdOf(file));
      expect(`${JSON.stringify(notebookOf(item), null, 2)}\n`, file).toBe(text);
    }
  });

  it("beepost run runs a request and a flow, with the env and its secret", async () => {
    const request = await run([`w/${COL}/echo.json`, "--env", "env.json"]);
    expect(request.err).toEqual([]);
    expect(request.code, request.text()).toBe(0);
    expect(mock.got.find((g) => g.url.startsWith("/echo"))?.headers["x-api-key"]).toBe(SECRET);
    expect(request.text()).not.toContain(SECRET);

    const flow = await run([`w/${COL}/echo-flow.json`, "--env", "env.json", "--profile", "bob"]);
    expect(flow.err).toEqual([]);
    expect(flow.code, flow.text()).toBe(0);
    expect(mock.got.some((g) => g.url === "/who/bob")).toBe(true);
  });

  it("a flow naming a request that doesn't exist is saved; the runner reports it", async () => {
    const flow = notebook("flow", "Missing", { nodes: [{ id: "n1", type: "request", name: "gone", ref: "repo:gone.json", x: 0, y: 0 }], edges: [] });
    await create("editor", "missing.json", flow, COL);
    const read = await call("viewer", "read_notebook", { collection: COL, file: "missing.json" });
    expect(read.refs.missing).toEqual([{ node: "n1", ref: "repo:gone.json" }]);
    const r = await run([`w/${COL}/missing.json`]);
    expect(r.code, r.text()).toBe(1);
    expect(r.text()).toContain("✗ gone");
  });
});
