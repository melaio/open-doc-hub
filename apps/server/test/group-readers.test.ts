// US-H5.3 — group readers: a hub user in no workspace but in a group reads what the workspace's audiences share with
// that group, and nothing else: hidden pages answer the 404 of missing ones, the rest of the workspace 403.
import { afterEach, describe, expect, it } from "vitest";
import { addUser, ADMIN, bearer, collection, login, NB, startHub, withSession, type Hub, type Send } from "./hub";

interface Node { kind: string; path: string; id?: string; children?: Node[] }

const op = (path: string, method: string, extra: string[]) => [
  `  ${path}:`, `    ${method}:`, ...extra.map((l) => `      ${l}`), "      responses:", '        "200":', "          description: OK", '        "404":', "          description: Not found",
];
const BILLING = [
  "openapi: 3.0.3", "info:", "  title: Billing", '  version: "1"', "tags:", "  - name: Invoices", "  - name: Refunds", "paths:",
  ...op("/invoices", "get", ["operationId: listInvoices", "tags: [Invoices]"]),
  ...op("/refunds", "post", ["operationId: createRefund", "tags: [Refunds]"]),
  ...op("/status", "get", ["tags: [Refunds]"]),
  "",
].join("\n");
/** The endpoint ids of an API Reference tree. */
const ids = (nodes: Node[]): string[] => nodes.flatMap((n) => (n.kind === "group" ? ids(n.children ?? []) : [n.id!])).sort();

let hub: Hub;
afterEach(() => hub?.close());

const admin: Send = (o) => hub.app.inject(o);
const paths = (nodes: Node[]): string[] => nodes.flatMap((n) => [n.path, ...paths(n.children ?? [])]).sort();

async function guide(path: string): Promise<void> {
  const res = await admin({ method: "PUT", url: `/api/workspaces/w/guides/${path}`, headers: { "content-type": "text/markdown", "if-none-match": "*" }, payload: `---\ntitle: ${path}\n---\nHello\n` });
  expect(res.statusCode, res.body).toBe(201);
}

async function signedIn(email: string): Promise<Send> {
  const user = await addUser(hub, email);
  const session = await login(hub.raw, user.email, user.password);
  return (o) => hub.raw(withSession(session, o));
}

/** Workspace w with guides, group Partners and Pat, in Partners and in no workspace. */
async function setup(): Promise<{ reader: Send; partners: string }> {
  hub = await startHub(undefined, { publicDocs: true });
  await collection(hub.app);
  for (const p of ["partners/intro", "partners/more/deep", "partners/secret", "internal/plan", "top"]) await guide(p);
  const g = await admin({ method: "POST", url: "/api/groups", payload: { name: "Partners" } });
  expect(g.statusCode, g.body).toBe(201);
  const reader = await signedIn("pat@hub.test");
  expect((await join(g.json().id)).statusCode).toBe(200);
  return { reader, partners: g.json().id };
}

const join = (group: string) => admin({ method: "PUT", url: `/api/groups/${group}/members/pat@hub.test` });
const share = async (target: Record<string, string>, audience: string, groups?: string[]) => {
  const res = await admin({ method: "PUT", url: "/api/workspaces/w/audience", payload: { ...target, audience, ...(groups ? { groups } : {}) } });
  expect(res.statusCode, res.body).toBe(200);
};
async function api(name: string): Promise<void> {
  expect((await admin({ method: "POST", url: "/api/workspaces/w/collections", payload: { name } })).statusCode).toBe(201);
  const res = await admin({ method: "POST", url: `/api/workspaces/w/collections/${name}/openapi/apply`, payload: { text: BILLING } });
  expect(res.statusCode, res.body).toBe(200);
}
const tree = (send: Send) => send({ method: "GET", url: "/api/workspaces/w/guides" });
interface Answer { total: number; suggestion?: string; groups: { kind: string; count: number; hits: { url: string }[] }[] }
async function find(send: Send, q: string, scope = "all", ws?: string): Promise<Answer> {
  const res = await send({ method: "GET", url: `/api/search?q=${encodeURIComponent(q)}&scope=${scope}${ws ? `&ws=${ws}` : ""}` });
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
}
const urls = (a: Answer): string[] => a.groups.flatMap((g) => g.hits.map((h) => h.url)).sort();
const page = (send: Send, path: string) => send({ method: "GET", url: `/api/workspaces/w/guides/${path}` });
const page2 = page;

