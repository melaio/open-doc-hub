// US-H4.1 — API-MCP-ENDPOINT: MCP over Streamable HTTP with an API token. The tools here are samples that wrap real
// `API-…` IDs; the hub's own tools have their own tests (US-H4.2 to US-H4.7).
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import pkg from "../package.json" with { type: "json" };
import { ROLES, type Role } from "../src/auth/roles";
import { configFromEnv } from "../src/config";
import { tool, type Tool } from "../src/mcp/tools";
import { HubError } from "../src/storage/errors";
import { addUser, bearer, collection, fixture, importBytes, login, startHub, withSession, type Hub, type Session } from "./hub";

const NOTEBOOK = fixture("example-get.json");
const ACCEPT = { accept: "application/json, text/event-stream" };

let hub: Hub;
const lines: string[] = [];
const tokens: Record<string, { id: string; token: string }> = {};
let editorSession: Session;

const at = { collection: z.string(), file: z.string() };
const pathOf = (a: { collection: string; file: string }) => `${a.collection}/${a.file}`;
/** The sample tools, each with the lowest role its ACCESS row asks. */
const SAMPLES: { min: Role; tool: Tool }[] = [
  {
    min: "viewer",
    tool: tool({ name: "list_notebooks", description: "Lists notebooks (API-NOTEBOOK-LIST)", apiId: "API-NOTEBOOK-LIST", input: { collection: z.string() },
      handler: async (a, ctx) => ({ notebooks: await hub.app.store.listNotebooks(ctx.ws, a.collection) }) }),
  },
  {
    min: "viewer",
    tool: tool({ name: "read_notebook", description: "Reads a notebook (API-NOTEBOOK-GET)", apiId: "API-NOTEBOOK-GET", input: at,
      handler: async (a, ctx) => hub.app.store.getNotebook(ctx.ws, a.collection, a.file) }),
  },
  {
    min: "viewer",
    tool: tool({ name: "run_notebook", description: "Runs a notebook (API-RUN-START)", apiId: "API-RUN-START", input: at, target: pathOf,
      handler: async () => "ran" }),
  },
  {
    min: "editor",
    tool: tool({ name: "import_notebook", description: "Writes a notebook (API-NOTEBOOK-IMPORT)", apiId: "API-NOTEBOOK-IMPORT", input: { ...at, text: z.string() }, target: pathOf,
      handler: async (a, ctx) => hub.app.store.importNotebook(ctx.ws, a.collection, a.file, Buffer.from(a.text), ctx.principal.user.id) }),
  },
  {
    min: "editor",
    tool: tool({ name: "delete_notebook", description: "Deletes a notebook (API-NOTEBOOK-DELETE)", apiId: "API-NOTEBOOK-DELETE", input: at, target: pathOf,
      handler: async (a, ctx) => {
        await hub.app.store.deleteNotebook(ctx.ws, a.collection, a.file);
        return "deleted";
      } }),
  },
  {
    min: "editor",
    tool: tool({ name: "openapi_apply", description: "Imports an OpenAPI document (API-OPENAPI-APPLY)", apiId: "API-OPENAPI-APPLY", input: at, target: (a) => a.collection,
      handler: async () => "applied" }),
  },
  {
    min: "owner",
    tool: tool({ name: "rename_collection", description: "Renames a collection (API-COLLECTION-UPDATE)", apiId: "API-COLLECTION-UPDATE", input: at, target: (a) => a.collection,
      handler: async () => "renamed" }),
  },
  {
    min: "viewer",
    tool: tool({ name: "conflict", description: "Fails with a HubError (API-NOTEBOOK-GET)", apiId: "API-NOTEBOOK-GET", input: {},
      handler: async () => { throw new HubError(409, "the notebook changed", { version: "v2" }); } }),
  },
  {
    min: "viewer",
    tool: tool({ name: "crash", description: "Fails with a bug (API-NOTEBOOK-GET)", apiId: "API-NOTEBOOK-GET", input: {},
      handler: async () => { throw new Error("crashed at /srv/private"); } }),
  },
];

const message = (method: string, params: object = {}): InjectOptions =>
  ({ method: "POST", url: "/mcp", headers: ACCEPT, payload: { jsonrpc: "2.0", id: 1, method, params } });

