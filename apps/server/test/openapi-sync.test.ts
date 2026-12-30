// US-H2.2 — an OpenAPI document imported into a collection and imported again (API-OPENAPI-PREVIEW, API-OPENAPI-APPLY):
// a URL fetched through the SSRF guard (AC1), a preview that writes nothing (AC2), one request notebook per operation in
// nested folders (AC3), a re-import that changes only the beepost cell of a changed operation (AC4), a removed operation
// kept and marked unless ticked (AC5), the document and its sync record stored and an invalid document writing nothing
// (AC6), and a viewer refused (AC7).
import { access, readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { editDoc, readNotebook, type NotebookFile } from "@beepost-hub/format";
import { INVALID_30, PAYMENTS_31, PAYMENTS_31_V2, PETSTORE_20, SHOP_30_JSON } from "../../../packages/openapi/test/fixtures";
import { addUser, collection, filesUnder, login, NB, startHub, withSession, type Hub, type Session } from "./hub";

type Who = "viewer" | "editor";
interface Op { key: string; state: string; method: string; path: string; name: string; folder: string; file: string; gone?: boolean }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Data = any;

const TEST = "bee.test(\"status is 201\", () => bee.expect(bee.response.status).toBe(201));\n";
const PAY = "Money/Payments/create-a-payment.json";
const REFUND = "Money/Payments/Refunds/refund-a-payment.json";
const WEBHOOK = "Webhooks/send-a-test-webhook.json";
const HEALTH = "Other/health.json";

let hub: Hub;
let docs: Server;
let docsUrl = "";
const sessions: Partial<Record<Who, Session>> = {};

const colDir = (col = "c") => join(hub.dataDir, "w", col);
const post = (who: Who, col: string, what: "preview" | "apply", payload: object) =>
  hub.raw(withSession(sessions[who]!, { method: "POST", url: `/api/workspaces/w/collections/${col}/openapi/${what}`, payload }));
const preview = (payload: object, col = "c", who: Who = "editor") => post(who, col, "preview", payload);
const apply = (payload: object, col = "c", who: Who = "editor") => post(who, col, "apply", payload);

/** Every file under the data folder and its bytes. */
async function snapshot(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const f of await filesUnder(hub.dataDir)) out[f] = (await readFile(join(hub.dataDir, f))).toString("base64");
  return out;
}

async function listed(col = "c"): Promise<string[]> {
  const res = await hub.app.inject({ method: "GET", url: `/api/workspaces/w/collections/${col}/notebooks` });
  return res.json().notebooks.map((n: { file: string }) => n.file).sort();
}

async function notebook(file: string): Promise<NotebookFile> {
  const res = await hub.app.inject({ method: "GET", url: `${NB}/notebooks/${file}` });
  expect(res.statusCode, res.body).toBe(200);
  return res.json().notebook;
}

const beepost = (nb: NotebookFile): Data => nb.cells.find((c) => c.kind === "beepost")!.data;
const has = (file: string) => access(join(colDir(), file)).then(() => true, () => false);

/** The file with its beepost cell's data object cut out: every byte a re-import must leave as it was. */
function outsideData(text: string): string {
  const open = text.indexOf("{", text.search(/"data"\s*:/));
  let depth = 0, inStr = false, esc = false;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return text.slice(0, open) + text.slice(i + 1);
  }
  throw new Error("no data object");
}

