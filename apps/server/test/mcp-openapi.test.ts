// US-H4.7 — openapi_preview and openapi_apply, called with API tokens on the hub's own tool list. Documents by URL come from
// a local server, the only address the hub's SSRF guard lets through. The merge itself is tested in openapi-sync.test.ts.
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAX_DOCUMENT_BYTES } from "@beepost-hub/openapi";
import { INVALID_30, PAYMENTS_31, PAYMENTS_31_V2, SHOP_30_JSON } from "../../../packages/openapi/test/fixtures";
import { MAX_NOTEBOOK_BYTES } from "../src/config";
import { addUser, bearer, collection, filesUnder, login, startHub, withSession, type Hub } from "./hub";

type Who = "viewer" | "editor";
interface Op { key: string; state: string; method: string; path: string; file: string }
interface Cell { kind: string; text?: string; data?: Record<string, unknown> }

const TOOLS = ["openapi_preview", "openapi_apply"];
const PAY = "Money/Payments/create-a-payment.json";
const REFUND = "Money/Payments/Refunds/refund-a-payment.json";
const WEBHOOK = "Webhooks/send-a-test-webhook.json";
const HEALTH = "Other/health.json";
const LIST = "Money/Payments/list-payments.json";
const TEST = "bee.test(\"status is 201\", () => bee.expect(bee.response.status).toBe(201));\n";
const NOTES = "\nAmounts are in cents. Our notes, not the API's.\n";

let hub: Hub;
let docs: Server;
let docsUrl = "";
const tokens = {} as Record<Who, string>;
const lines: string[] = [];

const send = (who: Who, method: string, params: object = {}) => hub.raw(bearer(tokens[who], {
  method: "POST", url: "/mcp", headers: { accept: "application/json, text/event-stream" }, payload: { jsonrpc: "2.0", id: 1, method, params },
}));

async function rpc(who: Who, method: string, params: object = {}) {
  const res = await send(who, method, params);
  expect(res.statusCode, res.body).toBe(200);
  return res.json().result;
}

/** The tool's JSON answer; fails on a tool error. */
async function call(name: string, args: object, who: Who = "editor") {
  const result = await rpc(who, "tools/call", { name, arguments: args });
  expect(result.isError, JSON.stringify(result)).toBeFalsy();
  return JSON.parse(result.content[0].text);
}

/** The tool error's `{ error, status, … }`; fails when the call succeeds. */
async function refused(name: string, args: object, who: Who = "editor") {
  const result = await rpc(who, "tools/call", { name, arguments: args });
  expect(result.isError, JSON.stringify(result)).toBe(true);
  return JSON.parse(result.content[0].text);
}

/** Every file of the workspace's folder and its bytes. */
async function snapshot(): Promise<Record<string, string>> {
  const root = join(hub.dataDir, "w");
  const out: Record<string, string> = {};
  for (const f of await filesUnder(root)) out[f] = (await readFile(join(root, f))).toString("base64");
  return out;
}

const listed = async (col: string): Promise<string[]> =>
  (await call("list_notebooks", { collection: col })).notebooks.map((n: { file: string }) => n.file).sort();
const cellsOf = async (col: string, file: string): Promise<Cell[]> => JSON.parse(await readFile(join(hub.dataDir, "w", col, file), "utf8")).cells;
const dataOf = (cells: Cell[]) => cells.find((c) => c.kind === "beepost")!.data!;