const INITIALIZE = message("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });

async function rpc(who: string, method: string, params?: object) {
  const res = await hub.raw(bearer(tokens[who]!.token, message(method, params)));
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
}

const listed = async (who: string): Promise<string[]> => (await rpc(who, "tools/list")).result.tools.map((t: { name: string }) => t.name);
const call = async (who: string, name: string, args: object = {}) => (await rpc(who, "tools/call", { name, arguments: args })).result;
const errorIn = (result: { isError?: boolean; content: { text: string }[] }) => {
  expect(result.isError).toBe(true);
  return JSON.parse(result.content[0]!.text);
};

beforeAll(async () => {
  hub = await startHub(undefined, {
    mcpTools: SAMPLES.map((s) => s.tool),
    logger: { level: "info", stream: { write: (line: string) => void lines.push(line) } },
  });
  await collection(hub.app);
  await collection(hub.app, "other", "secret-plans");
  const res = await importBytes(hub.app, "base.json", NOTEBOOK);
  if (res.statusCode !== 201) throw new Error(res.body);
  for (const name of [...ROLES, "leaver"]) {
    const role = name === "leaver" ? "editor" : (name as Role);
    const user = await addUser(hub, `${name}@hub.test`, role);
    const session = await login(hub.raw, user.email, user.password);
    if (name === "editor") editorSession = session;
    const made = await hub.raw(withSession(session, { method: "POST", url: "/api/tokens", payload: { workspace: "w", role } }));
    if (made.statusCode !== 201) throw new Error(made.body);
    tokens[name] = made.json();
  }
});
afterAll(() => hub.close());
beforeEach(() => { lines.length = 0; });

describe("US-H4.1/AC1 MCP over Streamable HTTP", () => {
  it("initialize returns beepost-hub and its version", async () => {
    const res = await hub.raw(bearer(tokens.viewer!.token, INITIALIZE));
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-MCP-ENDPOINT");
    expect(res.json().result).toMatchObject({ serverInfo: { name: "beepost-hub", version: pkg.version }, capabilities: { tools: {} } });
  });

  it("the SDK's client connects over HTTP, lists the tools and calls one", async () => {
    const url = await hub.app.listen({ port: 0, host: "127.0.0.1" });
    const client = new Client({ name: "test", version: "1" });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", url), { requestInit: { headers: { authorization: `Bearer ${tokens.viewer!.token}` } } }));
      expect(client.getServerVersion()).toMatchObject({ name: "beepost-hub", version: pkg.version });
      const { tools } = await client.listTools();
      const read = tools.find((t) => t.name === "read_notebook");
      expect(read?.description).toContain("API-NOTEBOOK-GET");
      expect(read?.inputSchema).toMatchObject({ type: "object", required: ["collection", "file"] });
      const result = await client.callTool({ name: "read_notebook", arguments: { collection: "c", file: "base.json" } });
      expect(result.isError).toBeFalsy();
      expect(JSON.parse((result.content as { text: string }[])[0]!.text)).toMatchObject({ file: "base.json" });
    } finally {
      await client.close();
    }
  });

  it("a notification answers 202; GET and DELETE answer 405, as the SDK's stateless server", async () => {
    const { token } = tokens.viewer!;
    const note = await hub.raw(bearer(token, { method: "POST", url: "/mcp", headers: ACCEPT, payload: { jsonrpc: "2.0", method: "notifications/initialized" } }));
    expect(note.statusCode, note.body).toBe(202);
    for (const method of ["GET", "DELETE"] as const) {
      const res = await hub.raw(bearer(token, { method, url: "/mcp", headers: ACCEPT }));
      expect(res.statusCode, method).toBe(405);
      expect(res.headers.allow).toBe("POST");
    }
  });
});

describe("US-H4.1/AC2 API token only", () => {
  it("401 without a valid token, and for a session cookie alone", async () => {
    const get: InjectOptions = { method: "GET", url: "/mcp", headers: ACCEPT };
    const refused: Record<string, InjectOptions> = {
      nothing: INITIALIZE,
      "nothing, GET": get,
      "session and CSRF token": withSession(editorSession, INITIALIZE),
      "session cookie": { ...INITIALIZE, headers: { ...ACCEPT, cookie: editorSession.cookie } },
      "session, GET": withSession(editorSession, get),
      "wrong token": bearer("bph_0000000000000000_nope", INITIALIZE),
      "wrong token beside a session": bearer("nonsense", withSession(editorSession, INITIALIZE)),
      "not Bearer": { ...INITIALIZE, headers: { ...ACCEPT, authorization: `Basic ${tokens.editor!.token}` } },
    };
    for (const [what, opts] of Object.entries(refused)) {
      const res = await hub.raw(opts);
      expect(res.statusCode, what).toBe(401);
      expect(res.headers["www-authenticate"], what).toBe("Bearer");
    }
  });
});

