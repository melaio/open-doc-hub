// US-H1.6 — what the web UI needs from the server: API-NOTEBOOK-LIST with each notebook's last editor (AC2), the
// caller's role in API-WORKSPACE-LIST (AC1), and API-WEB-STATIC, the built UI served from the hub's own origin.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addUser, ADMIN, collection, fixture, importBytes, login, NB, sha256, startHub, withSession, type Hub } from "./hub";

const JSON_TYPE = { "content-type": "application/json" };

describe("US-H1.6 the API of the web UI", () => {
  let hub: Hub;
  beforeAll(async () => {
    hub = await startHub();
    await collection(hub.app);
  });
  afterAll(() => hub.close());

  it("AC2: API-NOTEBOOK-LIST gives each notebook's kind, name and last editor; a save changes the last editor", async () => {
    const editor = await addUser(hub, "editor@hub.test", "editor");
    const session = await login(hub.raw, editor.email, editor.password);
    const get = fixture("example-get.json");
    const imported = await hub.raw(withSession(session, { method: "POST", url: `${NB}/notebooks?file=get.json`, headers: JSON_TYPE, payload: get }));
    expect(imported.statusCode, imported.body).toBe(201);
    const env = await importBytes(hub.app, "env/staging.json", fixture("env/staging.json"));
    expect(env.statusCode, env.body).toBe(201);

    const list = async () => {
      const res = await hub.app.inject({ method: "GET", url: `${NB}/notebooks` });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.headers["x-api-id"]).toBe("API-NOTEBOOK-LIST");
      return res.json().notebooks as { file: string; kind: string; name: string; updatedBy: { email: string } | null }[];
    };
    const before = await list();
    expect(before.map((n) => n.file)).toEqual(["env/staging.json", "get.json"]);
    expect(before[0]).toMatchObject({ kind: "env", updatedBy: { email: ADMIN.email } });
    expect(before[1]).toMatchObject({ kind: "request", name: JSON.parse(get).name, updatedBy: { email: "editor@hub.test" } });

    const saved = await hub.app.inject({ method: "PUT", url: `${NB}/notebooks/get.json`, headers: { ...JSON_TYPE, "if-match": `"${sha256(get)}"` }, payload: get });
    expect(saved.statusCode, saved.body).toBe(200);
    expect((await list())[1]!.updatedBy).toMatchObject({ email: ADMIN.email });
  });

  it("AC1: API-WORKSPACE-LIST gives the caller's role in each workspace", async () => {
    const viewer = await addUser(hub, "viewer@hub.test", "viewer");
    const session = await login(hub.raw, viewer.email, viewer.password);
    const mine = await hub.raw(withSession(session, { method: "GET", url: "/api/workspaces" }));
    expect(mine.json().workspaces).toEqual([{ name: "w", createdAt: expect.any(String), role: "viewer" }]);
    const admin = await hub.app.inject({ method: "GET", url: "/api/workspaces" });
    expect(admin.json().workspaces).toContainEqual({ name: "w", createdAt: expect.any(String), role: "owner" });
  });
});

describe("US-H1.6 API-WEB-STATIC", () => {
  const INDEX = "<!doctype html><title>hub</title><div id=root></div>";

  it("serves the build: its files as they are, index.html for a screen's path, 404 under /api/ and for a missing asset", async () => {
    const web = await mkdtemp(join(tmpdir(), "hub-web-"));
    await mkdir(join(web, "assets"));
    await writeFile(join(web, "index.html"), INDEX);
    await writeFile(join(web, "assets", "app.js"), "console.log(1);");
    const hub = await startHub(undefined, { webDir: web, signIn: false });
    try {
      for (const url of ["/", "/login", "/w/team/c/api/n/folder/get.json"]) {
        const res = await hub.raw({ method: "GET", url });
        expect(res.statusCode, url).toBe(200);
        expect(res.headers["content-type"], url).toMatch(/text\/html/);
        expect(res.headers["x-api-id"], url).toBe("API-WEB-STATIC");
        expect(res.headers["cache-control"], url).toBe("no-cache");
        expect(res.body, url).toBe(INDEX);
      }
      const js = await hub.raw({ method: "GET", url: "/assets/app.js" });
      expect(js.statusCode).toBe(200);
      expect(js.headers["content-type"]).toMatch(/javascript/);
      expect(js.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
      expect(js.body).toBe("console.log(1);");
      expect((await hub.raw({ method: "GET", url: "/assets/missing.js" })).statusCode).toBe(404);
      const api = await hub.raw({ method: "GET", url: "/api/nothing-here" });
      expect(api.statusCode).toBe(404);
      expect(api.json().error).toMatch(/no endpoint/);
    } finally {
      await hub.close();
      await rm(web, { recursive: true, force: true });
    }
  });

  it("answers 404 when the hub has no web build", async () => {
    const hub = await startHub(undefined, { signIn: false });
    try {
      const res = await hub.raw({ method: "GET", url: "/" });
      expect(res.statusCode).toBe(404);
      expect(res.headers["x-api-id"]).toBe("API-WEB-STATIC");
    } finally {
      await hub.close();
    }
  });
});
