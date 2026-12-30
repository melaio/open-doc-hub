// US-H1.2/AC1, AC6, AC7 — workspaces, collections, reading and deleting notebooks.
import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readNotebook } from "@beepost-hub/format";
import { collection, filesUnder, fixture, importBytes, NB, sha256, startHub, type Hub } from "./hub";

let hub: Hub;
beforeEach(async () => { hub = await startHub(); });
afterEach(async () => { await hub.close(); });

describe("US-H1.2/AC1 workspaces and collections", () => {
  it("creates $HUB_DATA_DIR/w/c/ and a metadata row for each; the lists return them", async () => {
    const ws = await hub.app.inject({ method: "POST", url: "/api/workspaces", payload: { name: "w" } });
    expect(ws.statusCode, ws.body).toBe(201);
    expect(ws.headers["x-api-id"]).toBe("API-WORKSPACE-CREATE");
    expect(ws.json().name).toBe("w");

    const col = await hub.app.inject({ method: "POST", url: "/api/workspaces/w/collections", payload: { name: "c" } });
    expect(col.statusCode, col.body).toBe(201);
    expect(col.headers["x-api-id"]).toBe("API-COLLECTION-CREATE");
    expect(col.json()).toMatchObject({ workspace: "w", name: "c" });

    expect((await stat(join(hub.dataDir, "w", "c"))).isDirectory()).toBe(true);

    const { db, t } = hub.app.store.database;
    const wsRows = await db.select().from(t.workspaces);
    expect(wsRows.map((r) => r.name)).toEqual(["w"]);
    const colRows = await db.select().from(t.collections);
    expect(colRows.map((r) => [r.name, r.workspaceId])).toEqual([["c", wsRows[0].id]]);

    const list = await hub.app.inject({ method: "GET", url: "/api/workspaces" });
    expect(list.headers["x-api-id"]).toBe("API-WORKSPACE-LIST");
    expect(list.json().workspaces.map((w: { name: string }) => w.name)).toEqual(["w"]);

    const cols = await hub.app.inject({ method: "GET", url: "/api/workspaces/w/collections" });
    expect(cols.headers["x-api-id"]).toBe("API-COLLECTION-LIST");
    expect(cols.json().collections.map((c: { name: string }) => c.name)).toEqual(["c"]);
  });

  it("refuses a duplicate (409), a name like '..' (400) and an unknown workspace (404)", async () => {
    await collection(hub.app);
    expect((await hub.app.inject({ method: "POST", url: "/api/workspaces", payload: { name: "w" } })).statusCode).toBe(409);
    expect((await hub.app.inject({ method: "POST", url: "/api/workspaces/w/collections", payload: { name: "c" } })).statusCode).toBe(409);
    for (const name of ["..", ".", "a/b", "", 42]) {
      expect((await hub.app.inject({ method: "POST", url: "/api/workspaces", payload: { name } })).statusCode).toBe(400);
      expect((await hub.app.inject({ method: "POST", url: "/api/workspaces/w/collections", payload: { name } })).statusCode).toBe(400);
    }
    // `%2E%2E` alone is resolved by the client's URL parser before it reaches the server; these keep the `..` in the name.
    for (const ws of ["..%2Fetc", "%2E%2E%2Fetc"]) {
      expect((await hub.app.inject({ method: "GET", url: `/api/workspaces/${ws}/collections` })).statusCode).toBe(400);
    }
    expect((await hub.app.inject({ method: "GET", url: "/api/workspaces/nope/collections" })).statusCode).toBe(404);
  });
});