describe("US-H4.1/AC3 tools/list follows the token's role", () => {
  const upTo = (role: Role) => SAMPLES.filter((s) => ROLES.indexOf(s.min) <= ROLES.indexOf(role)).map((s) => s.tool.name);

  for (const role of ROLES) {
    it(`a ${role} token sees the tools of its role`, async () => {
      expect(await listed(role)).toEqual(upTo(role));
    });
  }

  it("a viewer token sees no write, delete or import tool", async () => {
    const names = await listed("viewer");
    expect(names).toContain("read_notebook");
    for (const name of ["import_notebook", "delete_notebook", "openapi_apply", "rename_collection"]) expect(names).not.toContain(name);
  });

  it("a tool needs an endpoint a token can call, its ID in the description and, when audited, a target", () => {
    const def = { name: "x", input: {}, handler: async () => "" };
    expect(() => tool({ ...def, apiId: "API-NOT-IN-TABLE", description: "API-NOT-IN-TABLE" })).toThrow(/API token/);
    expect(() => tool({ ...def, apiId: "API-WORKSPACE-CREATE", description: "API-WORKSPACE-CREATE" })).toThrow(/API token/);
    expect(() => tool({ ...def, apiId: "API-NOTEBOOK-GET", description: "Reads" })).toThrow(/must name/);
    for (const apiId of ["API-NOTEBOOK-SAVE", "API-RUN-START"]) expect(() => tool({ ...def, apiId, description: apiId })).toThrow(/target/);
  });
});

describe("US-H4.1/AC4 tools/call is checked as the route", () => {
  it("a tool above the role is forbidden by name, and changes nothing", async () => {
    expect(errorIn(await call("viewer", "delete_notebook", { collection: "c", file: "base.json" }))).toEqual({ error: expect.stringMatching(/^forbidden/), status: 403 });
    expect((await call("viewer", "read_notebook", { collection: "c", file: "base.json" })).isError).toBeFalsy();
    expect(errorIn(await call("editor", "rename_collection", { collection: "c", file: "x" })).status).toBe(403);
    expect((await call("owner", "rename_collection", { collection: "c", file: "x" })).isError).toBeFalsy();
  });

  it("another workspace, a missing one, a missing collection and a missing file give the same error", async () => {
    const results = [
      await call("viewer", "list_notebooks", { workspace: "other", collection: "secret-plans" }),
      await call("viewer", "list_notebooks", { workspace: "nope", collection: "c" }),
      await call("viewer", "list_notebooks", { collection: "secret-plans" }),
      await call("viewer", "read_notebook", { collection: "c", file: "nope.json" }),
      // the workspace's 404 comes before the role's 403, as on the routes
      await call("viewer", "delete_notebook", { workspace: "other", collection: "secret-plans", file: "x.json" }),
    ];
    for (const r of results) expect(r).toEqual(results[0]);
    expect(errorIn(results[0])).toEqual({ error: "not found", status: 404 });
    expect((await call("viewer", "list_notebooks", { workspace: "w", collection: "c" })).isError).toBeFalsy();
  });

  it("follows the membership: a user removed from the workspace has no tools", async () => {
    expect(await listed("leaver")).toContain("delete_notebook");
    const res = await hub.app.inject({ method: "DELETE", url: "/api/workspaces/w/members/leaver@hub.test" });
    expect(res.statusCode, res.body).toBe(204);
    expect(await listed("leaver")).toEqual([]);
    expect(errorIn(await call("leaver", "read_notebook", { collection: "c", file: "base.json" }))).toEqual({ error: "not found", status: 404 });
  });
});

