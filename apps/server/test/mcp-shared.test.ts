// H13.1 — shared-only (`reader`) tokens over MCP (UC-001): API-MCP-ENDPOINT answers them only what the audiences share
// with their user's groups or the public, whatever the user's own role, and offers them nothing that writes or runs.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ROLES } from "../src/auth/roles";
import { addUser, bearer, collection, filesUnder, fixture, importBytes, login, sha256, startHub, withSession, type Hub, type Send, type Session } from "./hub";

interface Node { kind: string; path: string; children?: Node[] }
interface Result { isError?: boolean; content: { text: string }[] }

const NOTEBOOK = fixture("example-get.json");
const spec = (title: string) => [
  "openapi: 3.0.3", "info:", `  title: ${title}`, '  version: "1"', "paths:",
  "  /invoices:", "    get:", "      summary: List invoices", "      responses:", '        "200":', "          description: OK",
  "  /refunds:", "    post:", "      summary: Create a refund", "      responses:", '        "200":', "          description: OK",
  "",
].join("\n");
const GUIDES: Record<string, string> = {
  "partners/intro": "---\ntitle: Partner onboarding\n---\nThe quokka of the partners.\n",
  "partners/secret": "---\ntitle: Acquisition\n---\nThe quokka we buy next.\n",
  "internal/plan": "---\ntitle: Internal plan\n---\nThe quokka of the team.\n",
};

/** The only tools a shared-only token is offered: a new tool must be added here on purpose. */
const SHARED = ["guide_tree", "list_api_reference", "read_api_page", "read_guide", "search"];
const VIEWER = [...SHARED, "list_collections", "list_notebooks", "notebook_format", "read_notebook", "run_notebook"].sort();
const EDITOR = [
  ...VIEWER, "create_collection", "create_guide", "create_notebook", "delete_guide", "delete_notebook", "edit_notebook_doc",
  "openapi_apply", "openapi_preview", "update_guide", "update_notebook",
].sort();
const NOT_FOUND = { error: "not found", status: 404 };

let hub: Hub;
afterEach(() => hub?.close());

const admin: Send = (o) => hub.app.inject(o);
async function must(sent: ReturnType<Send>, code: number) {
  const res = await sent;
  if (res.statusCode !== code) throw new Error(`${res.statusCode} ${res.body}`);
  return res;
}

async function guide(path: string, text: string): Promise<void> {
  await must(admin({ method: "PUT", url: `/api/workspaces/w/guides/${path}`, headers: { "content-type": "text/markdown", "if-none-match": "*" }, payload: text }), 201);
}
const share = (target: Record<string, string>, audience: string, groups?: string[]) =>
  must(admin({ method: "PUT", url: "/api/workspaces/w/audience", payload: { ...target, audience, ...(groups ? { groups } : {}) } }), 200);
const join_ = (group: string, email: string) => must(admin({ method: "PUT", url: `/api/groups/${group}/members/${email}` }), 200);

/**
 * Workspace w: guides and the APIs billing and payroll. Partners reads the folder partners without its page secret, and
 * billing without POST /refunds; everything else is for members. Pat is in Partners and in no workspace.
 */
async function setup(): Promise<{ partners: string; pat: Session }> {
  hub = await startHub(undefined, { publicDocs: true });
  await collection(hub.app);
  await must(importBytes(hub.app, "example-get.json", NOTEBOOK), 201);
  for (const [path, text] of Object.entries(GUIDES)) await guide(path, text);
  for (const name of ["billing", "payroll"]) {
    await must(admin({ method: "POST", url: "/api/workspaces/w/collections", payload: { name } }), 201);
    await must(admin({ method: "POST", url: `/api/workspaces/w/collections/${name}/openapi/apply`, payload: { text: spec(name) } }), 200);
  }
  const partners = (await must(admin({ method: "POST", url: "/api/groups", payload: { name: "Partners" } }), 201)).json().id as string;
  await share({ folder: "partners" }, "groups", [partners]);
  await share({ page: "partners/secret" }, "members");
  await share({ api: "billing" }, "groups", [partners]);
  await share({ api: "billing", endpoint: "POST /refunds" }, "members");
  const user = await addUser(hub, "pat@hub.test");
  await join_(partners, user.email);
  return { partners, pat: await login(hub.raw, user.email, user.password) };
}

