// US-H4.2 — the MCP read tools, each called with a viewer's API token on the hub's own tool list.
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addUser, ADMIN, bearer, collection, fixture, fixtures, importBytes, invalid, login, NB, startHub, withSession, type Hub } from "./hub";

const SPEC = [
  "openapi: 3.0.3",
  "info:",
  "  title: Shop API",
  "  version: \"2.1.0\"",
  "paths:",
  "  /v1/carts:",
  "    post:",
  "      tags: [Carts]",
  "      summary: Create a cart",
  "      responses:",
  "        \"201\":",
  "          description: Created",
  "",
].join("\n");
const INSTALL = "---\ntitle: Install the SDK\n---\nRun the quokka installer.\n";
const ELSEWHERE = "---\ntitle: Hidden plan\n---\nThe quokka of another workspace.\n";
/** The secret values of env/staging.json: by `secret: true`, or by the name of a variable that has it. */
const VALUES = ["sk-staging-123", "hunter2", "pa55", "sk-user-456"];
const UNSET = JSON.stringify({
  format: "melaio.notebook", version: 1, kind: "env", name: "Unset",
  cells: [{ kind: "beepost", variant: "env", data: { vars: [{ key: "apiKey", value: "", secret: true }] } }],
});
const TOOLS = [
  "list_collections", "list_notebooks", "read_notebook", "guide_tree", "read_guide",
  "list_api_reference", "read_api_page", "search", "notebook_format",
];

let hub: Hub;
let token = "";

function must(res: { statusCode: number; body: string }, code: number): void {
  if (res.statusCode !== code) throw new Error(`${res.statusCode} ${res.body}`);
}

async function rpc(method: string, params: object = {}) {
  const res = await hub.raw(bearer(token, {
    method: "POST", url: "/mcp", headers: { accept: "application/json, text/event-stream" }, payload: { jsonrpc: "2.0", id: 1, method, params },
  }));
  expect(res.statusCode, res.body).toBe(200);
  return res.json().result;
}

/** The tool's text; fails on a tool error. */
async function textOf(name: string, args: object = {}): Promise<string> {
  const result = await rpc("tools/call", { name, arguments: args });
  expect(result.isError, JSON.stringify(result)).toBeFalsy();
  return result.content[0].text;
}
const call = async (name: string, args: object = {}) => JSON.parse(await textOf(name, args));
const get = async (url: string) => {
  const res = await hub.raw(bearer(token, { method: "GET", url }));
  expect(res.statusCode, res.body).toBe(200);
  return res;
};

async function guide(ws: string, path: string, text: string): Promise<void> {
  must(await hub.app.inject({ method: "PUT", url: `/api/workspaces/${ws}/guides/${path}`, headers: { "content-type": "text/markdown", "if-none-match": "*" }, payload: text }), 201);
}
async function openapi(ws: string, col: string): Promise<void> {
  must(await hub.app.inject({ method: "POST", url: `/api/workspaces/${ws}/collections/${col}/openapi/apply`, payload: { text: SPEC } }), 200);
}

beforeAll(async () => {
  hub = await startHub();
  await collection(hub.app);
  must(await hub.app.inject({ method: "POST", url: "/api/workspaces/w/collections", payload: { name: "store" } }), 201);
  await collection(hub.app, "other", "hidden");
  for (const file of ["example-get.json", "example-post.json", "example.json", "env/staging.json"]) {
    must(await importBytes(hub.app, file, fixture(file)), 201);
  }
  must(await importBytes(hub.app, "env/unset.json", UNSET), 201);
  await openapi("w", "store");
  await openapi("other", "hidden");
  await guide("w", "getting-started/install", INSTALL);
  await guide("other", "plans/hidden", ELSEWHERE);
  const user = await addUser(hub, "viewer@hub.test", "viewer");
  const session = await login(hub.raw, user.email, user.password);
  const made = await hub.raw(withSession(session, { method: "POST", url: "/api/tokens", payload: { workspace: "w", role: "viewer" } }));
  must(made, 201);
  token = made.json().token;
});
afterAll(() => hub.close());

it("US-H4.2 a viewer token is offered every read tool", async () => {
  const { tools } = await rpc("tools/list");
  expect(tools.map((t: { name: string }) => t.name)).toEqual(expect.arrayContaining(TOOLS));
});

describe("US-H4.2/AC1 collections and notebooks", () => {
  it("list_collections names the collections of the token's workspace only", async () => {
    const { collections } = await call("list_collections");
    expect(collections.map((c: { name: string }) => c.name)).toEqual(["c", "store"]);
  });

  it("list_notebooks gives name, path, kind, last editor and version, as the route", async () => {
    const listed = await call("list_notebooks", { collection: "c" });
    expect(listed).toEqual((await get(`${NB}/notebooks`)).json());
    const by = { updatedBy: { email: ADMIN.email }, version: expect.stringMatching(/^[0-9a-f]{64}$/) };
    expect(listed.notebooks).toEqual(expect.arrayContaining([
      expect.objectContaining({ file: "example-get.json", name: "Echo a GET", kind: "request", version: by.version }),
      expect.objectContaining({ file: "example.json", name: "Echo twice", kind: "flow", version: by.version }),
      expect.objectContaining({ file: "env/staging.json", name: "Staging", kind: "env", version: by.version }),
    ]));
    for (const n of listed.notebooks) expect(n.updatedBy).toMatchObject(by.updatedBy);
  });
});