describe("US-H5.3 group readers", () => {
  it("AC1: a reader lists and reads only the shared API, reduced to its visible endpoints; other APIs and guides answer 404", async () => {
    const { reader, partners } = await setup();
    await api("billing");
    await api("other");
    await share({ api: "billing" }, "groups", [partners]);
    await share({ api: "billing", endpoint: "POST /refunds" }, "members");

    const list = await reader({ method: "GET", url: "/api/apiref" });
    expect(list.statusCode, list.body).toBe(200);
    expect(list.json().apis.map((a: { collection: string }) => a.collection)).toEqual(["billing"]);
    expect((await admin({ method: "GET", url: "/api/apiref" })).json().apis.map((a: { collection: string }) => a.collection).sort()).toEqual(["billing", "other"]);

    const ref = (send: Send, col: string, endpoint?: string) =>
      send({ method: "GET", url: `/api/workspaces/w/collections/${col}/apiref${endpoint ? `?endpoint=${encodeURIComponent(endpoint)}` : ""}` });
    const overview = await ref(reader, "billing");
    expect(overview.statusCode, overview.body).toBe(200);
    expect(overview.json().page).toMatchObject({ kind: "overview", endpoints: 2 });
    expect(ids(overview.json().tree)).toEqual(["GET /invoices", "GET /status"]);
    expect(overview.json().markdown).not.toContain("/refunds");
    expect(ids((await ref(admin, "billing")).json().tree)).toEqual(["GET /invoices", "GET /status", "POST /refunds"]);

    const page = await ref(reader, "billing", "GET /invoices");
    expect(page.statusCode, page.body).toBe(200);
    expect(page.json().page.notebook).toBeNull();
    expect((await ref(admin, "billing", "GET /invoices")).json().page.notebook).toEqual(expect.any(String));
    const hidden = await ref(reader, "billing", "POST /refunds");
    expect(hidden.statusCode).toBe(404);
    expect(hidden.json()).toEqual({ error: "Billing has no endpoint POST /refunds" });
    expect((await ref(reader, "billing", "POST /nope")).json()).toEqual({ error: "Billing has no endpoint POST /nope" });
    const other = await ref(reader, "other");
    expect(other.statusCode).toBe(404);
    expect(other.json()).toEqual({ error: "collection other has no OpenAPI document: import one first" });

    const spec = await reader({ method: "GET", url: "/api/workspaces/w/collections/billing/apiref/openapi" });
    expect(spec.statusCode, spec.body).toBe(200);
    expect(spec.body).toContain("/invoices");
    expect(spec.body).toContain("/status");
    expect(spec.body).not.toContain("/refunds");
    expect((await admin({ method: "GET", url: "/api/workspaces/w/collections/billing/apiref/openapi" })).body).toBe(BILLING);
    expect((await reader({ method: "GET", url: "/api/workspaces/w/collections/other/apiref/openapi" })).statusCode).toBe(404);

    // Nothing of the guides is shared: the tree is empty and a page is missing.
    expect((await tree(reader)).json().tree).toEqual([]);
    expect((await page2(reader, "top")).statusCode).toBe(404);
  });

  it("AC2: the guide tree has only the shared pages and the folders on their path; the workspace lists as reader", async () => {
    const { reader, partners } = await setup();
    // Nothing shared yet: the workspace is unknown to them.
    expect((await tree(reader)).statusCode).toBe(404);
    expect((await reader({ method: "GET", url: "/api/workspaces" })).json().workspaces).toEqual([]);

    await share({ folder: "partners" }, "groups", [partners]);
    await share({ page: "partners/secret" }, "members");
    const res = await tree(reader);
    expect(res.statusCode, res.body).toBe(200);
    expect(paths(res.json().tree)).toEqual(["partners", "partners/intro", "partners/more", "partners/more/deep"]);
    expect(res.json().audiences).toEqual({ partners: "groups", "partners/intro": "groups", "partners/more": "groups", "partners/more/deep": "groups" });
    expect((await reader({ method: "GET", url: "/api/workspaces" })).json().workspaces).toEqual([expect.objectContaining({ name: "w", role: "reader" })]);
    // A member still sees every page.
    expect(paths((await tree(admin)).json().tree)).toEqual(expect.arrayContaining(["internal/plan", "partners/secret", "top"]));
  });

  it("US-H7.3: a folder's page is shown by its own audience, and API-GUIDE-LINKS names only pages the reader reads", async () => {
    const { reader, partners } = await setup();
    await guide("partners/index");
    const links = (page: string) => reader({ method: "POST", url: "/api/workspaces/w/guides/links", payload: { page, hrefs: ["intro.md", "../top.md", "./"] } });
    await share({ page: "partners/index" }, "groups", [partners]);
    expect((await tree(reader)).json().tree).toEqual([expect.objectContaining({ path: "partners", page: "partners/index", children: [] })]);
    expect((await links("partners/index")).json().links).toEqual({ "./": { kind: "page", path: "partners/index" } });
    expect((await links("top")).statusCode).toBe(404);

    await share({ folder: "partners" }, "groups", [partners]);
    await share({ page: "partners/index" }, "members");
    const [folder] = (await tree(reader)).json().tree;
    expect(folder.page).toBeUndefined();
    expect((await links("partners/secret")).json().links["intro.md"]).toEqual({ kind: "page", path: "partners/intro" });
  });

  it("AC3: a hidden page answers the same 404 as a missing one; API-GUIDE-ENDPOINTS shows a reader no notebook endpoint", async () => {
    const { reader, partners } = await setup();
    await share({ folder: "partners" }, "groups", [partners]);
    expect((await page(reader, "partners/intro")).statusCode).toBe(200);
    const hidden = await page(reader, "internal/plan");
    const missing = await page(reader, "internal/nope");
    expect(hidden.statusCode).toBe(404);
    expect(missing.statusCode).toBe(404);
    expect(hidden.json()).toEqual({ error: "no guide internal/plan" });
    expect(missing.json()).toEqual({ error: "no guide internal/nope" });
    expect((await page(admin, "internal/plan")).statusCode).toBe(200);
    expect((await reader({ method: "GET", url: "/api/workspaces/w/endpoints" })).json()).toEqual({ endpoints: [] });
  });

  it("AC3: Markdown and llms.txt hold only the shared pages and endpoints; a hidden page answers the 404 of a missing one", async () => {
    const { reader, partners } = await setup();
    await api("billing");
    await api("other");
    await share({ folder: "partners" }, "groups", [partners]);
    await share({ page: "partners/secret" }, "members");
    await share({ api: "billing" }, "groups", [partners]);
    await share({ api: "billing", endpoint: "POST /refunds" }, "members");
    const md = (send: Send, rest: string) => send({ method: "GET", url: `/w/w/${rest}.md` });

    const shown = await md(reader, "guides/partners/intro");
    expect(shown.statusCode, shown.body).toBe(200);
    expect(shown.body).toContain("Hello");
    const hidden = await md(reader, "guides/internal/plan");
    expect(hidden.statusCode).toBe(404);
    expect(hidden.json()).toEqual({ error: "no guide internal/plan" });
    expect((await md(reader, "guides/internal/nope")).json()).toEqual({ error: "no guide internal/nope" });
    expect((await md(admin, "guides/internal/plan")).statusCode).toBe(200);

    const overview = await md(reader, "c/billing/api");
    expect(overview.statusCode, overview.body).toBe(200);
    expect(overview.body).toContain("/invoices");
    expect(overview.body).not.toContain("/refunds");
    const refund = await md(reader, "c/billing/api/POST/refunds");
    expect(refund.statusCode).toBe(404);
    expect(refund.json()).toEqual({ error: "Billing has no endpoint POST /refunds" });
    expect((await md(admin, "c/billing/api/POST/refunds")).statusCode).toBe(200);
    expect((await md(reader, "c/other/api")).statusCode).toBe(404);

    const llms = await reader({ method: "GET", url: "/llms.txt" });
    expect(llms.statusCode, llms.body).toBe(200);
    expect(llms.body).toContain("/w/w/guides/partners/intro.md");
    expect(llms.body).not.toContain("internal/plan");
    expect(llms.body).not.toContain("partners/secret");
    expect(llms.body).toContain("/w/w/c/billing/api/GET/invoices.md");
    expect(llms.body).not.toContain("/refunds");
    expect(llms.body).not.toContain("/c/other/");
    const full = (await admin({ method: "GET", url: "/llms.txt" })).body;
    expect(full).toContain("internal/plan");
    expect(full).toContain("/w/w/c/billing/api/POST/refunds.md");
    expect(full).toContain("/c/other/");
  });

  it("AC3: search shows a reader only the shared pages and endpoints, and suggests words from them only", async () => {
    const { reader, partners } = await setup();
    await api("billing");
    await share({ folder: "partners" }, "groups", [partners]);
    await share({ page: "partners/secret" }, "members");
    await share({ api: "billing" }, "groups", [partners]);
    await share({ api: "billing", endpoint: "POST /refunds" }, "members");

    const hello = await find(reader, "hello", "guides");
    expect(urls(hello)).toEqual(["/w/w/guides/partners/intro", "/w/w/guides/partners/more/deep"]);
    expect(hello.total).toBe(2);
    expect((await find(admin, "hello", "guides")).total).toBe(5);

    const billing = await find(reader, "billing", "api");
    expect(urls(billing)).toEqual(["/w/w/c/billing/api/GET/invoices", "/w/w/c/billing/api/GET/status"]);
    expect(billing.total).toBe(2);
    expect((await find(admin, "billing", "api")).total).toBe(3);
    // Notebooks are for members only.
    expect((await find(reader, "billing")).groups.find((g) => g.kind === "notebook")?.count).toBe(0);
    expect((await find(reader, "hello", "all", "w")).total).toBe(2);

    // "Did you mean" comes from what the reader reads only.
    expect((await find(admin, "internel", "guides")).suggestion).toBe("internal");
    const none = await find(reader, "internel", "guides");
    expect(none.total).toBe(0);
    expect(none.suggestion).not.toBe("internal");
  });

  it("AC4: a group reader gets 403 from the rest of the workspace; a user nothing is shared with still gets 404", async () => {
    const { reader, partners } = await setup();
    await share({ folder: "partners" }, "groups", [partners]);
    const outsider = await signedIn("out@hub.test");
    const calls = [
      { method: "GET" as const, url: "/api/workspaces/w/collections" },
      { method: "GET" as const, url: "/api/workspaces/w/members" },
      { method: "GET" as const, url: "/api/workspaces/w/env" },
      { method: "GET" as const, url: `${NB}/notebooks` },
      { method: "GET" as const, url: `${NB}/secrets/env.json` },
      { method: "POST" as const, url: `${NB}/run`, payload: { notebook: "base.json", env: "env.json" } },
    ];
    for (const call of calls) {
      const res = await reader(call);
      expect(res.statusCode, `${call.method} ${call.url}: ${res.body}`).toBe(403);
      expect((await outsider(call)).statusCode, `${call.method} ${call.url}`).toBe(404);
    }
    expect((await tree(outsider)).statusCode).toBe(404);
  });

  it("AC5: leaving the group or setting the audience back to members hides the pages on the next request", async () => {
    const { reader, partners } = await setup();
    await share({ folder: "partners" }, "groups", [partners]);
    expect((await page(reader, "partners/intro")).statusCode).toBe(200);
    expect((await admin({ method: "DELETE", url: `/api/groups/${partners}/members/pat@hub.test` })).statusCode).toBe(204);
    expect((await page(reader, "partners/intro")).statusCode).toBe(404);
    expect((await join(partners)).statusCode).toBe(200);
    expect((await page(reader, "partners/intro")).statusCode).toBe(200);
    expect((await find(reader, "hello", "guides")).total).toBe(3);
    await share({ folder: "partners" }, "members");
    expect((await page(reader, "partners/intro")).statusCode).toBe(404);
    expect((await tree(reader)).statusCode).toBe(404);
    // Search too, on the next query: the reader's filter is read per query.
    expect((await find(reader, "hello", "guides")).total).toBe(0);
  });
});