describe("US-H4.1/AC5 errors", () => {
  it("a HubError is a tool error with its message, status and details", async () => {
    expect(errorIn(await call("viewer", "conflict"))).toEqual({ error: "the notebook changed", status: 409, version: "v2" });
  });

  it("bad arguments are a 400 that names them", async () => {
    const e = errorIn(await call("viewer", "read_notebook", { collection: "c" }));
    expect(e.status).toBe(400);
    expect(e.error).toContain("file");
    expect(errorIn(await call("viewer", "conflict", { extra: 1 })).status).toBe(400);
  });

  it("any other error is an internal error: its message and stack stay in the log", async () => {
    const result = await call("viewer", "crash");
    expect(errorIn(result)).toEqual({ error: "internal error", status: 500 });
    expect(JSON.stringify(result)).not.toMatch(/private|\.ts|at /);
    expect(lines.join("")).toContain("crashed at /srv/private");
  });

  it("an unknown tool is a protocol error without a stack", async () => {
    const { error } = await rpc("viewer", "tools/call", { name: "nope", arguments: {} });
    expect(error.code).toBe(-32602);
    expect(JSON.stringify(error)).not.toMatch(/\.ts|\.js/);
  });
});

describe("US-H4.1/AC6 audit log", () => {
  const audits = () => lines.map((l) => JSON.parse(l)).filter((l) => l.mcp).map((l) => l.mcp);

  it("one line per write, delete, run and import, without argument values; none for a read", async () => {
    const text = JSON.stringify({ ...JSON.parse(NOTEBOOK.toString()), name: "ARGUMENT-VALUE" });
    expect((await call("editor", "import_notebook", { collection: "c", file: "new.json", text })).isError).toBeFalsy();
    await call("editor", "run_notebook", { collection: "c", file: "new.json" });
    await call("editor", "openapi_apply", { collection: "c", file: "x" });
    await call("editor", "delete_notebook", { collection: "c", file: "new.json" });
    await call("editor", "list_notebooks", { collection: "c" });
    const by = { user: "editor@hub.test", token: tokens.editor!.id, workspace: "w", status: 200 };
    expect(audits()).toEqual([
      { ...by, tool: "import_notebook", target: "c/new.json" },
      { ...by, tool: "run_notebook", target: "c/new.json" },
      { ...by, tool: "openapi_apply", target: "c" },
      { ...by, tool: "delete_notebook", target: "c/new.json" },
    ]);
    expect(lines.join("")).not.toContain("ARGUMENT-VALUE");
    expect(lines.join("")).not.toContain(tokens.editor!.token);
  });

  it("a refused or failed call is logged with its status", async () => {
    await call("viewer", "delete_notebook", { collection: "c", file: "base.json" });
    await call("editor", "delete_notebook", { collection: "c", file: "nope.json" });
    expect(audits()).toMatchObject([
      { user: "viewer@hub.test", tool: "delete_notebook", status: 403 },
      { user: "editor@hub.test", tool: "delete_notebook", target: "c/nope.json", status: 404 },
    ]);
  });
});

describe("US-H4.1/AC7 HUB_MCP", () => {
  it("is on by default and turned off by HUB_MCP=off", () => {
    expect(configFromEnv({}).mcp).toBe(true);
    expect(configFromEnv({ HUB_MCP: "on" }).mcp).toBe(true);
    expect(configFromEnv({ HUB_MCP: "off" }).mcp).toBe(false);
    expect(hub.app.hasRoute({ method: "POST", url: "/mcp" })).toBe(true);
  });

  it("off: /mcp is not registered and answers 404, with the web UI served too", async () => {
    const web = await mkdtemp(join(tmpdir(), "hub-web-"));
    await writeFile(join(web, "index.html"), "<!doctype html><title>hub</title>");
    // Keeps a shared HUB_DATABASE_URL database as the other hub left it.
    const off = await startHub(undefined, { mcp: false, webDir: web, signIn: false, keepDatabase: true });
    try {
      for (const method of ["GET", "POST", "DELETE"] as const) {
        expect(off.app.hasRoute({ method, url: "/mcp" }), method).toBe(false);
        const res = await off.raw({ method, url: "/mcp", headers: ACCEPT });
        expect(res.statusCode, method).toBe(404);
        expect(res.headers["x-api-id"], method).not.toBe("API-MCP-ENDPOINT");
      }
    } finally {
      await off.close();
      await rm(web, { recursive: true, force: true });
    }
  });
});
