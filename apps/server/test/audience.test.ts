// US-H5.2 — audiences on guide folders and pages, APIs, tag folders and endpoints: set and cleared with HUB_PUBLISH_ROLE
// (owner by default), public only with HUB_PUBLIC_DOCS on, inherited from the nearest ancestor (else members), kept
// across a guide move (API-GUIDE-MOVE) and an OpenAPI re-sync. Also US-H5.1/AC3: deleting a group never opens a page.
import { afterEach, describe, expect, it } from "vitest";
import { publishRoleOf } from "../src/auth/roles";
import { addUser, collection, login, startHub, withSession, type Hub, type Send, type StartOptions } from "./hub";

const op = (path: string, method: string, extra: string[]) => [
  `  ${path}:`, `    ${method}:`, ...extra.map((l) => `      ${l}`), "      responses:", '        "200":', "          description: OK",
];
const spec = (...paths: string[][]) => ["openapi: 3.0.3", "info:", "  title: Billing", '  version: "1"', "paths:", ...paths.flat(), ""].join("\n");
const V1 = spec(
  op("/invoices", "get", ["operationId: listInvoices", "tags: [Invoices]"]),
  op("/refunds", "post", ["operationId: createRefund", "tags: [Refunds]"]),
  op("/status", "get", ["tags: [Refunds]"]),
);
// listInvoices moves to /bills; createRefund leaves; GET /status (no operationId) only gets a summary.
const V2 = spec(
  op("/bills", "get", ["operationId: listInvoices", "tags: [Invoices]"]),
  op("/status", "get", ["summary: Status", "tags: [Refunds]"]),
);

const MEMBERS = { audience: "members", groups: [] };
const PUBLIC = { audience: "public", groups: [] };

type Target = Record<string, string>;
let hub: Hub;
afterEach(() => hub?.close());

const admin: Send = (o) => hub.app.inject(o);

async function guide(path: string): Promise<void> {
  const res = await hub.app.inject({ method: "PUT", url: `/api/workspaces/w/guides/${path}`, headers: { "content-type": "text/markdown", "if-none-match": "*" }, payload: `---\ntitle: ${path}\n---\nHello\n` });
  expect(res.statusCode, res.body).toBe(201);
}

async function applySpec(text: string): Promise<void> {
  const res = await hub.app.inject({ method: "POST", url: "/api/workspaces/w/collections/api/openapi/apply", payload: { text } });
  expect(res.statusCode, res.body).toBe(200);
}

async function start(options: StartOptions = { publicDocs: true }): Promise<void> {
  hub = await startHub(undefined, options);
  await collection(hub.app);
  for (const p of ["start/intro", "start/more/page", "start/more/secret", "top"]) await guide(p);
  const api = await hub.app.inject({ method: "POST", url: "/api/workspaces/w/collections", payload: { name: "api" } });
  expect(api.statusCode, api.body).toBe(201);
  await applySpec(V1);
}

async function group(name: string): Promise<string> {
  const res = await hub.app.inject({ method: "POST", url: "/api/groups", payload: { name } });
  expect(res.statusCode, res.body).toBe(201);
  return res.json().id;
}

async function signedIn(user: { email: string; password: string }): Promise<Send> {
  const session = await login(hub.raw, user.email, user.password);
  return (o) => hub.raw(withSession(session, o));
}

const set = (target: Target, audience: string, groups?: string[], send: Send = admin) =>
  send({ method: "PUT", url: "/api/workspaces/w/audience", payload: { ...target, audience, ...(groups ? { groups } : {}) } });
const get = (target: Target, send: Send = admin) => send({ method: "GET", url: `/api/workspaces/w/audience?${new URLSearchParams(target).toString()}` });
const move = (from: string, to: string, send: Send = admin) => send({ method: "POST", url: "/api/workspaces/w/guides/move", payload: { from, to } });

