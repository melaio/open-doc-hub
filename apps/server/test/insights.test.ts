// US-H9.3 — insights: page views (AC1), searches that found nothing (AC2), the report editors read (AC3). Who may call
// each endpoint: roles.test.ts.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { InsightStore, missOf, type InsightReport } from "../src/storage/insights";
import { addUser, collection, login, startHub, withSession, type Hub, type Session } from "./hub";

describe("US-H9.3 insights", () => {
  let hub: Hub;
  let viewer: Session;
  beforeAll(async () => {
    hub = await startHub();
    await collection(hub.app);
    const v = await addUser(hub, "viewer@hub.test", "viewer");
    viewer = await login(hub.raw, v.email, v.password);
  });
  afterAll(() => hub.close());

  const view = (target: unknown) => hub.raw(withSession(viewer, { method: "POST", url: "/api/workspaces/w/views", payload: { target } as Record<string, unknown> }));
  const search = (query: string) => hub.raw(withSession(viewer, { method: "GET", url: `/api/search?${query}` }));
  const report = async (query = "") => {
    const res = await hub.app.inject({ method: "GET", url: `/api/workspaces/w/insights${query}` });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-INSIGHT-REPORT");
    return res.json() as InsightReport;
  };

  it("AC1: each view of a page counts, per page and day", async () => {
    const res = await view({ kind: "guide", path: "start/install" });
    expect(res.statusCode, res.body).toBe(204);
    expect(res.headers["x-api-id"]).toBe("API-INSIGHT-VIEW");
    await view({ kind: "guide", path: "start/install" });
    await view({ kind: "api", path: "billing GET /v1/carts" });
    const out = await report();
    expect(out.days).toBe(30);
    expect(out.views).toBe(3);
    expect(out.pages).toEqual([
      { target: { kind: "guide", path: "start/install" }, views: 2 },
      { target: { kind: "api", path: "billing GET /v1/carts" }, views: 1 },
    ]);
    expect(out.daily).toEqual([{ day: new Date().toISOString().slice(0, 10), views: 3 }]);
  });

  it("AC1: a view of no page is refused", async () => {
    expect((await view({ kind: "notebook", path: "x" })).statusCode).toBe(400);
    expect((await view({ kind: "guide", path: "  " })).statusCode).toBe(400);
  });

  it("AC2: a search in a workspace that finds nothing is counted, in lower case; others are not", async () => {
    expect((await search("ws=w&q=Zzqxv%20%20Qqwzk")).statusCode).toBe(200);
    await search("ws=w&q=zzqxv%20qqwzk");
    await search("ws=w&q=zq");
    await search("q=zzqxv%20qqwzk");
    expect((await report()).misses).toEqual([{ query: "zzqxv qqwzk", count: 2 }]);
  });

  it("AC2: the query as it is counted", () => {
    expect(missOf("  Webhook\tRetry ")).toBe("webhook retry");
    expect(missOf("ab")).toBeUndefined();
    expect(missOf(42)).toBeUndefined();
    expect(missOf("x".repeat(300))).toHaveLength(200);
  });

  it("AC3: days must be 1 to 365", async () => {
    expect((await report("?days=1")).days).toBe(1);
    expect((await hub.app.inject({ method: "GET", url: "/api/workspaces/w/insights?days=0" })).statusCode).toBe(400);
    expect((await hub.app.inject({ method: "GET", url: "/api/workspaces/w/insights?days=abc" })).statusCode).toBe(400);
  });
});