describe("US-H1.2/AC6 reading a notebook", () => {
  it("returns the parsed notebook, its id and its version tag", async () => {
    await collection(hub.app);
    const text = fixture("example-get.json");
    expect((await importBytes(hub.app, "example-get.json", text)).statusCode).toBe(201);

    const res = await hub.app.inject({ method: "GET", url: `${NB}/notebooks/example-get.json` });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-NOTEBOOK-GET");
    const body = res.json();
    expect(body.id).toBe("repo:example-get.json");
    expect(body.version).toBe(sha256(text));
    expect(res.headers.etag).toBe(`"${sha256(text)}"`);
    expect(body.notebook).toEqual(readNotebook(JSON.parse(text)));
  });

  it("reads a notebook in a sub-folder as repo:env/example.json", async () => {
    await collection(hub.app);
    await importBytes(hub.app, "env/example.json", fixture("env/example.json"));
    const res = await hub.app.inject({ method: "GET", url: `${NB}/notebooks/env/example.json` });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().id).toBe("repo:env/example.json");
  });

  // [the path, as it goes in the URL]
  const BAD: [string, string][] = [
    ["../secret.json", "..%2Fsecret.json"],
    ["sub/../../secret.json", "sub%2F..%2F..%2Fsecret.json"],
    ["..\\secret.json", "..%5Csecret.json"],
    ["/etc/passwd.json", "%2Fetc%2Fpasswd.json"],
    ["C:\\secret.json", "C%3A%5Csecret.json"],
  ];

  it.each(BAD)("rejects %s with 400 on every notebook route and writes nothing", async (path, inUrl) => {
    await collection(hub.app);
    const text = fixture("example-get.json");
    const answers = await Promise.all([
      hub.app.inject({ method: "GET", url: `${NB}/notebooks/${inUrl}` }),
      hub.app.inject({ method: "GET", url: `${NB}/export/${inUrl}` }),
      hub.app.inject({ method: "PUT", url: `${NB}/notebooks/${inUrl}`, headers: { "content-type": "application/json", "if-match": "x" }, payload: text }),
      hub.app.inject({ method: "DELETE", url: `${NB}/notebooks/${inUrl}` }),
      importBytes(hub.app, path, text),
    ]);
    for (const res of answers) expect(res.statusCode, `${res.raw.req.method} ${res.raw.req.url}: ${res.body}`).toBe(400);
    expect(await filesUnder(hub.dataDir)).toEqual([]);
  });
});

describe("US-H1.2/AC7 deleting a notebook", () => {
  it("removes the file and its row; the flow still loads and reports the missing request by id", async () => {
    await collection(hub.app);
    for (const file of ["example-get.json", "example-post.json", "example.json"]) {
      expect((await importBytes(hub.app, file, fixture(file))).statusCode).toBe(201);
    }
    const before = await hub.app.inject({ method: "GET", url: `${NB}/notebooks/example.json` });
    expect(before.json().refs).toEqual({
      resolved: [{ node: "n1", ref: "repo:example-get.json" }, { node: "n2", ref: "repo:example-post.json" }],
      missing: [],
    });

    const del = await hub.app.inject({ method: "DELETE", url: `${NB}/notebooks/example-get.json` });
    expect(del.statusCode, del.body).toBe(204);
    expect(del.headers["x-api-id"]).toBe("API-NOTEBOOK-DELETE");
    await expect(stat(join(hub.dataDir, "w", "c", "example-get.json"))).rejects.toThrow();
    const { db, t } = hub.app.store.database;
    expect(await db.select().from(t.notebooks).where(eq(t.notebooks.path, "example-get.json"))).toEqual([]);

    const flow = await hub.app.inject({ method: "GET", url: `${NB}/notebooks/example.json` });
    expect(flow.statusCode, flow.body).toBe(200);
    expect(flow.json().refs).toEqual({
      resolved: [{ node: "n2", ref: "repo:example-post.json" }],
      missing: [{ node: "n1", ref: "repo:example-get.json" }],
    });

    expect((await hub.app.inject({ method: "GET", url: `${NB}/notebooks/example-get.json` })).statusCode).toBe(404);
    expect((await hub.app.inject({ method: "DELETE", url: `${NB}/notebooks/example-get.json` })).statusCode).toBe(404);
  });
});

describe("US-H1.2 start-up scan", () => {
  it("adds the Melaio files dropped into HUB_DATA_DIR and skips invalid ones", async () => {
    const dir = await mkdtemp(join(tmpdir(), "beepost-hub-scan-"));
    await mkdir(join(dir, "team", "api", "env"), { recursive: true });
    await writeFile(join(dir, "team", "api", "example-get.json"), fixture("example-get.json"));
    await writeFile(join(dir, "team", "api", "env", "example.json"), fixture("env/example.json"));
    await writeFile(join(dir, "team", "api", "broken.json"), "{");
    const dropped = await startHub(dir);
    try {
      const list = await dropped.app.inject({ method: "GET", url: "/api/workspaces/team/collections" });
      expect(list.json().collections.map((c: { name: string }) => c.name)).toEqual(["api"]);
      const { db, t } = dropped.app.store.database;
      expect((await db.select().from(t.notebooks)).map((r) => r.path).sort()).toEqual(["env/example.json", "example-get.json"]);
      const res = await dropped.app.inject({ method: "GET", url: "/api/workspaces/team/collections/api/notebooks/env/example.json" });
      expect(res.json().version).toBe(sha256(await readFile(join(dir, "team", "api", "env", "example.json"))));
    } finally {
      await dropped.close();
    }
  });
});
