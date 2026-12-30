// US-H2.2 — packages/openapi: Swagger 2.0, OpenAPI 3.0 and 3.1, as JSON or YAML, parsed and validated (AC1, AC6), their
// operations as request notebooks in x-tagGroups → tags → sub-tags folders (AC3), and a re-import planned (AC4, AC5).
import { readNotebook, type NotebookFile } from "@beepost-hub/format";
import { describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { goneData, markOf, notebookFor, OpenApiError, operationsOf, parseDocument, planSync, serverCount, syncedData, type Operation } from "../src";
import { INVALID_30, PAYMENTS_31, PAYMENTS_31_V2, PETSTORE_20, SHOP_30_JSON } from "./fixtures";

const ops = async (text: string): Promise<Operation[]> => operationsOf((await parseDocument(text)).doc);
const byKey = (list: Operation[], key: string): Operation => list.find((o) => o.key === key)!;
const beepostOf = (nb: NotebookFile) => nb.cells.find((c) => c.kind === "beepost")!.data as Record<string, unknown>;

describe("US-H2.2/AC1 OpenAPI 3.0, 3.1 and Swagger 2.0, as JSON or YAML", () => {
  it.each([
    ["Swagger 2.0, YAML", PETSTORE_20, { spec: "Swagger 2.0", format: "yaml", title: "Petstore", version: "1.0.0" }, 3, 1],
    ["OpenAPI 3.0, JSON", SHOP_30_JSON, { spec: "OpenAPI 3.0.3", format: "json", title: "Shop", version: "2.1.0" }, 2, 2],
    ["OpenAPI 3.1, YAML", PAYMENTS_31, { spec: "OpenAPI 3.1.0", format: "yaml", title: "Payments API", version: "2026-11" }, 4, 1],
  ] as const)("%s", async (_name, text, want, operations, servers) => {
    const api = await parseDocument(text);
    expect(api).toMatchObject(want);
    expect(api.text).toBe(text);
    expect(operationsOf(api.doc)).toHaveLength(operations);
    expect(serverCount(api.doc)).toBe(servers);
  });

  it("each version gives the same operations written as JSON and as YAML", async () => {
    for (const yaml of [PETSTORE_20, PAYMENTS_31]) {
      const y = await parseDocument(yaml);
      const j = await parseDocument(JSON.stringify(y.doc, null, 2));
      expect(j.format).toBe("json");
      expect(operationsOf(j.doc)).toEqual(operationsOf(y.doc));
    }
    const j = await parseDocument(SHOP_30_JSON);
    const y = await parseDocument(stringify(j.doc));
    expect(y.format).toBe("yaml");
    expect(operationsOf(y.doc)).toEqual(operationsOf(j.doc));
  });

  it("US-H2.2/AC6 an invalid document fails with the parser's path and message", async () => {
    const fail = async (text: string): Promise<OpenApiError> => {
      const e = await parseDocument(text).then(() => undefined, (x: unknown) => x);
      expect(e).toBeInstanceOf(OpenApiError);
      expect((e as OpenApiError).message).not.toBe("");
      return e as OpenApiError;
    };
    expect((await fail(INVALID_30)).path).toContain("/paths");
    expect((await fail("openapi: 3.0.3\ninfo: [unclosed\n")).message).toMatch(/YAML/);
    expect((await fail("{\"openapi\": \"3.0.3\",")).message).toMatch(/JSON/);
    expect((await fail("{\"hello\": \"world\"}")).path).toBe("/");
    expect((await fail("{\"swagger\": \"1.2\"}")).path).toBe("/swagger");
  });
});

describe("US-H2.2/AC3 one request notebook per operation, in nested folders", () => {
  it("folders come from x-tagGroups → tags → sub-tags; an operation without a tag goes to Other", async () => {
    expect((await ops(PAYMENTS_31)).map((o) => [o.key, o.folder.join("/")])).toEqual([
      ["createPayment", "Money/Payments"],
      ["refundPayment", "Money/Payments/Refunds"],
      ["testWebhook", "Webhooks"],
      ["GET /health", "Other"],
    ]);
    const pay = byKey(await ops(PAYMENTS_31), "createPayment");
    expect(pay.request).toMatchObject({ method: "POST", url: "{{baseUrl}}/payments", body: { mode: "json" } });
    expect(JSON.parse(pay.request.body.text)).toEqual({ amount: 1200, currency: "EUR" });
  });

  it("Swagger 2.0: {{baseUrl}} paths, query parameters, a body from the schema; the key is the operationId or METHOD path", async () => {
    const list = await ops(PETSTORE_20);
    expect(list.map((o) => [o.key, o.name, o.folder.join("/")])).toEqual([
      ["listPets", "List pets", "pets"],
      ["createPet", "Create a pet", "pets"],
      ["GET /pets/{petId}", "Info for a pet", "Other"],
    ]);
    expect(byKey(list, "listPets").request).toMatchObject({ method: "GET", url: "{{baseUrl}}/pets", params: [{ key: "limit", value: "0", off: true }] });
    const create = byKey(list, "createPet").request;
    expect(create.body.mode).toBe("json");
    expect(JSON.parse(create.body.text)).toEqual({ name: "Rex" });
    expect(byKey(list, "GET /pets/{petId}").request.url).toBe("{{baseUrl}}/pets/{{petId}}");
  });

  it("OpenAPI 3.0: path-level parameters, a header parameter, the media type's example and the bearer scheme", async () => {
    const list = await ops(SHOP_30_JSON);
    const get = byKey(list, "getCart").request;
    expect(get.url).toBe("{{baseUrl}}/carts/{{cartId}}");
    expect(get.headers).toEqual([{ key: "X-Request-Id", value: "3fa85f64-5717-4562-b3fc-2c963f66afa6", off: true }]);
    expect(get.auth).toEqual({ type: "bearer", token: "{{token}}" });
    expect(JSON.parse(byKey(list, "createCart").request.body.text)).toEqual({ items: ["sku-1"] });
    expect(list.map((o) => o.folder.join("/"))).toEqual(["Carts", "Carts"]);
  });

  it("a notebook per operation is a Melaio request notebook: its doc, then its beepost cell with the operation's mark", async () => {
    const op = byKey(await ops(PAYMENTS_31), "createPayment");
    const nb = notebookFor(op);
    expect(readNotebook(JSON.parse(JSON.stringify(nb)))).toEqual(nb);
    expect(nb).toMatchObject({ kind: "request", name: "Create a payment" });
    expect(nb.cells.map((c) => c.kind)).toEqual(["markdown", "beepost"]);
    expect(nb.cells[0]!.text).toMatch(/^# Create a payment\n\n`POST \/payments`/);
    const data = beepostOf(nb);
    expect(data.openapi).toEqual({ op: "createPayment", sig: op.sig });
    expect(data).not.toHaveProperty("post");
  });
});

describe("US-H2.2/AC4, AC5 a re-import planned against the collection's notebooks", () => {
  it("new, changed, unchanged and removed; a changed request keeps the notebook's other keys", async () => {
    const v1 = await ops(PAYMENTS_31);
    const existing = v1.map((op, i) => ({ file: `f${i}.json`, name: op.name, data: beepostOf(notebookFor(op)) }));
    existing[0]!.data.pre = "bee.vars.set('x', 1)";
    const v2 = await ops(PAYMENTS_31_V2);
    const rows = planSync(v2, existing);
    expect(Object.fromEntries(rows.map((r) => [r.key, r.state]))).toEqual({
      listPayments: "new", createPayment: "changed", refundPayment: "unchanged", "GET /health": "unchanged", testWebhook: "removed",
    });
    expect(rows.find((r) => r.key === "listPayments")!.file).toBe("Money/Payments/list-payments.json");
    expect(rows.find((r) => r.key === "testWebhook")).toMatchObject({ method: "POST", path: "/webhooks/test", file: "f2.json" });
    const next = syncedData(existing[0]!.data, byKey(v2, "createPayment"));
    expect(next.pre).toBe("bee.vars.set('x', 1)");
    expect(next.headers).toEqual([{ key: "Idempotency-Key", value: "k-1" }]);
    expect(markOf(next)).toEqual({ op: "createPayment", sig: byKey(v2, "createPayment").sig });
    expect(markOf(goneData(existing[2]!.data))).toEqual({ op: "testWebhook", sig: byKey(v1, "testWebhook").sig, gone: true });
    // Marked "not in the API", then back in the API: changed, so the mark goes.
    const back = planSync(v1, [{ file: "f2.json", name: "Send a test webhook", data: goneData(existing[2]!.data) }]);
    expect(back.find((r) => r.key === "testWebhook")!.state).toBe("changed");
  });
});