describe("US-H5.2 audiences", () => {
  it("AC1: an owner sets members, groups or public on each kind of target and inherit clears it; bad input 400, missing 404", async () => {
    await start();
    const g = await group("Partners");
    const targets: Target[] = [{ folder: "start" }, { page: "top" }, { api: "api" }, { api: "api", tag: "Invoices" }, { api: "api", endpoint: "GET /invoices" }];
    for (const target of targets) {
      const res = await set(target, "public");
      expect(res.statusCode, res.body).toBe(200);
      expect(res.headers["x-api-id"]).toBe("API-AUDIENCE-SET");
      expect(res.json().own).toEqual(PUBLIC);
      expect((await set(target, "groups", [g])).json().own).toEqual({ audience: "groups", groups: [{ id: g, name: "Partners" }] });
      expect((await set(target, "members")).json().own).toEqual(MEMBERS);
      expect((await set(target, "inherit")).json().own).toBeNull();
    }
    expect((await set({ page: "top" }, "groups", [])).statusCode).toBe(400);
    expect((await set({ page: "top" }, "groups", ["nope"])).statusCode).toBe(400);
    expect((await set({ page: "top" }, "everyone")).statusCode).toBe(400);
    expect((await set({ page: "top", folder: "start" }, "members")).statusCode).toBe(400);
    expect((await set({ page: "nope" }, "members")).statusCode).toBe(404);
    expect((await set({ folder: "nope" }, "members")).statusCode).toBe(404);
    expect((await set({ api: "c" }, "members")).statusCode).toBe(404);
    expect((await set({ api: "api", tag: "Nope" }, "members")).statusCode).toBe(404);
    expect((await set({ api: "api", endpoint: "GET /nope" }, "members")).statusCode).toBe(404);
  });

  it("AC1: below HUB_PUBLISH_ROLE 403 (owner by default, editor when set); public while HUB_PUBLIC_DOCS is off 409", async () => {
    await start({});
    const asEditor = await signedIn(await addUser(hub, "ed@hub.test", "editor"));
    expect((await set({ page: "top" }, "members", undefined, asEditor)).statusCode).toBe(403);
    const off = await set({ page: "top" }, "public");
    expect(off.statusCode).toBe(409);
    expect(off.json().error).toMatch(/HUB_PUBLIC_DOCS/);
    expect((await get({ page: "top" })).json()).toMatchObject({ publicDocs: false, canSet: true });
    expect((await get({ page: "top" }, asEditor)).json()).toMatchObject({ canSet: false });
    await hub.close();

    await start({ publicDocs: true, publishRole: "editor" });
    const editor = await signedIn(await addUser(hub, "ed@hub.test", "editor"));
    expect((await set({ page: "top" }, "public", undefined, editor)).statusCode).toBe(200);
    expect(publishRoleOf(undefined)).toBe("owner");
    expect(() => publishRoleOf("viewer")).toThrow(/HUB_PUBLISH_ROLE/);
  });

  it("AC2, AC3: the effective audience is the nearest ancestor's, else members, with the target it comes from", async () => {
    await start();
    const g = await group("Partners");
    expect((await get({ page: "start/more/page" })).json()).toMatchObject({ own: null, effective: MEMBERS, from: null });

    // Three levels: a public folder, a folder that inherits, and a private page beside one that inherits.
    await set({ folder: "start" }, "public");
    await set({ page: "start/more/secret" }, "members");
    const res = await get({ page: "start/more/page" });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-AUDIENCE-GET");
    expect(res.json()).toEqual({
      target: { type: "page", path: "start/more/page" }, own: null, effective: PUBLIC, from: { type: "folder", path: "start" }, publicDocs: true, canSet: true,
      // US-H5.5/AC5: the slug from the file's name; no URL, as `w` is a word the hub keeps, never a site.
      slug: { slug: "page", own: false }, url: null,
    });
    expect((await get({ folder: "start/more" })).json()).toMatchObject({ own: null, effective: PUBLIC, from: { type: "folder", path: "start" } });
    expect((await get({ page: "start/more/secret" })).json()).toMatchObject({ own: MEMBERS, effective: MEMBERS, from: { type: "page", path: "start/more/secret" } });
    expect((await get({ page: "top" })).json()).toMatchObject({ effective: MEMBERS, from: null });

    // A groups tag folder under a public API.
    await set({ api: "api" }, "public");
    await set({ api: "api", tag: "Invoices" }, "groups", [g]);
    const partners = { audience: "groups", groups: [{ id: g, name: "Partners" }] };
    expect((await get({ api: "api", endpoint: "GET /invoices" })).json()).toMatchObject({ own: null, effective: partners, from: { type: "tag", api: "api", path: "Invoices" } });
    expect((await get({ api: "api", endpoint: "POST /refunds" })).json()).toMatchObject({ own: null, effective: PUBLIC, from: { type: "api", api: "api" } });
    expect((await get({ api: "api", tag: "Refunds" })).json()).toMatchObject({ effective: PUBLIC, from: { type: "api", api: "api" } });
    await set({ api: "api", endpoint: "GET /invoices" }, "members");
    expect((await get({ api: "api", endpoint: "GET /invoices" })).json()).toMatchObject({ effective: MEMBERS, from: { type: "endpoint", api: "api", path: "GET /invoices" } });
  });

  it("AC4: settings follow a page or folder moved with API-GUIDE-MOVE; a move that changes who reads it needs the publish role", async () => {
    await start();
    const g = await group("Partners");
    await set({ folder: "start" }, "public");
    await set({ page: "start/more/secret" }, "members");
    await set({ page: "top" }, "groups", [g]);

    const page = await move("top", "docs/top");
    expect(page.statusCode, page.body).toBe(200);
    expect(page.headers["x-api-id"]).toBe("API-GUIDE-MOVE");
    expect(page.json()).toEqual({ kind: "page", from: "top", to: "docs/top" });
    expect((await get({ page: "docs/top" })).json().own).toEqual({ audience: "groups", groups: [{ id: g, name: "Partners" }] });
    expect((await get({ page: "top" })).statusCode).toBe(404);
    expect((await hub.app.inject({ method: "GET", url: "/api/workspaces/w/guides/docs/top" })).statusCode).toBe(200);

    const folder = await move("start", "begin");
    expect(folder.json()).toEqual({ kind: "folder", from: "start", to: "begin" });
    expect((await get({ folder: "begin" })).json().own).toEqual(PUBLIC);
    expect((await get({ page: "begin/more/secret" })).json()).toMatchObject({ own: MEMBERS, effective: MEMBERS });
    expect((await get({ page: "begin/more/page" })).json()).toMatchObject({ effective: PUBLIC, from: { type: "folder", path: "begin" } });
    expect((await get({ folder: "start" })).statusCode).toBe(404);

    expect((await move("begin", "begin/inner")).statusCode).toBe(400);
    expect((await move("nope", "x")).statusCode).toBe(404);
    expect((await move("begin/intro", "docs/top")).statusCode).toBe(409);

    // An editor moves a page when who reads it stays the same, not when it would change.
    const asEditor = await signedIn(await addUser(hub, "ed@hub.test", "editor"));
    expect((await move("begin/intro", "begin/more/intro", asEditor)).statusCode).toBe(200);
    expect((await move("begin/more/intro", "intro", asEditor)).statusCode).toBe(403);
    expect((await get({ page: "begin/more/intro" })).json().effective).toEqual(PUBLIC);
  });

  it("AC4: an OpenAPI re-sync keeps an endpoint's setting by operationId, else by method and path, and drops removed ones", async () => {
    await start();
    await set({ api: "api", endpoint: "GET /invoices" }, "public");
    await set({ api: "api", endpoint: "GET /status" }, "public");
    await set({ api: "api", endpoint: "POST /refunds" }, "public");
    await applySpec(V2);
    expect((await get({ api: "api", endpoint: "GET /bills" })).json()).toMatchObject({ own: PUBLIC });
    expect((await get({ api: "api", endpoint: "GET /status" })).json()).toMatchObject({ own: PUBLIC });
    expect((await get({ api: "api", endpoint: "GET /invoices" })).statusCode).toBe(404);
    // POST /refunds left the API with its setting: it comes back without one.
    await applySpec(V1);
    expect((await get({ api: "api", endpoint: "POST /refunds" })).json()).toMatchObject({ own: null });
    expect((await get({ api: "api", endpoint: "GET /invoices" })).json()).toMatchObject({ own: PUBLIC });
  });

  it("AC5: API-APIREF-GET marks the API, tag folders and endpoints whose effective audience is not members", async () => {
    await start();
    const g = await group("Partners");
    expect((await set({ api: "api", tag: "Refunds" }, "public")).statusCode).toBe(200);
    expect((await set({ api: "api", endpoint: "GET /status" }, "groups", [g])).statusCode).toBe(200);
    const page = () => admin({ method: "GET", url: "/api/workspaces/w/collections/api/apiref" });
    const first = await page();
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json().audiences).toEqual({ api: "members", tags: { Refunds: "public" }, ops: { "POST /refunds": "public", "GET /status": "groups" } });
    expect((await set({ api: "api" }, "public")).statusCode).toBe(200);
    expect((await page()).json().audiences).toEqual({
      api: "public",
      tags: { Invoices: "public", Refunds: "public" },
      ops: { "GET /invoices": "public", "POST /refunds": "public", "GET /status": "groups" },
    });
  });

  it("US-H5.1/AC3: deleting a group drops it from every audience; one that named only it falls back to members", async () => {
    await start();
    await set({ folder: "start" }, "public");
    const g1 = await group("Partners");
    const g2 = await group("Support");
    await set({ page: "start/intro" }, "groups", [g1]);
    await set({ page: "start/more/page" }, "groups", [g1, g2]);
    expect((await hub.app.inject({ method: "DELETE", url: `/api/groups/${g1}` })).statusCode).toBe(204);
    expect((await get({ page: "start/intro" })).json()).toMatchObject({ own: MEMBERS, effective: MEMBERS });
    expect((await get({ page: "start/more/page" })).json().own).toEqual({ audience: "groups", groups: [{ id: g2, name: "Support" }] });
  });
});
