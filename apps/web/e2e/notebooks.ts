// The notebooks the e2e tests import (Melaio `melaio.notebook` v1 files).
import { API_KEY, MOCK_ORIGIN } from "./env";

type Kind = "request" | "flow" | "env";
const notebook = (kind: Kind, name: string, data: unknown, cells: unknown[] = []): string =>
  JSON.stringify({ format: "melaio.notebook", version: 1, kind, name, cells: [...cells, { kind: "beepost", variant: kind, data }] }, null, 2) + "\n";

const request = (name: string, method: string, url: string, tests: string, body = "") =>
  notebook("request", name, {
    method,
    url,
    params: [],
    headers: [{ key: "X-Api-Key", value: "{{apiKey}}" }, { key: "X-User", value: "{{username}}" }, { key: "Content-Type", value: "application/json" }],
    body: { mode: body ? "json" : "none", text: body, form: [] },
    auth: { type: "none" },
    pre: "",
    post: "",
  }, [{ kind: "markdown", text: `# ${name}\n\n\`${method} ${url}\` on the mock API.\n` }, { kind: "test", text: tests }]);

export const NOTEBOOKS: Record<string, string> = {
  "create-cart.json": request(
    "Create cart",
    "POST",
    "{{baseUrl}}/v1/carts",
    'bee.test("created", () => bee.expect(bee.response.status).toBe(201));\n'
      + `bee.test("the key is sent", () => bee.expect(bee.response.json().apiKey).toBe("${API_KEY}"));\n`,
    '{"currency":"EUR"}',
  ),
  "get-cart.json": request("Get cart", "GET", "{{baseUrl}}/v1/carts/1", 'bee.test("ok", () => bee.expect(bee.response.status).toBe(200));\n'),
  "checkout.json": notebook("flow", "Checkout", {
    nodes: [
      { id: "n1", type: "request", name: "createCart", ref: "repo:create-cart.json", x: 0, y: 0 },
      { id: "n2", type: "request", name: "getCart", ref: "repo:get-cart.json", x: 200, y: 0 },
    ],
    edges: [{ from: "n1", to: "n2" }],
  }, [{ kind: "markdown", text: "# Checkout\n\nCreate a cart, then read it.\n" }]),
  "staging.json": notebook("env", "Staging", {
    vars: [{ key: "baseUrl", value: MOCK_ORIGIN }, { key: "apiKey", value: API_KEY, secret: true }],
    profiles: [{ id: "admin", name: "Admin", vars: [{ key: "username", value: "ann" }] }],
  }),
  "ping.json": request("Ping", "GET", "{{baseUrl}}/ping", 'bee.test("ok", () => bee.expect(bee.response.status).toBe(200));\n'),
};

/** A file for setInputFiles. */
export const upload = (name: string) => ({ name, mimeType: "application/json", buffer: Buffer.from(NOTEBOOKS[name]!) });
