// US-H2.3 — the API Reference endpoints. The API picker lists the APIs of the caller's workspaces with their category
// and version (API-APIREF-LIST, AC1). Download OpenAPI answers the stored document's bytes, and the page carries its
// sync time (API-APIREF-SPEC, API-APIREF-GET, AC6). The pages come from the stored document, so a team's edits to a
// notebook never change them (AC7).
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { editBeepostData, editDoc } from "@beepost-hub/format";
import { PAYMENTS_31, SHOP_30_JSON, STORE_30 } from "../../../packages/openapi/test/fixtures";
import { addUser, login, startHub, withSession, type Hub, type Session } from "./hub";

interface Listed { workspace: string; collection: string; title: string; version: string; spec: string; category: string | null; syncedAt: string }

const PAY = "Money/Payments/create-a-payment.json";

let hub: Hub;
let viewer: Session;

const colUrl = (ws: string, col: string) => `/api/workspaces/${ws}/collections/${col}`;
const asViewer = (url: string) => hub.raw(withSession(viewer, { method: "GET", url }));
const record = async (ws: string, col: string) => JSON.parse(await readFile(join(hub.dataDir, ws, col, ".openapi.json"), "utf8"));
const apply = (ws: string, col: string, payload: Record<string, unknown>) =>
  hub.app.inject({ method: "POST", url: `${colUrl(ws, col)}/openapi/apply`, payload });
const picked = (apis: Listed[]) => apis.map((a) => [a.category, a.title, a.version, a.spec, `${a.workspace}/${a.collection}`]);

async function created(ws: string, cols: string[]): Promise<void> {
  const w = await hub.app.inject({ method: "POST", url: "/api/workspaces", payload: { name: ws } });
  if (w.statusCode !== 201) throw new Error(w.body);
  for (const name of cols) {
    const c = await hub.app.inject({ method: "POST", url: `/api/workspaces/${ws}/collections`, payload: { name } });
    if (c.statusCode !== 201) throw new Error(c.body);
  }
}

async function imported(ws: string, col: string, text: string, category?: string): Promise<void> {
  const res = await apply(ws, col, category === undefined ? { text } : { text, category });
  if (res.statusCode !== 200) throw new Error(res.body);
}

beforeAll(async () => {
  hub = await startHub();
  await created("w", ["pay", "store", "shop", "empty"]);
  await created("w2", ["secret"]);
  await imported("w", "pay", PAYMENTS_31, "Money");
  await imported("w", "store", STORE_30, "Commerce");
  await imported("w", "shop", SHOP_30_JSON);
  await imported("w2", "secret", SHOP_30_JSON, "Hidden");
  await addUser(hub, "viewer@hub.test", "viewer");
  viewer = await login(hub.raw, "viewer@hub.test", "viewer@hub.test-password");
});
afterAll(() => hub.close());

describe("US-H2.3/AC1 the API picker", () => {
  it("lists the APIs of the caller's workspaces by category, each with its version", async () => {
    const res = await asViewer("/api/apiref");
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-APIREF-LIST");
    expect(picked(res.json().apis)).toEqual([
      ["Commerce", "Store API", "3.4.0", "OpenAPI 3.0.3", "w/store"],
      ["Money", "Payments API", "2026-11", "OpenAPI 3.1.0", "w/pay"],
      [null, "Shop", "2.1.0", "OpenAPI 3.0.3", "w/shop"],
    ]);
    // Nothing of w2, which the viewer isn't a member of: not its API, not its category.
    expect(res.body).not.toContain("w2");
    expect(res.body).not.toContain("Hidden");
    // An org admin's session sees every workspace.
    const all = await hub.app.inject({ method: "GET", url: "/api/apiref" });
    expect(picked(all.json().apis).map((a) => a[4])).toEqual(["w/store", "w2/secret", "w/pay", "w/shop"]);
  });

  it("an import sets the category, a re-import without one keeps it, an empty one clears it", async () => {
    expect((await apply("w", "shop", { text: SHOP_30_JSON, category: "  Tools " })).statusCode).toBe(200);
    expect((await record("w", "shop")).category).toBe("Tools");
    expect((await apply("w", "shop", { text: SHOP_30_JSON })).statusCode).toBe(200);
    expect((await record("w", "shop")).category).toBe("Tools");
    const listed = (await asViewer("/api/apiref")).json().apis as Listed[];
    expect(listed.find((a) => a.collection === "shop")?.category).toBe("Tools");
    // The preview shows the collection's category, for the import screen to start from.
    const preview = await hub.app.inject({ method: "POST", url: `${colUrl("w", "shop")}/openapi/preview`, payload: { text: SHOP_30_JSON } });
    expect(preview.json().synced.category).toBe("Tools");
    for (const bad of [5, "x".repeat(65), ["Tools"]]) {
      const res = await apply("w", "shop", { text: SHOP_30_JSON, category: bad });
      expect(res.statusCode, JSON.stringify(bad)).toBe(400);
    }
    expect((await record("w", "shop")).category).toBe("Tools");
    expect((await apply("w", "shop", { text: SHOP_30_JSON, category: "" })).statusCode).toBe(200);
    expect((await record("w", "shop")).category).toBeNull();
  });
});