describe("US-H4.2/AC2 read_notebook", () => {
  it("returns a request's and a flow's JSON and version, as the route", async () => {
    for (const file of ["example-get.json", "example.json"]) {
      const res = await get(`${NB}/notebooks/${file}`);
      const read = await call("read_notebook", { collection: "c", file });
      expect(read).toEqual(res.json());
      expect(res.headers.etag).toBe(`"${read.version}"`);
      expect(read.notebook.cells.some((c: { kind: string }) => c.kind === "beepost")).toBe(true);
    }
  });

  it("an env's secret variables are { name, secret, set }, in its vars and its profiles; plain ones keep their value", async () => {
    const text = await textOf("read_notebook", { collection: "c", file: "env/staging.json" });
    for (const value of VALUES) expect(text).not.toContain(value);
    const read = JSON.parse(text);
    expect(read.version).toBe((await get(`${NB}/notebooks/env/staging.json`)).json().version);
    const { data } = read.notebook.cells.find((c: { kind: string }) => c.kind === "beepost");
    expect(data.vars).toEqual([
      { key: "baseUrl", value: "https://staging.example.com" },
      { name: "apiKey", secret: true, set: true },
      { key: "region", value: "eu", off: true },
    ]);
    expect(data.profiles.map((p: { vars: unknown }) => p.vars)).toEqual([
      [{ key: "username", value: "admin" }, { name: "password", secret: true, set: true }],
      [{ key: "username", value: "user" }, { name: "password", secret: true, set: true }, { name: "apiKey", secret: true, set: true }],
    ]);
  });

  it("a secret without a stored value has set: false", async () => {
    const read = await call("read_notebook", { collection: "c", file: "env/unset.json" });
    expect(read.notebook.cells[0].data.vars).toEqual([{ name: "apiKey", secret: true, set: false }]);
  });
});

describe("US-H4.2/AC3 guides", () => {
  it("guide_tree returns the groups and their pages", async () => {
    const { tree } = await call("guide_tree");
    expect(tree).toEqual([{
      kind: "group", path: "getting-started", slug: "getting-started", title: "Getting started",
      children: [{ kind: "page", path: "getting-started/install", slug: "install", title: "Install the SDK" }],
    }]);
  });

  it("read_guide returns the guide's Markdown and its version", async () => {
    const read = await call("read_guide", { path: "getting-started/install" });
    const res = await get("/api/workspaces/w/guides/getting-started/install");
    expect(read).toMatchObject({ path: "getting-started/install", title: "Install the SDK", text: INSTALL });
    expect(res.headers.etag).toBe(`"${read.version}"`);
  });
});

describe("US-H4.2/AC4 API Reference", () => {
  it("list_api_reference lists the APIs of the token's workspace only", async () => {
    const { apis } = await call("list_api_reference");
    expect(apis).toHaveLength(1);
    expect(apis[0]).toMatchObject({ workspace: "w", collection: "store", title: "Shop API", version: "2.1.0" });
  });

  it("read_api_page returns the overview and an endpoint page, the same text as their .md views", async () => {
    const overview = await textOf("read_api_page", { collection: "store" });
    expect(overview).toContain("Shop API");
    expect(overview).toBe((await get("/w/w/c/store/api.md")).body);
    const endpoint = await textOf("read_api_page", { collection: "store", endpoint: "POST /v1/carts" });
    expect(endpoint).toContain("/v1/carts");
    expect(endpoint).toBe((await get("/w/w/c/store/api/POST/v1/carts.md")).body);
  });
});

describe("US-H4.2/AC5 search", () => {
  it("returns hits with kind, title, path and snippet, from the token's workspace only", async () => {
    const { total, hits } = await call("search", { query: "quokka" });
    expect(total).toBe(1);
    expect(hits).toEqual([{ kind: "guide", title: "Install the SDK", path: "getting-started/install", snippet: expect.stringContaining("quokka") }]);
  });

  it("an endpoint's and a notebook's hit name what the read tools take", async () => {
    const api = await call("search", { query: "cart", scope: "api" });
    expect(api.hits).toEqual([expect.objectContaining({ kind: "endpoint", title: "Create a cart", collection: "store", method: "POST", path: "/v1/carts" })]);
    const { hits } = await call("search", { query: "echo", scope: "collections" });
    expect(hits).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "notebook", title: "Echo a GET", collection: "c", path: "example-get.json" })]));
  });

  it("never finds or shows a secret value", async () => {
    for (const value of VALUES) expect((await call("search", { query: value, scope: "collections" })).hits.map((h: { snippet: string }) => h.snippet).join()).not.toContain(value);
    const staging = await textOf("search", { query: "staging" });
    expect(staging).toContain("env/staging.json");
    for (const value of VALUES) expect(staging).not.toContain(value);
  });
});

describe("US-H4.2/AC6 notebook_format", () => {
  it("describes the three kinds; its schema accepts every fixture and rejects broken notebooks", async () => {
    const { description, schema } = await call("notebook_format");
    for (const word of ["request", "flow", "environment", "secret"]) expect(description).toContain(word);
    const check = new AjvJsonSchemaValidator().getValidator(schema);
    const kinds = new Set<string>();
    for (const { file, text } of fixtures()) {
      const nb = JSON.parse(text);
      kinds.add(nb.kind);
      const r = check(nb);
      expect(r.valid, `${file}: ${r.errorMessage}`).toBe(true);
    }
    expect([...kinds].sort()).toEqual(["env", "flow", "request"]);
    for (const [name, nb] of Object.entries(invalid())) {
      // Draft-07 can't count the beepost cells: the description says there is exactly one.
      const accepted = name === "exactly 200 cells" || name === "two beepost cells";
      expect(check(nb).valid, name).toBe(accepted);
    }
  });
});
