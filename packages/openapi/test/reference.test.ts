// US-H2.3/AC2, AC3, AC4: the API Reference built from a document with $ref, oneOf and arrays: the overview and its tree,
// the endpoint page's data and Markdown (kept as snapshots), and the code samples. The facts the snapshots stand for are
// also asserted one by one.
import { describe, expect, it } from "vitest";
import { codeSamples, endpointMarkdown, overviewMarkdown, parseDocument, referenceOf, type EndpointPage, type SchemaNode } from "../src";
import { PETSTORE_20, STORE_30 } from "./fixtures";

const NEXT = " \\\n  ";

function field(n: SchemaNode | undefined, name: string): SchemaNode {
  const f = n?.properties?.find((p) => p.name === name);
  if (!f) throw new Error(`no field ${name}`);
  return f;
}

async function page(text: string, id: string): Promise<EndpointPage> {
  const p = referenceOf(await parseDocument(text)).endpoint(id);
  if (!p) throw new Error(`no endpoint ${id}`);
  return p;
}

describe("US-H2.3/AC2 the overview", () => {
  it("has the description, base URLs, authentication, errors and the tree of tag groups and tags with counts", async () => {
    const ref = referenceOf(await parseDocument(STORE_30));
    expect(ref.overview).toMatchObject({
      title: "Store API",
      version: "3.4.0",
      spec: "OpenAPI 3.0.3",
      description: "Create carts, take payments and issue refunds.",
      endpoints: 2,
      servers: [{ url: "https://api.eu.store.test", description: "Europe" }, { url: "https://api.us.store.test" }],
      auth: [{ scheme: "bearer", type: "Bearer token", in: "header", name: "Authorization", default: true }],
      errors: [{ status: "401", description: "No valid token", endpoints: 2 }, { status: "422", description: "Invalid cart", endpoints: 1 }],
    });
    expect(ref.tree).toEqual([
      {
        kind: "group", name: "Commerce", path: "Commerce", count: 2, children: [
          {
            kind: "group", name: "Carts", path: "Commerce/Carts", count: 2, children: [
              { kind: "endpoint", id: "POST /v1/carts", method: "POST", path: "/v1/carts", name: "Create a cart" },
              {
                kind: "group", name: "Items", path: "Commerce/Carts/Items", count: 1, children: [
                  { kind: "endpoint", id: "GET /v1/carts/{cartId}/items", method: "GET", path: "/v1/carts/{cartId}/items", name: "List items" },
                ],
              },
            ],
          },
        ],
      },
    ]);
    expect(overviewMarkdown(ref.overview, ref.tree)).toMatchSnapshot();
  });
});

describe("US-H2.3/AC3 the endpoint page", () => {
  it("has method and path, authorizations, parameters, body and responses, $refs expanded and required fields marked", async () => {
    const p = await page(STORE_30, "POST /v1/carts");
    expect([p.method, p.path, p.name, p.key, p.folder]).toEqual(["POST", "/v1/carts", "Create a cart", "createCart", ["Commerce", "Carts"]]);
    expect(p.description).toBe("Creates an empty cart for the signed-in customer.");
    expect(p.authorizations).toEqual([
      { scheme: "bearer", type: "Bearer token", in: "header", name: "Authorization", description: "A token from the Authentication guide.", required: true },
    ]);
    // A $ref parameter, expanded.
    expect(p.parameters.header.map((h) => [h.name, h.required, h.schema.label])).toEqual([["X-Request-Id", false, "string (uuid)"]]);
    // The body's $ref expanded, its required field marked, the oneOf's options expanded with their own required fields.
    const body = p.body!;
    expect([body.contentType, body.required, body.schema?.ref, body.schema?.label]).toEqual(["application/json", true, "CartInput", "CartInput"]);
    expect(body.schema!.properties!.map((f) => [f.name, f.label, f.required ?? false])).toEqual([
      ["currency", "string", true],
      ["customerId", "string", false],
      ["payment", "one of Card, BankTransfer", false],
      ["tags", "array of string", false],
    ]);
    expect(field(body.schema, "payment").oneOf!.map((o) => [o.ref, o.properties!.filter((f) => f.required).map((f) => f.name)])).toEqual([
      ["Card", ["type", "number"]],
      ["BankTransfer", ["type", "iban"]],
    ]);
    expect(body.example).toEqual({ currency: "EUR", customerId: "string", payment: { type: "card", number: "string" }, tags: ["string"] });
    // Each response with its schema: a $ref response (401) expanded too; an array of $ref items inside.
    expect(p.responses.map((r) => [r.status, r.description, r.contentType, r.schema?.label])).toEqual([
      ["201", "Created", "application/json", "Cart"],
      ["401", "No valid token", "application/json", "Error"],
      ["422", "Invalid cart", "application/json", "Error"],
    ]);
    const items = field(p.responses[0]!.schema, "items");
    expect([items.label, items.required]).toEqual(["array of Item", true]);
    expect(items.items!.properties!.map((f) => [f.name, f.label, f.required ?? false])).toEqual([["sku", "string", true], ["quantity", "integer", true]]);
    expect(field(p.responses[0]!.schema, "id").readOnly).toBe(true);
  });

  it("reads path-level and query parameters, an array response, and Swagger 2.0 bodies without readOnly fields", async () => {
    const p = await page(STORE_30, "GET /v1/carts/{cartId}/items");
    expect(p.parameters.path).toEqual([
      { name: "cartId", in: "path", required: true, description: "The cart's id.", schema: { type: "string", label: "string" } },
    ]);
    expect(p.parameters.query[0]).toMatchObject({ name: "limit", required: false, schema: { label: "integer", default: 20, constraints: ["≥ 1", "≤ 100"] } });
    expect(p.responses[0]!.schema!.label).toBe("array of Item");
    const pet = await page(PETSTORE_20, "POST /pets");
    expect(pet.body!.schema!.properties!.map((f) => [f.name, f.required ?? false])).toEqual([["name", true]]);
    expect(pet.body!.example).toEqual({ name: "Rex" });
    expect((await page(PETSTORE_20, "GET /pets/{petId}")).parameters.path.map((x) => [x.name, x.required, x.schema.label])).toEqual([["petId", true, "string"]]);
  });

  it("has no page for an endpoint the document doesn't have", async () => {
    expect(referenceOf(await parseDocument(STORE_30)).endpoint("DELETE /v1/carts")).toBeUndefined();
  });
});