/** API-TOKEN-CREATE for workspace w. */
async function tokenOf(session: Session, role: string): Promise<string> {
  const res = await hub.raw(withSession(session, { method: "POST", url: "/api/tokens", payload: { workspace: "w", role } }));
  expect(res.statusCode, `a ${role} token: ${res.body}`).toBe(201);
  expect(res.json().role).toBe(role);
  return res.json().token;
}

async function rpc(token: string, method: string, params: object = {}) {
  const res = await hub.raw(bearer(token, {
    method: "POST", url: "/mcp", headers: { accept: "application/json, text/event-stream" }, payload: { jsonrpc: "2.0", id: 1, method, params },
  }));
  expect(res.statusCode, res.body).toBe(200);
  return res.json().result;
}
const listed = async (token: string): Promise<string[]> => (await rpc(token, "tools/list")).tools.map((t: { name: string }) => t.name).sort();
const send = (token: string, name: string, args: object = {}): Promise<Result> => rpc(token, "tools/call", { name, arguments: args });
/** The tool's text; fails on a tool error. */
async function textOf(token: string, name: string, args: object = {}): Promise<string> {
  const result = await send(token, name, args);
  expect(result.isError, `${name}: ${JSON.stringify(result)}`).toBeFalsy();
  return result.content[0]!.text;
}
const call = async (token: string, name: string, args: object = {}) => JSON.parse(await textOf(token, name, args));
/** The tool's error; fails when it answered. */
async function errorOf(token: string, name: string, args: object = {}) {
  const result = await send(token, name, args);
  expect(result.isError, `${name}: ${JSON.stringify(result)}`).toBe(true);
  return JSON.parse(result.content[0]!.text);
}

const paths = (nodes: Node[]): string[] => nodes.flatMap((n) => [n.path, ...paths(n.children ?? [])]).sort();
const guidesOf = async (token: string) => paths((await call(token, "guide_tree")).tree);
const apisOf = async (token: string) => (await call(token, "list_api_reference")).apis.map((a: { collection: string }) => a.collection).sort();
const hitsOf = async (token: string, query: string) => {
  const { total, hits } = await call(token, "search", { query });
  return { total, paths: hits.map((h: { path: string }) => h.path).sort() };
};

/** Every file the hub keeps, with its hash. */
async function contents(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const f of await filesUnder(hub.dataDir)) out[f] = sha256(await readFile(join(hub.dataDir, f)));
  return out;
}