describe("US-H2.3/AC6 Download OpenAPI and the sync time", () => {
  it("API-APIREF-SPEC answers the stored document's bytes, YAML or JSON", async () => {
    const yaml = await asViewer(`${colUrl("w", "pay")}/apiref/openapi`);
    expect(yaml.statusCode, yaml.body).toBe(200);
    expect(yaml.headers["x-api-id"]).toBe("API-APIREF-SPEC");
    expect(yaml.headers["content-type"]).toMatch(/^application\/yaml/);
    expect(yaml.headers["content-disposition"]).toBe('attachment; filename="openapi.yaml"');
    expect(yaml.rawPayload.equals(await readFile(join(hub.dataDir, "w", "pay", "openapi.yaml")))).toBe(true);
    expect(yaml.body).toBe(PAYMENTS_31);
    const json = await asViewer(`${colUrl("w", "shop")}/apiref/openapi`);
    expect(json.statusCode, json.body).toBe(200);
    expect(json.headers["content-type"]).toMatch(/^application\/json/);
    expect(json.headers["content-disposition"]).toBe('attachment; filename="openapi.json"');
    expect(json.body).toBe(SHOP_30_JSON);
  });

  it("API-APIREF-GET carries the document's sync time for the page footer", async () => {
    const res = await asViewer(`${colUrl("w", "pay")}/apiref`);
    expect(res.statusCode, res.body).toBe(200);
    const rec = await record("w", "pay");
    expect(res.json().api).toEqual({
      workspace: "w", collection: "pay", title: "Payments API", version: "2026-11", spec: "OpenAPI 3.1.0", category: "Money",
      document: "openapi.yaml", source: null, syncedAt: rec.syncedAt,
    });
    expect(Date.now() - Date.parse(rec.syncedAt)).toBeLessThan(60_000);
  });

  it("a collection without a document, or a workspace the caller isn't in, answers 404", async () => {
    for (const url of [
      `${colUrl("w", "empty")}/apiref`, `${colUrl("w", "empty")}/apiref/openapi`,
      `${colUrl("w2", "secret")}/apiref`, `${colUrl("w2", "secret")}/apiref/openapi`,
    ]) {
      expect((await asViewer(url)).statusCode, url).toBe(404);
    }
  });
});

describe("US-H2.3/AC7 the reference is built from the stored document", () => {
  it("a team's edits to a request notebook never change the overview or the endpoint page", async () => {
    const overviewUrl = `${colUrl("w", "pay")}/apiref`;
    const endpointUrl = `${overviewUrl}?endpoint=${encodeURIComponent("POST /payments")}`;
    const overview = await asViewer(overviewUrl);
    const endpoint = await asViewer(endpointUrl);
    expect(endpoint.statusCode, endpoint.body).toBe(200);
    expect(endpoint.headers["x-api-id"]).toBe("API-APIREF-GET");
    expect(endpoint.json().page).toMatchObject({ kind: "endpoint", id: "POST /payments", key: "createPayment", name: "Create a payment", notebook: PAY });
    expect(endpoint.json().page.body.example).toEqual({ amount: 1200, currency: "EUR" });
    expect(endpoint.json().markdown).toContain("# Create a payment");

    // The team edits the notebook: another method, URL and body, and its own docs.
    const current = await hub.app.inject({ method: "GET", url: `${colUrl("w", "pay")}/export/${PAY}` });
    expect(current.statusCode, current.body).toBe(200);
    let text = editBeepostData(current.body, (d) => ({ ...d, method: "PUT", url: "{{baseUrl}}/team/payments", body: { mode: "json", text: "{\"amount\": 1}", form: [] } }));
    text = editDoc(text, 0, (md) => `${md}\nOur own notes, not the API's.\n`);
    expect(text).not.toBe(current.body);
    const saved = await hub.app.inject({
      method: "PUT", url: `${colUrl("w", "pay")}/notebooks/${PAY}`, headers: { "content-type": "application/json", "if-match": String(current.headers.etag) }, payload: text,
    });
    expect(saved.statusCode, saved.body).toBe(200);

    expect((await asViewer(overviewUrl)).json()).toEqual(overview.json());
    expect((await asViewer(endpointUrl)).json()).toEqual(endpoint.json());
    expect((await asViewer(`${overviewUrl}?endpoint=${encodeURIComponent("PUT /team/payments")}`)).statusCode).toBe(404);
  });

  it("an endpoint that isn't METHOD /path answers 400", async () => {
    expect((await asViewer(`${colUrl("w", "pay")}/apiref?endpoint=payments`)).statusCode).toBe(400);
  });
});
