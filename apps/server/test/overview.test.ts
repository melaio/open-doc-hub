// US-H7.8 — API-WORKSPACE-OVERVIEW: the numbers SCR-MANAGE-OVERVIEW shows (AC1). Who may call it: roles.test.ts.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addUser, collection, startHub, type Hub } from "./hub";

describe("US-H7.8 API-WORKSPACE-OVERVIEW", () => {
  let hub: Hub;
  beforeAll(async () => {
    hub = await startHub();
    await collection(hub.app);
  });
  afterAll(() => hub.close());

  it("AC1: counts the workspace's pages, API sources, endpoints, members and trash", async () => {
    const page = await hub.app.inject({ method: "POST", url: "/api/workspaces/w/guides", payload: { kind: "page", parent: "", title: "Install" } });
    expect(page.statusCode, page.body).toBeLessThan(300);
    await addUser(hub, "editor@hub.test", "editor");

    const res = await hub.app.inject({ method: "GET", url: "/api/workspaces/w/overview" });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-WORKSPACE-OVERVIEW");
    expect(res.json()).toMatchObject({ workspace: "w", guides: { pages: 1 }, collections: 1, apis: [], endpoints: 0, trash: 0 });
    expect(res.json().members).toMatchObject({ total: 2, owner: 1, editor: 1, viewer: 0 });
    expect(res.json().feedback).toEqual({ up: 0, down: 0, open: 0 });
  });
});
