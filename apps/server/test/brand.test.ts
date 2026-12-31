// US-H10.2 — a workspace's brand: the default (AC1), an owner sets it and a member reads it (AC2), what is refused. Who
// may call each endpoint: roles.test.ts. US-H10.3 — a workspace's favicon, and the hub's own logo and favicon.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addUser, collection, login, startHub, withSession, type Hub, type Session } from "./hub";

const URL = "/api/workspaces/w/brand";
const PNG = `data:image/png;base64,${Buffer.from("89504e470d0a1a0a", "hex").toString("base64")}`;

describe("US-H10.2 workspace brand", () => {
  let hub: Hub;
  let viewer: Session;
  beforeAll(async () => {
    hub = await startHub();
    await collection(hub.app);
    const v = await addUser(hub, "viewer@hub.test", "viewer");
    viewer = await login(hub.raw, v.email, v.password);
  });
  afterAll(() => hub.close());

  const set = (payload: Record<string, unknown>) => hub.app.inject({ method: "PUT", url: URL, payload });
  const read = async () => {
    const res = await hub.raw(withSession(viewer, { method: "GET", url: URL }));
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-BRAND-GET");
    return res.json();
  };

  it("AC1: no brand until an owner sets one", async () => {
    expect(await read()).toEqual({ color: null, logo: null, favicon: null, title: null, updatedAt: null });
  });

  it("AC2: an owner sets the brand and every member reads it; empty goes back to the default", async () => {
    const res = await set({ color: "#FF6600", title: "  Acme Docs ", logo: PNG });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-BRAND-SET");
    expect(await read()).toEqual({ color: "#ff6600", title: "Acme Docs", logo: PNG, favicon: null, updatedAt: expect.any(String) });
    expect((await set({ color: "", logo: "https://cdn.acme.test/logo.svg" })).statusCode).toBe(200);
    expect(await read()).toMatchObject({ color: null, title: null, logo: "https://cdn.acme.test/logo.svg" });
  });

  it("AC2: a bad colour, a long name or a logo that is no image is refused", async () => {
    for (const body of [
      { color: "red" },
      { title: "x".repeat(61) },
      { logo: "javascript:alert(1)" },
      { logo: "http://cdn.acme.test/logo.png" },
      { logo: "data:text/html;base64,PGgxPg==" },
      { logo: `data:image/png;base64,${"A".repeat(150_000)}` },
    ]) {
      expect((await set(body)).statusCode, JSON.stringify(body).slice(0, 60)).toBe(400);
    }
  });
});

describe("US-H10.3 favicons and the hub's brand", () => {
  const ICO = "data:image/x-icon;base64,AAABAA==";
  const BAD_FAVICONS = [
    "https://cdn.acme.test/favicon.ico",
    "data:text/html;base64,PGgxPg==",
    `data:image/png;base64,${"A".repeat(150_000)}`,
  ];
  let hub: Hub;
  beforeAll(async () => {
    hub = await startHub();
    await collection(hub.app);
  });
  afterAll(() => hub.close());

  const setHub = (payload: Record<string, unknown>) => hub.app.inject({ method: "PUT", url: "/api/hub/brand", payload });
  const readHub = async () => {
    const res = await hub.raw({ method: "GET", url: "/api/hub/brand" });
    expect(res.statusCode, res.body).toBe(200);
    return res.json();
  };

  it("AC1, AC2: an org admin sets the hub's logo and favicon, and a signed-out visitor reads them", async () => {
    expect(await readHub()).toEqual({ logo: null, favicon: null, updatedAt: null });
    const res = await setHub({ logo: PNG, favicon: ICO });
    expect(res.statusCode, res.body).toBe(200);
    expect(await readHub()).toEqual({ logo: PNG, favicon: ICO, updatedAt: expect.any(String) });
    expect((await setHub({ favicon: ICO })).statusCode).toBe(200);
    expect(await readHub()).toMatchObject({ logo: null, favicon: ICO });
  });

  it("AC2: a favicon or logo that is no image, or too large, is refused", async () => {
    for (const favicon of BAD_FAVICONS) expect((await setHub({ favicon })).statusCode, favicon.slice(0, 40)).toBe(400);
    expect((await setHub({ logo: "javascript:alert(1)" })).statusCode).toBe(400);
  });

  it("AC4: a workspace has its own favicon", async () => {
    const res = await hub.app.inject({ method: "PUT", url: URL, payload: { favicon: ICO } });
    expect(res.statusCode, res.body).toBe(200);
    expect((await hub.app.inject({ method: "GET", url: URL })).json()).toMatchObject({ favicon: ICO, logo: null });
    for (const favicon of BAD_FAVICONS) {
      expect((await hub.app.inject({ method: "PUT", url: URL, payload: { favicon } })).statusCode, favicon.slice(0, 40)).toBe(400);
    }
  });
});

describe("US-H10.2 the public site's brand", () => {
  let hub: Hub;
  beforeAll(async () => {
    hub = await startHub(undefined, { publicDocs: true });
    await collection(hub.app, "acme");
  });
  afterAll(() => hub.close());

  it("AC4: API-PUBLIC-TREE gives a signed-out visitor the brand", async () => {
    const guide = await hub.app.inject({ method: "PUT", url: "/api/workspaces/acme/guides/start", headers: { "content-type": "text/markdown", "if-none-match": "*" }, payload: "---\ntitle: Start\n---\nHello\n" });
    expect(guide.statusCode, guide.body).toBe(201);
    const share = await hub.app.inject({ method: "PUT", url: "/api/workspaces/acme/audience", payload: { page: "start", audience: "public" } });
    expect(share.statusCode, share.body).toBe(200);
    const set = await hub.app.inject({ method: "PUT", url: "/api/workspaces/acme/brand", payload: { color: "#ff6600", title: "Acme Docs", logo: PNG } });
    expect(set.statusCode, set.body).toBe(200);
    const tree = await hub.raw({ method: "GET", url: "/api/public/acme" });
    expect(tree.statusCode, tree.body).toBe(200);
    expect(tree.headers["x-api-id"]).toBe("API-PUBLIC-TREE");
    expect(tree.json().brand).toMatchObject({ color: "#ff6600", title: "Acme Docs", logo: PNG });
  });
});