beforeAll(async () => {
  docs = createServer((req, res) => {
    if (req.url === "/shop.json") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(SHOP_30_JSON);
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((ok) => docs.listen(0, "127.0.0.1", ok));
  docsUrl = `http://127.0.0.1:${(docs.address() as AddressInfo).port}`;
  // The guard lets 127.0.0.1 through (this file's document server) and nothing else: every host name resolves to a
  // public TEST-NET address, which HUB_RUN_DENY_PUBLIC blocks.
  hub = await startHub(undefined, { run: { allow: "127.0.0.1", denyPublic: true, resolve: async () => [{ address: "203.0.113.1", family: 4 }] } });
  await collection(hub.app);
  for (const name of ["shop", "pets"]) {
    const res = await hub.app.inject({ method: "POST", url: "/api/workspaces/w/collections", payload: { name } });
    if (res.statusCode !== 201) throw new Error(res.body);
  }
  for (const role of ["viewer", "editor"] as const) {
    await addUser(hub, `${role}@hub.test`, role);
    sessions[role] = await login(hub.raw, `${role}@hub.test`, `${role}@hub.test-password`);
  }
});
afterAll(async () => {
  await hub?.close();
  await new Promise((ok) => (docs ? docs.close(ok) : ok(undefined)));
});

describe("US-H2.2 OpenAPI import and re-sync", () => {
  it("US-H2.2/AC7 a viewer gets 403 on preview and apply and nothing is written; an editor may preview", async () => {
    const before = await snapshot();
    for (const res of [await preview({ text: PAYMENTS_31 }, "c", "viewer"), await apply({ text: PAYMENTS_31 }, "c", "viewer")]) {
      expect(res.statusCode, res.body).toBe(403);
    }
    expect(await snapshot()).toEqual(before);
    const ok = await preview({ text: PAYMENTS_31 });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.headers["x-api-id"]).toBe("API-OPENAPI-PREVIEW");
  });

  it("US-H2.2/AC2 the preview shows the API's name, version, operation and server counts, and every operation as new; nothing is written", async () => {
    const before = await snapshot();
    const res = await preview({ text: PAYMENTS_31 });
    expect(res.statusCode, res.body).toBe(200);
    const p = res.json();
    expect(p.api).toEqual({ title: "Payments API", version: "2026-11", spec: "OpenAPI 3.1.0", operations: 4, servers: 1 });
    expect(p.operations.map((o: Op) => [o.key, o.state, o.method, o.path, o.folder, o.file])).toEqual([
      ["createPayment", "new", "POST", "/payments", "Money/Payments", PAY],
      ["refundPayment", "new", "POST", "/payments/{id}/refunds", "Money/Payments/Refunds", REFUND],
      ["testWebhook", "new", "POST", "/webhooks/test", "Webhooks", WEBHOOK],
      ["GET /health", "new", "GET", "/health", "Other", HEALTH],
    ]);
    expect(p.counts).toEqual({ new: 4, changed: 0, removed: 0, unchanged: 0 });
    expect(p.synced).toBeNull();
    expect(await snapshot()).toEqual(before);
  });

  it("US-H2.2/AC3 applying creates one request notebook per operation in x-tagGroups → tags → sub-tags folders, untagged in Other", async () => {
    const res = await apply({ text: PAYMENTS_31 });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-OPENAPI-APPLY");
    expect(res.json()).toMatchObject({ created: 4, updated: 0, deleted: 0, kept: 0, unchanged: 0 });
    expect(await listed()).toEqual([PAY, REFUND, HEALTH, WEBHOOK].sort());
    const refund = await notebook(REFUND);
    expect(refund).toMatchObject({ kind: "request", name: "Refund a payment" });
    expect(refund.cells.map((c) => c.kind)).toEqual(["markdown", "beepost"]);
    expect(beepost(refund)).toMatchObject({ method: "POST", url: "{{baseUrl}}/payments/{{id}}/refunds", openapi: { op: "refundPayment" } });
    expect(JSON.parse(beepost(await notebook(PAY)).body.text)).toEqual({ amount: 1200, currency: "EUR" });
    expect(beepost(await notebook(HEALTH))).toMatchObject({ method: "GET", url: "{{baseUrl}}/health", openapi: { op: "GET /health" } });
  });

  it("US-H2.2/AC6 the document is stored unchanged and the collection records its source URL and sync time", async () => {
    expect(await readFile(join(colDir(), "openapi.yaml"), "utf8")).toBe(PAYMENTS_31);
    const record = JSON.parse(await readFile(join(colDir(), ".openapi.json"), "utf8"));
    expect(record).toMatchObject({ document: "openapi.yaml", source: null, title: "Payments API", version: "2026-11", spec: "OpenAPI 3.1.0" });
    expect(Date.now() - Date.parse(record.syncedAt)).toBeLessThan(60_000);
    expect((await preview({ text: PAYMENTS_31 })).json().synced).toEqual(record);
    // From a URL (AC1): fetched by the hub, stored as it came, its URL recorded.
    const url = `${docsUrl}/shop.json`;
    const res = await apply({ url }, "shop");
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ created: 2, synced: { document: "openapi.json", source: url, title: "Shop", spec: "OpenAPI 3.0.3" } });
    expect(await readFile(join(colDir("shop"), "openapi.json"), "utf8")).toBe(SHOP_30_JSON);
    expect(await listed("shop")).toEqual(["Carts/create-a-cart.json", "Carts/get-a-cart.json"]);
  });

  it("US-H2.2/AC1, AC6 a URL the SSRF guard blocks or an invalid document answers an error, and nothing is written", async () => {
    const before = await snapshot();
    for (const url of ["http://10.0.0.7/openapi.yaml", "http://169.254.169.254/latest/openapi.json", "http://api.example.test/openapi.yaml"]) {
      const res = await apply({ url });
      expect(res.statusCode, res.body).toBe(422);
      expect(res.json().error).toMatch(/blocked/);
    }
    expect((await apply({ url: `${docsUrl}/missing.yaml` })).statusCode).toBe(422);
    const invalid = await apply({ text: INVALID_30 });
    expect(invalid.statusCode, invalid.body).toBe(422);
    expect(invalid.json()).toMatchObject({ path: expect.stringContaining("/paths"), message: expect.any(String) });
    expect(invalid.json().error).toContain(invalid.json().message);
    const yaml = await apply({ text: "openapi: 3.0.3\ninfo: [unclosed\n" });
    expect(yaml.statusCode).toBe(422);
    expect(yaml.json().message).toMatch(/YAML/);
    const other = await apply({ text: "{\"hello\": \"world\"}" });
    expect(other.statusCode).toBe(422);
    expect(other.json().path).toBe("/");
    expect((await apply({})).statusCode).toBe(400);
    expect((await preview({ text: INVALID_30 })).statusCode).toBe(422);
    expect(await snapshot()).toEqual(before);
  });

  it("US-H2.2/AC1 a Swagger 2.0 document as pasted YAML previews like the others", async () => {
    const res = await preview({ text: PETSTORE_20 }, "pets");
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().api).toEqual({ title: "Petstore", version: "1.0.0", spec: "Swagger 2.0", operations: 3, servers: 1 });
    expect(res.json().operations.map((o: Op) => [o.key, o.state, o.folder])).toEqual([
      ["listPets", "new", "pets"], ["createPet", "new", "pets"], ["GET /pets/{petId}", "new", "Other"],
    ]);
  });

  it("US-H2.2/AC4 a re-import updates only the beepost cell of a changed operation; the Markdown and test cells stay byte-identical", async () => {
    // The team writes a test and more docs in the imported notebook.
    const current = await hub.app.inject({ method: "GET", url: `${NB}/export/${PAY}` });
    const nb = JSON.parse(current.body) as NotebookFile;
    nb.cells.push({ kind: "test", text: TEST });
    const text = editDoc(JSON.stringify(nb, null, 2) + "\n", 0, (md) => `${md}\nAmounts are in cents. Our notes, not the API's.\n`);
    const saved = await hub.app.inject({
      method: "PUT", url: `${NB}/notebooks/${PAY}`, headers: { "content-type": "application/json", "if-match": String(current.headers.etag) }, payload: text,
    });
    expect(saved.statusCode, saved.body).toBe(200);
    const before = await readFile(join(colDir(), PAY), "utf8");
    const refund = await readFile(join(colDir(), REFUND));
    const health = await readFile(join(colDir(), HEALTH));

    const p = (await preview({ text: PAYMENTS_31_V2 })).json();
    expect(Object.fromEntries(p.operations.map((o: Op) => [o.key, o.state]))).toEqual({
      listPayments: "new", createPayment: "changed", refundPayment: "unchanged", "GET /health": "unchanged", testWebhook: "removed",
    });
    expect(p.counts).toEqual({ new: 1, changed: 1, removed: 1, unchanged: 2 });

    const res = await apply({ text: PAYMENTS_31_V2 });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ created: 1, updated: 1, deleted: 0, kept: 1, unchanged: 2 });
    const after = await readFile(join(colDir(), PAY), "utf8");
    const [b, a] = [readNotebook(JSON.parse(before)), readNotebook(JSON.parse(after))];
    expect(a.cells.map((c) => c.kind)).toEqual(["markdown", "beepost", "test"]);
    for (const [i, cell] of b.cells.entries()) {
      if (cell.kind === "beepost") continue;
      expect(a.cells[i]!.text).toBe(cell.text);
      expect(after).toContain(JSON.stringify(cell.text));
    }
    expect(a.cells[2]!.text).toBe(TEST);
    expect(outsideData(after)).toBe(outsideData(before));
    const data = beepost(a);
    expect(data.headers).toContainEqual({ key: "Idempotency-Key", value: "k-1" });
    expect(JSON.parse(data.body.text)).toEqual({ amount: 990, currency: "EUR" });
    expect(data.openapi.op).toBe("createPayment");
    expect(data.openapi.sig).not.toBe(beepost(b).openapi.sig);
    // Operations that didn't change: their files are left as they were.
    expect(await readFile(join(colDir(), REFUND))).toEqual(refund);
    expect(await readFile(join(colDir(), HEALTH))).toEqual(health);
    expect(await listed()).toContain("Money/Payments/list-payments.json");
    expect(await readFile(join(colDir(), "openapi.yaml"), "utf8")).toBe(PAYMENTS_31_V2);
  });

  it("US-H2.2/AC5 a removed operation is kept and marked \"not in the API\", and deleted only when ticked", async () => {
    expect(beepost(await notebook(WEBHOOK)).openapi).toMatchObject({ op: "testWebhook", gone: true });
    const p = (await preview({ text: PAYMENTS_31_V2 })).json();
    expect(p.operations.find((o: Op) => o.key === "testWebhook")).toEqual({
      key: "testWebhook", state: "removed", method: "POST", path: "/webhooks/test", name: "Send a test webhook", folder: "Webhooks", file: WEBHOOK, gone: true,
    });
    // Applied again without the tick: kept.
    const again = await apply({ text: PAYMENTS_31_V2 });
    expect(again.json()).toMatchObject({ created: 0, updated: 0, deleted: 0, kept: 1, unchanged: 4 });
    expect(await has(WEBHOOK)).toBe(true);
    // Ticked: deleted, file and row.
    const ticked = await apply({ text: PAYMENTS_31_V2, remove: ["testWebhook"] });
    expect(ticked.statusCode, ticked.body).toBe(200);
    expect(ticked.json()).toMatchObject({ deleted: 1, kept: 0 });
    expect(await has(WEBHOOK)).toBe(false);
    expect(await listed()).not.toContain(WEBHOOK);
    expect((await apply({ text: PAYMENTS_31_V2, remove: "testWebhook" })).statusCode).toBe(400);
  });
});