describe("H13.1 shared-only tokens over MCP", () => {
  it("UC-001/AC1: a group reader's token lists and reads only the shared folder's pages and the shared API", async () => {
    const { pat } = await setup();
    const token = await tokenOf(pat, "reader");

    expect(await guidesOf(token)).toEqual(["partners", "partners/intro"]);
    expect(await apisOf(token)).toEqual(["billing"]);

    expect(await call(token, "read_guide", { path: "partners/intro" })).toMatchObject({ path: "partners/intro", text: GUIDES["partners/intro"] });
    const overview = await textOf(token, "read_api_page", { collection: "billing" });
    expect(overview).toContain("/invoices");
    expect(overview).not.toContain("/refunds");
    expect(await textOf(token, "read_api_page", { collection: "billing", endpoint: "GET /invoices" })).toContain("/invoices");
  });

  it("UC-001/AC2: search's hits, total and suggested word come from the shared pages only", async () => {
    const { pat } = await setup();
    const token = await tokenOf(pat, "reader");
    const member = await tokenOf(hub.admin!, "viewer");

    expect((await hitsOf(member, "quokka")).total).toBe(3);
    expect(await hitsOf(token, "quokka")).toEqual({ total: 1, paths: ["partners/intro"] });
    // The hidden endpoint and the notebooks are no hits either.
    expect(await hitsOf(token, "refund")).toEqual({ total: 0, paths: [] });
    expect((await hitsOf(member, "echo")).total).toBeGreaterThan(0);
    expect(await hitsOf(token, "echo")).toEqual({ total: 0, paths: [] });

    // A word of a hidden title is suggested to a member, never to the reader.
    expect((await call(member, "search", { query: "acquisitoin" })).suggestion).toBe("acquisition");
    expect(await textOf(token, "search", { query: "acquisitoin" })).not.toContain("acquisition");
    expect((await call(token, "search", { query: "onboardng" })).suggestion).toBe("onboarding");
  });

  it("UC-001/AC3: an owner's or an org admin's token reads only the public pages, and none while public docs are off", async () => {
    await setup();
    await guide("open/welcome", "---\ntitle: Welcome\n---\nThe quokka of everyone.\n");
    await share({ folder: "open" }, "public");
    const olive = await addUser(hub, "olive@hub.test", "owner");
    const tokens = [await tokenOf(await login(hub.raw, olive.email, olive.password), "reader"), await tokenOf(hub.admin!, "reader")];

    for (const token of tokens) {
      expect(await guidesOf(token)).toEqual(["open", "open/welcome"]);
      expect((await call(token, "read_guide", { path: "open/welcome" })).title).toBe("Welcome");
      expect(await apisOf(token)).toEqual([]);
      expect(await hitsOf(token, "quokka")).toEqual({ total: 1, paths: ["open/welcome"] });
      for (const path of ["partners/intro", "internal/plan"]) expect(await errorOf(token, "read_guide", { path })).toEqual(NOT_FOUND);
    }

    // The same hub, restarted with HUB_PUBLIC_DOCS off.
    await hub.app.close();
    hub = await startHub(hub.dataDir, { keepDatabase: true, publicDocs: false });
    for (const token of tokens) {
      expect(await listed(token)).toEqual([]);
      expect(await errorOf(token, "guide_tree")).toEqual(NOT_FOUND);
      expect(await errorOf(token, "read_guide", { path: "open/welcome" })).toEqual(NOT_FOUND);
    }
  });

  it("UC-001/AC4: a hidden page answers the same \"not found\" as one that doesn't exist", async () => {
    const { pat } = await setup();
    const token = await tokenOf(pat, "reader");

    for (const path of ["partners/secret", "internal/plan", "partners/nope", "nope"]) {
      expect(await errorOf(token, "read_guide", { path }), path).toEqual(NOT_FOUND);
    }
    for (const args of [
      { collection: "payroll" }, { collection: "payroll", endpoint: "GET /invoices" }, { collection: "nope" },
      { collection: "billing", endpoint: "POST /refunds" }, { collection: "billing", endpoint: "POST /nope" },
    ]) {
      expect(await errorOf(token, "read_api_page", args), JSON.stringify(args)).toEqual(NOT_FOUND);
    }
  });

  it("UC-001/AC5: a user out of the group has no tools and gets \"not found\"; the same token works once they are back", async () => {
    const { pat, partners } = await setup();
    const token = await tokenOf(pat, "reader");
    const works = async () => {
      expect(await listed(token)).toEqual(SHARED);
      expect((await call(token, "read_guide", { path: "partners/intro" })).title).toBe("Partner onboarding");
    };
    const stopped = async () => {
      expect(await listed(token)).toEqual([]);
      expect(await errorOf(token, "guide_tree")).toEqual(NOT_FOUND);
      expect(await errorOf(token, "read_guide", { path: "partners/intro" })).toEqual(NOT_FOUND);
    };
    await works();

    await must(admin({ method: "DELETE", url: `/api/groups/${partners}/members/pat@hub.test` }), 204);
    await stopped();
    await join_(partners, "pat@hub.test");
    await works();

    // E2: the same when the workspace stops sharing, and shares again.
    await share({ folder: "partners" }, "members");
    await share({ api: "billing" }, "members");
    await stopped();
    await share({ folder: "partners" }, "groups", [partners]);
    await works();
  });

  it("UC-001/AC6: an editor's shared-only token is neither offered nor allowed a tool that writes, runs or reads notebooks", async () => {
    const { partners } = await setup();
    const eddie = await addUser(hub, "eddie@hub.test", "editor");
    await join_(partners, eddie.email);
    const session = await login(hub.raw, eddie.email, eddie.password);
    const token = await tokenOf(session, "reader");
    const editor = await tokenOf(session, "editor");

    expect(await listed(token)).toEqual(SHARED);
    // What the user's role reads stays out of the token's reach.
    expect(await guidesOf(token)).toEqual(["partners", "partners/intro"]);

    // Arguments that would work with the user's editor token, on a page the shared-only token does read.
    const at = { collection: "c", file: "example-get.json" };
    const { version } = await call(editor, "read_notebook", at);
    const page = { path: "partners/intro", version: (await call(editor, "read_guide", { path: "partners/intro" })).version };
    const notebook = JSON.parse(NOTEBOOK.toString());
    const refused: Record<string, object> = {
      list_collections: {},
      list_notebooks: { collection: "c" },
      read_notebook: at,
      notebook_format: {},
      run_notebook: { collection: "c", notebook: at.file },
      create_collection: { name: "new" },
      create_notebook: { collection: "c", file: "new.json", kind: "request", notebook },
      update_notebook: { ...at, version, notebook: { ...notebook, name: "Changed" } },
      delete_notebook: { ...at, version },
      edit_notebook_doc: { ...at, version, cell: 0, markdown: "Changed" },
      create_guide: { path: "partners/new", text: "New\n" },
      update_guide: { ...page, text: "Changed\n" },
      delete_guide: page,
      openapi_preview: { collection: "billing", text: spec("changed") },
      openapi_apply: { collection: "billing", text: spec("changed") },
    };
    // Every tool outside the list is tried: a new one needs its arguments here.
    expect(Object.keys(refused).sort()).toEqual((await listed(editor)).filter((name) => !SHARED.includes(name)));

    const before = await contents();
    for (const [name, args] of Object.entries(refused)) expect((await errorOf(token, name, args)).status, name).toBe(403);
    expect(await contents()).toEqual(before);
    expect(await guidesOf(editor)).toEqual(["internal", "internal/plan", "partners", "partners/intro", "partners/secret"]);
  });

  it("UC-001/RULE-02: outside MCP the token is refused, on endpoints any signed-in user calls too", async () => {
    const { pat } = await setup();
    const token = await tokenOf(pat, "reader");
    for (const opts of [
      { method: "GET", url: "/api/groups" },
      { method: "GET", url: "/api/workspaces/w/members" },
      { method: "POST", url: "/api/tokens", payload: { workspace: "w", role: "reader" } },
      { method: "PUT", url: "/api/workspaces/w/guides/partners/new", headers: { "content-type": "text/markdown", "if-none-match": "*" }, payload: "# New\n" },
    ] as const) {
      expect((await hub.raw(bearer(token, opts))).statusCode, opts.url).toBe(403);
    }
    expect(await guidesOf(token)).toEqual(["partners", "partners/intro"]);
  });

  // Holds before shared-only tokens too: it guards RULE-04, so it is never red.
  it("UC-001/AC12: viewer, editor and owner tokens keep their tools and read the whole workspace", async () => {
    await setup();
    const tools = { viewer: VIEWER, editor: EDITOR, owner: EDITOR };
    for (const role of ROLES) {
      const user = await addUser(hub, `${role}@hub.test`, role);
      const token = await tokenOf(await login(hub.raw, user.email, user.password), role);
      expect(await listed(token), role).toEqual(tools[role]);
      expect(await guidesOf(token)).toEqual(["internal", "internal/plan", "partners", "partners/intro", "partners/secret"]);
      expect((await call(token, "read_guide", { path: "internal/plan" })).text).toBe(GUIDES["internal/plan"]);
      expect(await apisOf(token)).toEqual(["billing", "payroll"]);
      expect(await textOf(token, "read_api_page", { collection: "billing" })).toContain("/refunds");
      expect(await hitsOf(token, "quokka")).toEqual({ total: 3, paths: ["internal/plan", "partners/intro", "partners/secret"] });
      expect((await call(token, "read_notebook", { collection: "c", file: "example-get.json" })).file).toBe("example-get.json");
    }
  });
});