beforeAll(async () => {
  const json = { "content-type": "application/json" };
  const over = Buffer.alloc(MAX_DOCUMENT_BYTES + 1, " ");
  docs = createServer((req, res) => {
    if (req.url === "/shop.json") {
      res.writeHead(200, json).end(SHOP_30_JSON);
    } else if (req.url === "/limit.json") {
      // A valid document of exactly 10 MB.
      res.writeHead(200, json).end(SHOP_30_JSON.padEnd(MAX_DOCUMENT_BYTES));
    } else if (req.url === "/over.json") {
      res.writeHead(200, { ...json, "content-length": over.length }).end(over);
    } else if (req.url === "/over-chunked.json") {
      // No Content-Length: only counting the bytes tells.
      res.writeHead(200, json);
      res.write(over.subarray(0, 1024));
      res.end(over.subarray(1024));
    } else if (req.url === "/hop.json") {
      res.writeHead(302, { location: "http://169.254.169.254/latest/openapi.json" }).end();
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((ok) => docs.listen(0, "127.0.0.1", ok));
  docsUrl = `http://127.0.0.1:${(docs.address() as AddressInfo).port}`;
  // Every host name resolves to a public TEST-NET address, which HUB_RUN_DENY_PUBLIC blocks.
  hub = await startHub(undefined, {
    run: { allow: "127.0.0.1", denyPublic: true, resolve: async () => [{ address: "203.0.113.1", family: 4 }] },
    logger: { level: "info", stream: { write: (line: string) => void lines.push(line) } },
  });
  await collection(hub.app);
  for (const role of ["viewer", "editor"] as const) {
    const user = await addUser(hub, `${role}@hub.test`, role);
    const session = await login(hub.raw, user.email, user.password);
    const made = await hub.raw(withSession(session, { method: "POST", url: "/api/tokens", payload: { workspace: "w", role } }));
    if (made.statusCode !== 201) throw new Error(made.body);
    tokens[role] = made.json().token;
  }
  for (const name of ["preview", "apply", "resync", "shop"]) await call("create_collection", { name });
});
afterAll(async () => {
  await hub?.close();
  await new Promise((ok) => (docs ? docs.close(ok) : ok(undefined)));
});

it("US-H4.7 an editor token is offered the tools; a viewer token isn't, and is refused by name", async () => {
  const names = async (who: Who): Promise<string[]> => (await rpc(who, "tools/list")).tools.map((t: { name: string }) => t.name);
  expect(await names("editor")).toEqual(expect.arrayContaining(TOOLS));
  const viewer = await names("viewer");
  const before = await snapshot();
  for (const name of TOOLS) {
    expect(viewer).not.toContain(name);
    expect(await refused(name, { collection: "c", text: PAYMENTS_31 }, "viewer")).toEqual({ error: expect.stringMatching(/^forbidden/), status: 403 });
  }
  expect(await snapshot()).toEqual(before);
});

describe("US-H4.7/AC1 openapi_preview", () => {
  it("returns the API's name and version and the operations to add, from text or a url, and writes nothing", async () => {
    const before = await snapshot();
    const p = await call("openapi_preview", { collection: "preview", text: PAYMENTS_31 });
    expect(p.api).toMatchObject({ title: "Payments API", version: "2026-11" });
    expect(p.operations.map((o: Op) => [o.key, o.state, o.method, o.path, o.file])).toEqual([
      ["createPayment", "new", "POST", "/payments", PAY],
      ["refundPayment", "new", "POST", "/payments/{id}/refunds", REFUND],
      ["testWebhook", "new", "POST", "/webhooks/test", WEBHOOK],
      ["GET /health", "new", "GET", "/health", HEALTH],
    ]);
    const shop = await call("openapi_preview", { collection: "preview", url: `${docsUrl}/shop.json` });
    expect(shop.api).toMatchObject({ title: "Shop", version: "2.1.0" });
    expect(shop.operations.map((o: Op) => [o.key, o.state])).toEqual([["createCart", "new"], ["getCart", "new"]]);
    expect(await snapshot()).toEqual(before);
  });

  it("against an imported collection: what to add, change and remove; the unchanged are only counted", async () => {
    await call("openapi_apply", { collection: "preview", text: PAYMENTS_31 });
    const before = await snapshot();
    const p = await call("openapi_preview", { collection: "preview", text: PAYMENTS_31_V2 });
    expect(Object.fromEntries(p.operations.map((o: Op) => [o.key, o.state]))).toEqual({ listPayments: "new", createPayment: "changed", testWebhook: "removed" });
    expect(p.counts).toEqual({ new: 1, changed: 1, removed: 1, unchanged: 2 });
    expect(await snapshot()).toEqual(before);
  });

  it("needs one of url and text, a valid document and a collection of the workspace", async () => {
    const before = await snapshot();
    for (const name of TOOLS) {
      expect((await refused(name, { collection: "c" })).status).toBe(400);
      expect((await refused(name, { collection: "c", text: PAYMENTS_31, url: `${docsUrl}/shop.json` })).status).toBe(400);
      expect(await refused(name, { collection: "c", text: INVALID_30 })).toMatchObject({ status: 422, path: expect.stringContaining("/paths") });
      expect(await refused(name, { collection: "nope", text: PAYMENTS_31 })).toEqual({ error: "not found", status: 404 });
    }
    expect(await snapshot()).toEqual(before);
  });
});

describe("US-H4.7/AC2 openapi_apply", () => {
  it("writes the previewed document's notebooks, found by search at once, and logs the collection only", async () => {
    lines.length = 0;
    const applied = await call("openapi_apply", { collection: "apply", text: PAYMENTS_31 });
    expect(applied).toMatchObject({ created: 4, updated: 0, deleted: 0, kept: 0, unchanged: 0, synced: { title: "Payments API", source: null } });
    const audits = lines.map((l) => JSON.parse(l)).filter((l) => l.mcp).map((l) => l.mcp);
    expect(audits).toMatchObject([{ user: "editor@hub.test", tool: "openapi_apply", workspace: "w", target: "apply", status: 200 }]);
    expect(lines.join("")).not.toContain("createPayment");
    expect(await listed("apply")).toEqual([PAY, REFUND, WEBHOOK, HEALTH].sort());
    const saved = (await call("list_notebooks", { collection: "apply" })).notebooks;
    expect(JSON.stringify(saved)).toContain("editor@hub.test");
    const { hits } = await call("search", { query: "refund", scope: "collections" });
    expect(hits).toContainEqual(expect.objectContaining({ collection: "apply", path: REFUND }));
  });

  it("without a remove list nothing is removed: the notebook stays, marked as not in the API", async () => {
    for (const args of [{}, { remove: [] }, { remove: ["noSuchOperation"] }]) {
      const applied = await call("openapi_apply", { collection: "apply", text: PAYMENTS_31_V2, ...args });
      expect(applied).toMatchObject({ deleted: 0, kept: 1 });
    }
    expect(await listed("apply")).toEqual([PAY, REFUND, WEBHOOK, HEALTH, LIST].sort());
    expect(dataOf(await cellsOf("apply", WEBHOOK)).openapi).toMatchObject({ op: "testWebhook", gone: true });
  });

  it("removes only an operation that left the document, by its key", async () => {
    expect((await refused("openapi_apply", { collection: "apply", text: PAYMENTS_31_V2, remove: "testWebhook" })).status).toBe(400);
    // refundPayment is still in the document: naming it removes nothing.
    const applied = await call("openapi_apply", { collection: "apply", text: PAYMENTS_31_V2, remove: ["testWebhook", "refundPayment"] });
    expect(applied).toMatchObject({ deleted: 1, kept: 0 });
    expect(await listed("apply")).toEqual([PAY, REFUND, HEALTH, LIST].sort());
  });
});

describe("US-H4.7/AC3 a re-sync", () => {
  it("changes the request of a changed operation and keeps the docs and tests written in its notebook", async () => {
    await call("openapi_apply", { collection: "resync", text: PAYMENTS_31 });
    const { notebook, version } = await call("read_notebook", { collection: "resync", file: PAY });
    const doc = notebook.cells.find((c: Cell) => c.kind === "markdown");
    doc.text += NOTES;
    notebook.cells.push({ kind: "test", text: TEST });
    await call("update_notebook", { collection: "resync", file: PAY, version, notebook });
    const before = await cellsOf("resync", PAY);
    const refund = await cellsOf("resync", REFUND);

    expect(await call("openapi_apply", { collection: "resync", text: PAYMENTS_31_V2 })).toMatchObject({ created: 1, updated: 1, deleted: 0, kept: 1, unchanged: 2 });

    const after = await cellsOf("resync", PAY);
    const withoutData = (cells: Cell[]) => cells.map((c) => (c.kind === "beepost" ? { ...c, data: null } : c));
    expect(withoutData(after)).toEqual(withoutData(before));
    expect(after.find((c) => c.kind === "markdown")!.text).toContain(NOTES);
    expect(after.find((c) => c.kind === "test")!.text).toBe(TEST);
    expect(dataOf(before).headers ?? []).not.toContainEqual({ key: "Idempotency-Key", value: "k-1" });
    expect(dataOf(after).headers).toContainEqual({ key: "Idempotency-Key", value: "k-1" });
    expect(await cellsOf("resync", REFUND)).toEqual(refund);
  });
});

describe("US-H4.7/AC4 a url", () => {
  it("an allowed one is fetched, imported and kept as the source", async () => {
    const url = `${docsUrl}/shop.json`;
    expect(await call("openapi_apply", { collection: "shop", url })).toMatchObject({ created: 2, synced: { title: "Shop", source: url } });
    expect((await call("openapi_preview", { collection: "shop", url })).synced.source).toBe(url);
  });

  it("one outside the SSRF allowlist, or redirected outside it, is blocked and nothing is written", async () => {
    const before = await snapshot();
    const urls = ["http://10.0.0.7/openapi.yaml", "http://169.254.169.254/latest/openapi.json", "http://api.example.test/openapi.yaml", `${docsUrl}/hop.json`];
    for (const name of TOOLS) {
      for (const url of urls) {
        const e = await refused(name, { collection: "c", url });
        expect(e.status, url).toBe(422);
        expect(e.error, url).toMatch(/blocked:/);
      }
      expect((await refused(name, { collection: "c", url: "file:///etc/passwd" })).status).toBe(400);
    }
    expect(await snapshot()).toEqual(before);
  });

  it("a document of 10 MB is read; one byte more is a 413, with or without Content-Length", async () => {
    expect((await call("openapi_preview", { collection: "c", url: `${docsUrl}/limit.json` })).api.title).toBe("Shop");
    const before = await snapshot();
    for (const name of TOOLS) {
      for (const path of ["/over.json", "/over-chunked.json"]) {
        const e = await refused(name, { collection: "c", url: docsUrl + path });
        expect(e.status, path).toBe(413);
        expect(e.error, path).toContain("10 MB");
      }
    }
    expect(await snapshot()).toEqual(before);
  });

  it("text keeps the body limit of /mcp: a bigger document goes by url", async () => {
    const res = await send("editor", "tools/call", { name: "openapi_preview", arguments: { collection: "c", text: SHOP_30_JSON.padEnd(MAX_NOTEBOOK_BYTES) } });
    expect(res.statusCode).toBe(413);
  });
});