describe("US-H2.3/AC4 code samples", () => {
  it("cURL, JavaScript, Python and Go call {{baseUrl}} with the auth and the example body", async () => {
    const p = await page(STORE_30, "POST /v1/carts");
    expect(p.samples.curl).toBe([
      "curl -X POST '{{baseUrl}}/v1/carts'",
      "-H 'Authorization: Bearer {{token}}'",
      "-H 'Content-Type: application/json'",
      `-d '{"currency":"EUR","customerId":"string","payment":{"type":"card","number":"string"},"tags":["string"]}'`,
    ].join(NEXT));
    expect(p.samples.javascript).toContain('const res = await fetch("{{baseUrl}}/v1/carts", {');
    expect(p.samples.javascript).toContain('"Authorization": "Bearer {{token}}",');
    expect(p.samples.javascript).toContain("body: JSON.stringify({");
    expect(p.samples.python).toContain('res = requests.post(\n    "{{baseUrl}}/v1/carts",');
    expect(p.samples.python).toContain('json={\n        "currency": "EUR",');
    expect(p.samples.go).toContain('req, err := http.NewRequest("POST", "{{baseUrl}}/v1/carts", body)');
    expect(p.samples.go).toContain('req.Header.Set("Authorization", "Bearer {{token}}")');
    expect(p.samples.go).toContain('"currency": "EUR"');
    // A GET with no required query parameter: no body, the path variable as {{cartId}}.
    expect((await page(STORE_30, "GET /v1/carts/{cartId}/items")).samples.curl).toBe(["curl '{{baseUrl}}/v1/carts/{{cartId}}/items'", "-H 'Authorization: Bearer {{token}}'"].join(NEXT));
  });

  it("sends a multipart form with a file, basic auth and an API key in the query", () => {
    const s = codeSamples({
      method: "POST",
      url: "{{baseUrl}}/upload",
      params: [{ key: "key", value: "{{apiKey}}" }, { key: "opt", value: "1", off: true }],
      headers: [],
      body: { mode: "multipart", text: "", form: [], parts: [{ key: "title", value: "Cat" }, { key: "photo", value: "", file: true }] },
      auth: { type: "basic", user: "{{username}}", pass: "{{password}}" },
      pre: "",
    });
    expect(s.curl).toBe(["curl -X POST '{{baseUrl}}/upload?key={{apiKey}}'", "-u '{{username}}:{{password}}'", "-F 'title=Cat'", "-F 'photo=@path/to/file'"].join(NEXT));
    expect(s.javascript).toContain('form.append("photo", file);');
    expect(s.javascript).toContain('"Authorization": "Basic " + btoa("{{username}}:{{password}}"),');
    expect(s.python).toContain('auth=("{{username}}", "{{password}}"),');
    expect(s.python).toContain('files={"photo": open("path/to/file", "rb")},');
    expect(s.go).toContain('form.WriteField("title", "Cat")');
    expect(s.go).toContain('req.SetBasicAuth("{{username}}", "{{password}}")');
    expect(s.go).toContain('\t"mime/multipart"');
  });
});

describe("US-H2.3/AC3, AC4 snapshots of the endpoint pages ($ref, oneOf, arrays)", () => {
  it("POST /v1/carts", async () => {
    const p = await page(STORE_30, "POST /v1/carts");
    expect(p).toMatchSnapshot();
    expect(endpointMarkdown(p)).toMatchSnapshot();
  });

  it("GET /v1/carts/{cartId}/items", async () => {
    expect(endpointMarkdown(await page(STORE_30, "GET /v1/carts/{cartId}/items"))).toMatchSnapshot();
  });
});