describe("H13.2 shared-only tokens on the HTTP API", () => {
  /** Sends with a new shared-only token for w, made by `user`. */
  async function sharedOnly(user: Send): Promise<Send> {
    const res = await user({ method: "POST", url: "/api/tokens", payload: { workspace: "w", role: "reader" } });
    expect(res.statusCode, res.body).toBe(201);
    const { token } = res.json();
    return (o) => hub.raw(bearer(token, o));
  }
  async function member(email: string, role: "editor" | "owner"): Promise<Send> {
    const user = await addUser(hub, email, role);
    const session = await login(hub.raw, user.email, user.password);
    return (o) => hub.raw(withSession(session, o));
  }
  const joins = async (group: string, email: string) =>
    expect((await admin({ method: "PUT", url: `/api/groups/${group}/members/${email}` })).statusCode).toBe(200);
  /** What an MCP tool answers the same token. */
  async function mcp(send: Send, name: string, args: object = {}): Promise<{ failed: boolean; text: string }> {
    const res = await send({
      method: "POST", url: "/mcp", headers: { accept: "application/json, text/event-stream" },
      payload: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
    });
    expect(res.statusCode, res.body).toBe(200);
    const { result } = res.json();
    return { failed: !!result.isError, text: result.content[0].text };
  }
  const get = (send: Send, url: string) => send({ method: "GET", url });
  const json = async (send: Send, url: string) => {
    const res = await get(send, url);
    expect(res.statusCode, `${url}: ${res.body}`).toBe(200);
    return res.json();
  };

  it("UC-001/AC7: commenting, counting a view, listing groups and reading members answer 403 and change nothing", async () => {
    const { partners } = await setup();
    await share({ folder: "partners" }, "groups", [partners]);
    // An editor in Partners: their own session may do everything below.
    const eddie = await member("eddie@hub.test", "editor");
    await joins(partners, "eddie@hub.test");
    const target = { kind: "guide", path: "partners/intro" };
    const comment = { method: "POST" as const, url: "/api/workspaces/w/comments", payload: { target, text: "Hi", visibility: "shared" } };
    const view = { method: "POST" as const, url: "/api/workspaces/w/views", payload: { target } };
    const made = await eddie(comment);
    expect(made.statusCode, made.body).toBe(201);
    expect((await eddie(view)).statusCode).toBe(204);

    const token = await sharedOnly(eddie);
    // The token does read here, so the refusals below are about what it asks for.
    expect((await json(token, "/api/workspaces/w/guides/partners/intro")).path).toBe("partners/intro");

    const state = async () => ({
      comments: await json(admin, "/api/workspaces/w/comments?kind=guide&path=partners/intro"),
      views: await json(admin, "/api/workspaces/w/insights"),
      members: await json(admin, "/api/workspaces/w/members"),
      groups: await json(admin, "/api/groups"),
      guides: await json(admin, "/api/workspaces/w/guides"),
    });
    const before = await state();
    const own = `/api/workspaces/w/comments/${made.json().id}`;
    for (const call of [
      comment,
      { method: "PATCH" as const, url: own, payload: { text: "Changed" } },
      { method: "DELETE" as const, url: own },
      view,
      { method: "GET" as const, url: "/api/groups" },
      { method: "GET" as const, url: "/api/workspaces/w/members" },
      { method: "GET" as const, url: "/api/workspaces/w/env" },
      { method: "GET" as const, url: `${NB}/notebooks` },
      { method: "POST" as const, url: `${NB}/run`, payload: { notebook: "base.json", env: "env.json" } },
      { method: "PUT" as const, url: "/api/workspaces/w/guides/partners/new", headers: { "content-type": "text/markdown", "if-none-match": "*" }, payload: "# New\n" },
    ]) {
      const res = await token(call);
      expect(res.statusCode, `${call.method} ${call.url}: ${res.body}`).toBe(403);
    }
    // A search it may make, but one that finds nothing is not counted in the insights.
    expect((await find(token, "zzzzz", "all", "w")).total).toBe(0);
    expect(await state()).toEqual(before);
  });

  it("UC-001/AC8: guides, API pages, search and llms.txt hold the same pages as over MCP, whatever the user's role", async () => {
    const { reader, partners } = await setup();
    await api("billing");
    await api("other");
    await share({ folder: "partners" }, "groups", [partners]);
    await share({ page: "partners/secret" }, "members");
    await share({ api: "billing" }, "groups", [partners]);
    await share({ api: "billing", endpoint: "POST /refunds" }, "members");
    // Another workspace shares with Partners too: a token of w doesn't reach it.
    await collection(hub.app, "acme");
    const put = await admin({ method: "PUT", url: "/api/workspaces/acme/guides/news", headers: { "content-type": "text/markdown", "if-none-match": "*" }, payload: "# News\n\nHello\n" });
    expect(put.statusCode, put.body).toBe(201);
    const shared = await admin({ method: "PUT", url: "/api/workspaces/acme/audience", payload: { page: "news", audience: "groups", groups: [partners] } });
    expect(shared.statusCode, shared.body).toBe(200);
    const eddie = await member("eddie@hub.test", "editor");
    await joins(partners, "eddie@hub.test");
    await joins(partners, ADMIN.email);

    for (const user of [reader, eddie, admin]) {
      const token = await sharedOnly(user);
      expect((await json(token, "/api/workspaces")).workspaces).toEqual([expect.objectContaining({ name: "w", role: "reader" })]);
      expect((await get(token, "/api/workspaces/acme/guides")).statusCode).toBe(404);

      // Guides, as JSON and as Markdown.
      const guides = (await json(token, "/api/workspaces/w/guides")).tree;
      expect(paths(guides)).toEqual(["partners", "partners/intro", "partners/more", "partners/more/deep"]);
      expect(guides).toEqual(JSON.parse((await mcp(token, "guide_tree")).text).tree);
      for (const path of ["partners/intro", "partners/more/deep"]) {
        const { text } = JSON.parse((await mcp(token, "read_guide", { path })).text);
        expect((await json(token, `/api/workspaces/w/guides/${path}`)).text).toBe(text);
        expect((await get(token, `/w/w/guides/${path}.md`)).body).toBe(text);
      }
      for (const path of ["partners/secret", "internal/plan", "top", "nope"]) {
        expect((await mcp(token, "read_guide", { path })).failed, path).toBe(true);
        expect((await page(token, path)).statusCode, path).toBe(404);
        expect((await get(token, `/w/w/guides/${path}.md`)).statusCode, path).toBe(404);
      }

      // API pages.
      const { apis } = await json(token, "/api/apiref");
      expect(apis.map((a: { collection: string }) => a.collection)).toEqual(["billing"]);
      expect(apis).toEqual(JSON.parse((await mcp(token, "list_api_reference")).text).apis);
      const ref = (col: string, endpoint?: string) =>
        `/api/workspaces/w/collections/${col}/apiref${endpoint ? `?endpoint=${encodeURIComponent(endpoint)}` : ""}`;
      for (const endpoint of [undefined, "GET /invoices", "GET /status"]) {
        const { text } = await mcp(token, "read_api_page", { collection: "billing", ...(endpoint ? { endpoint } : {}) });
        expect((await json(token, ref("billing", endpoint))).markdown).toBe(text);
        expect((await get(token, `/w/w/c/billing/api${endpoint ? `/${endpoint.replace(" ", "")}` : ""}.md`)).body).toBe(text);
        expect(text).not.toContain("/refunds");
      }
      expect((await get(token, ref("billing", "POST /refunds"))).statusCode).toBe(404);
      expect((await get(token, ref("other"))).statusCode).toBe(404);
      const spec = await get(token, `${ref("billing")}/openapi`);
      expect(spec.statusCode, spec.body).toBe(200);
      expect(spec.body).toContain("/invoices");
      expect(spec.body).not.toContain("/refunds");

      // Search: hits, total and suggested word.
      expect(urls(await find(token, "hello"))).toEqual(["/w/w/guides/partners/intro", "/w/w/guides/partners/more/deep"]);
      for (const query of ["hello", "billing", "plan", "internel"]) {
        const http = await json(token, `/api/search?q=${query}`);
        const over = JSON.parse((await mcp(token, "search", { query })).text);
        expect(http.total, query).toBe(over.total);
        expect(http.suggestion, query).toBe(over.suggestion);
        const hits = http.groups.flatMap((g: { hits: { kind: string; title: string; path?: string; file?: string }[] }) => g.hits);
        expect(hits.map((h: { kind: string; title: string; path?: string; file?: string }) => [h.kind, h.title, h.kind === "endpoint" ? h.path : h.file]), query)
          .toEqual(over.hits.map((h: { kind: string; title: string; path: string }) => [h.kind, h.title, h.path]));
      }

      const llms = await get(token, "/llms.txt");
      expect(llms.statusCode, llms.body).toBe(200);
      for (const shown of ["/w/w/guides/partners/intro.md", "/w/w/guides/partners/more/deep.md", "/w/w/c/billing/api/GET/invoices.md", "/w/w/c/billing/api/GET/status.md"]) {
        expect(llms.body).toContain(shown);
      }
      for (const hidden of ["partners/secret", "internal/plan", "guides/top", "/refunds", "/c/other/", "/w/acme/"]) expect(llms.body).not.toContain(hidden);
    }
  });

  it("UC-001/RULE-01: an owner's or an org admin's token reads only the public pages when they are in no group", async () => {
    const { partners } = await setup();
    await share({ folder: "partners" }, "groups", [partners]);
    const tokens = [await sharedOnly(await member("olive@hub.test", "owner")), await sharedOnly(admin)];
    for (const token of tokens) {
      // Nothing is shared with them yet: the workspace is a missing one.
      expect((await tree(token)).statusCode).toBe(404);
      expect((await json(token, "/api/workspaces")).workspaces).toEqual([]);
      expect((await find(token, "hello")).total).toBe(0);
    }
    await share({ page: "top" }, "public");
    for (const token of tokens) {
      expect(paths((await json(token, "/api/workspaces/w/guides")).tree)).toEqual(["top"]);
      expect((await page(token, "partners/intro")).statusCode).toBe(404);
      expect(urls(await find(token, "hello"))).toEqual(["/w/w/guides/top"]);
      const llms = (await get(token, "/llms.txt")).body;
      expect(llms).toContain("/w/w/guides/top.md");
      expect(llms).not.toContain("partners/intro");
    }
  });
});