describe("US-H9.3 insights: readers outside the workspace", () => {
  let hub: Hub;
  let reader: Session;
  beforeAll(async () => {
    hub = await startHub(undefined, { publicDocs: true });
    await collection(hub.app, "acme");
    for (const page of ["shared", "open"]) {
      const res = await hub.app.inject({
        method: "PUT", url: `/api/workspaces/acme/guides/${page}`, headers: { "content-type": "text/markdown", "if-none-match": "*" }, payload: "# Hello\n",
      });
      expect(res.statusCode, res.body).toBe(201);
    }
    const group = await hub.app.inject({ method: "POST", url: "/api/groups", payload: { name: "Partners" } });
    expect(group.statusCode, group.body).toBe(201);
    const pat = await addUser(hub, "pat@hub.test");
    expect((await hub.app.inject({ method: "PUT", url: `/api/groups/${group.json().id}/members/${pat.email}` })).statusCode).toBe(200);
    await share("shared", "groups", [group.json().id]);
    reader = await login(hub.raw, pat.email, pat.password);
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(() => hub.close());

  const share = async (page: string, audience: string, groups?: string[]) => {
    const res = await hub.app.inject({ method: "PUT", url: "/api/workspaces/acme/audience", payload: { page, audience, ...(groups ? { groups } : {}) } });
    expect(res.statusCode, res.body).toBe(200);
  };
  const search = (who: Session, q: string) => hub.raw(withSession(who, { method: "GET", url: `/api/search?ws=acme&q=${q}` }));
  const misses = async () => ((await hub.app.inject({ method: "GET", url: "/api/workspaces/acme/insights" })).json() as InsightReport).misses;

  it("AC2: a group reader's search that finds nothing is counted; one by a user who reads nothing there is not", async () => {
    const eve = await addUser(hub, "eve@hub.test");
    const outsider = await login(hub.raw, eve.email, eve.password);
    expect((await search(reader, "zzreaderqx")).json().total).toBe(0);
    expect((await search(outsider, "zzoutsiderqx")).json().total).toBe(0);
    expect(await misses()).toEqual([{ query: "zzreaderqx", count: 1 }]);
  });

  it("AC2: a search on the public site that finds nothing is counted, and a failed count fails neither search", async () => {
    await share("open", "public");
    const publicSearch = (q: string) => hub.raw({ method: "GET", url: `/api/public/acme/search?q=${q}` });
    const res = await publicSearch("zzpublicqx");
    expect(res.statusCode, res.body).toBe(200);
    expect(await misses()).toContainEqual({ query: "zzpublicqx", count: 1 });

    const miss = vi.spyOn(InsightStore.prototype, "miss").mockRejectedValue(new Error("database is down"));
    expect((await publicSearch("zzpublicqx")).statusCode).toBe(200);
    expect((await search(reader, "zzreaderqx")).statusCode).toBe(200);
    expect(miss).toHaveBeenCalledTimes(2);
  });
});

describe("US-H9.3 insights: the report's period and limits", () => {
  let hub: Hub;
  const TODAY = Date.parse("2026-06-15T12:00:00Z");
  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: TODAY });
    hub = await startHub();
    await collection(hub.app);
  });
  afterAll(async () => {
    vi.useRealTimers();
    await hub.close();
  });

  const report = async (query = "") => (await hub.app.inject({ method: "GET", url: `/api/workspaces/w/insights${query}` })).json() as InsightReport;
  const view = async (path: string, daysAgo = 0) => {
    vi.setSystemTime(TODAY - daysAgo * 86_400_000);
    const res = await hub.app.inject({ method: "POST", url: "/api/workspaces/w/views", payload: { target: { kind: "guide", path } } });
    vi.setSystemTime(TODAY);
    expect(res.statusCode, res.body).toBe(204);
  };

  it("AC3: only the asked days count, today included, 30 by default", async () => {
    await view("a");
    await view("a", 29);
    await view("a", 30);
    expect(await report()).toMatchObject({ days: 30, views: 2, daily: [{ day: "2026-05-17", views: 1 }, { day: "2026-06-15", views: 1 }] });
    expect((await report("?days=1")).views).toBe(1);
    expect((await report("?days=365")).views).toBe(3);
    expect((await hub.app.inject({ method: "GET", url: "/api/workspaces/w/insights?days=366" })).statusCode).toBe(400);
  });

  it("AC3: the 10 most read pages and the 10 most counted searches, the most first", async () => {
    const miss = (q: string) => hub.app.inject({ method: "GET", url: `/api/search?ws=w&q=${q}` });
    for (let i = 0; i < 11; i++) {
      await view(`p${i}`);
      await miss(`zzqx${i}w`);
    }
    await view("p10");
    await miss("zzqx10w");
    const out = await report("?days=1");
    expect(out.pages).toHaveLength(10);
    expect(out.pages[0]).toEqual({ target: { kind: "guide", path: "p10" }, views: 2 });
    expect(out.misses).toHaveLength(10);
    expect(out.misses[0]).toEqual({ query: "zzqx10w", count: 2 });
  });
});
