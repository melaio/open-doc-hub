// US-H2.3 end to end (AC1, AC2, AC3-AC6) against the hub Playwright starts (playwright.config.ts): the admin imports an
// OpenAPI document with a category (API-OPENAPI-APPLY) and an env notebook into a collection, and adds a viewer. The
// viewer picks the API, reads the overview and its folding tree, opens an endpoint with its code panel, and opens its
// request in Beepost (Run in Beepost, API-MELAIO-OPEN): the hub itself has no run page.
import { expect, request, test, type Page } from "@playwright/test";
import { ADMIN, HUB_ORIGIN, MOCK_ORIGIN } from "./env";

const WS = "apiref";
const COL = "store";
const VIEWER = { email: "apiref-viewer@hub.test", password: "apiref-viewer-pw-1", name: "Ref Viewer" };

const DOC = {
  openapi: "3.0.3",
  info: { title: "Shop API", version: "2.1.0", description: "Carts and orders for the e2e shop." },
  servers: [{ url: "https://api.shop.test", description: "Production" }],
  security: [{ apiKey: [] }],
  "x-tagGroups": [{ name: "Commerce", tags: ["Carts", "Orders"] }],
  tags: [{ name: "Carts" }, { name: "Orders" }],
  paths: {
    "/v1/carts": {
      post: {
        tags: ["Carts"],
        operationId: "createCart",
        summary: "Create a cart",
        requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/CartInput" } } } },
        responses: {
          "201": { description: "Created", content: { "application/json": { schema: { $ref: "#/components/schemas/Cart" } } } },
          "401": { description: "No or wrong API key" },
        },
      },
    },
    "/v1/carts/{cartId}": {
      get: {
        tags: ["Carts"],
        operationId: "getCart",
        summary: "Get a cart",
        parameters: [{ name: "cartId", in: "path", required: true, schema: { type: "string" } }],
        responses: { "200": { description: "The cart", content: { "application/json": { schema: { $ref: "#/components/schemas/Cart" } } } } },
      },
    },
    "/v1/orders": {
      get: { tags: ["Orders"], operationId: "listOrders", summary: "List orders", responses: { "200": { description: "The orders" } } },
    },
  },
  components: {
    securitySchemes: { apiKey: { type: "apiKey", in: "header", name: "X-Api-Key" } },
    schemas: {
      CartInput: { type: "object", required: ["currency"], properties: { currency: { type: "string", example: "EUR" } } },
      Item: { type: "object", required: ["sku"], properties: { sku: { type: "string" }, quantity: { type: "integer", minimum: 1 } } },
      Cart: {
        type: "object",
        required: ["id"],
        properties: { id: { type: "string" }, currency: { type: "string" }, items: { type: "array", items: { $ref: "#/components/schemas/Item" } } },
      },
    },
  },
};

const ENV = JSON.stringify({
  format: "melaio.notebook",
  version: 1,
  kind: "env",
  name: "Staging",
  cells: [{
    kind: "beepost",
    variant: "env",
    data: {
      vars: [{ key: "baseUrl", value: MOCK_ORIGIN }, { key: "apiKey", value: "apiref-e2e-key" }],
      profiles: [{ id: "admin", name: "Admin", vars: [{ key: "username", value: "ann" }] }],
    },
  }],
});

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  const api = await request.newContext({ baseURL: HUB_ORIGIN });
  const login = await api.post("/api/auth/login", { data: ADMIN });
  expect(login.status(), await login.text()).toBe(200);
  const csrf = { "x-csrf-token": (await login.json()).csrfToken as string };
  const ok = async (res: Promise<import("@playwright/test").APIResponse>, codes: number[]) => {
    const r = await res;
    expect(codes, `${r.url()}: ${r.status()} ${await r.text()}`).toContain(r.status());
  };
  await ok(api.post("/api/workspaces", { headers: csrf, data: { name: WS } }), [201, 409]);
  await ok(api.post(`/api/workspaces/${WS}/collections`, { headers: csrf, data: { name: COL } }), [201, 409]);
  await ok(api.post(`/api/workspaces/${WS}/collections/${COL}/openapi/apply`, { headers: csrf, data: { text: JSON.stringify(DOC), remove: [], category: "Commerce" } }), [200]);
  const env = await api.get(`/api/workspaces/${WS}/collections/${COL}/notebooks/staging.json`);
  if (!env.ok()) {
    await ok(api.post(`/api/workspaces/${WS}/collections/${COL}/notebooks?file=staging.json`, { headers: { ...csrf, "content-type": "application/json" }, data: ENV }), [201]);
  }
  await ok(api.post("/api/users", { headers: csrf, data: VIEWER }), [201, 409]);
  await ok(api.put(`/api/workspaces/${WS}/members/${encodeURIComponent(VIEWER.email)}`, { headers: csrf, data: { role: "viewer" } }), [200, 201]);
  await api.dispose();
});

async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(VIEWER.email);
  await page.getByLabel("Password").fill(VIEWER.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  // A member of a single workspace goes straight to its docs.
  await expect(page).not.toHaveURL(/\/login$/);
}

// The e2e hub serves a production build: no data-screen-id there (US-H1.6/AC9), so each screen is told by its URL
// and what it shows.
const treeOf = (page: Page) => page.getByRole("navigation", { name: "API", exact: true });

test("AC1 + AC2: the picker lists the API under its category with its version; its overview shows the description, base URLs, authentication and a folding tree", async ({ page }) => {
  await signIn(page);
  await page.goto(`/w/${WS}/api`);
  // SCR-APIREF-PICKER
  await expect(page.getByRole("heading", { level: 1, name: "API Reference" })).toBeVisible();
  const group = page.getByRole("region", { name: "Commerce" });
  await expect(group.getByRole("listitem").filter({ hasText: "Shop API" })).toContainText("2.1.0");
  await group.getByRole("link", { name: "Shop API" }).click();

  // SCR-APIREF-OVERVIEW
  await expect(page).toHaveURL(new RegExp(`/w/${WS}/c/${COL}/api$`));
  await expect(page.getByRole("heading", { level: 1, name: "Shop API" })).toBeVisible();
  await expect(page.getByText("Carts and orders for the e2e shop.")).toBeVisible();
  await expect(page.getByText("https://api.shop.test")).toBeVisible();
  await expect(page.getByRole("table", { name: "Authentication" })).toContainText("X-Api-Key");
  await expect(page.getByRole("table", { name: "Errors" })).toContainText("401");

  const tree = treeOf(page);
  await expect(tree.getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
  await expect(tree.getByRole("link", { name: "Authentication" })).toBeVisible();
  await expect(tree.getByRole("link", { name: "Errors" })).toBeVisible();
  const commerce = tree.getByRole("button", { name: /^Commerce/ });
  await expect(commerce).toHaveAttribute("aria-expanded", "true");
  await expect(commerce).toContainText("3");
  const carts = tree.getByRole("button", { name: /^Carts/ });
  await expect(carts).toContainText("2");
  await expect(carts).toHaveAttribute("aria-expanded", "false");
  await expect(tree.getByRole("link", { name: "POST Create a cart" })).toHaveCount(0);
  await carts.click();
  await expect(carts).toHaveAttribute("aria-expanded", "true");
  await expect(tree.getByRole("link", { name: "POST Create a cart" })).toBeVisible();
  await commerce.click();
  await expect(commerce).toHaveAttribute("aria-expanded", "false");
  await expect(carts).toHaveCount(0);
});

test("AC3-AC6 + AC5: an endpoint page shows its parameters, body and responses, the code panel and the sync time; Run opens it in the hub's Beepost", async ({ page }) => {
  await signIn(page);
  await page.goto(`/w/${WS}/c/${COL}/api`);
  await treeOf(page).getByRole("button", { name: /^Carts/ }).click();
  await treeOf(page).getByRole("link", { name: "POST Create a cart" }).click();

  // SCR-APIREF-ENDPOINT
  await expect(page).toHaveURL(new RegExp(`/w/${WS}/c/${COL}/api/POST/v1/carts$`));
  await expect(page.getByRole("heading", { level: 1, name: "Create a cart" })).toBeVisible();
  await expect(page.locator(".endpoint-line .mb")).toHaveText("POST");
  await expect(page.locator(".endpoint-line .ep-path")).toHaveText("/v1/carts");
  const body = page.getByRole("region", { name: "Request body" });
  await expect(body.locator(".field-head").filter({ hasText: "currency" })).toContainText("required");
  const created = page.getByRole("region", { name: "Response 201" });
  // $ref Cart expanded; its items' array of Item opens on demand
  await expect(created).toContainText("array of Item");
  await created.getByRole("button", { name: "Show child attributes" }).click();
  await expect(created.locator(".field-head").filter({ hasText: "sku" })).toContainText("required");
  // An endpoint has no outline: its code samples sit beside it.
  await expect(page.getByRole("navigation", { name: "On this page" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Code samples" })).toBeVisible();
  await expect(page.getByRole("tabpanel", { name: "cURL" })).toContainText("{{baseUrl}}/v1/carts");
  await expect(page.getByRole("region", { name: "Code samples" }).getByRole("button", { name: "Copy cURL" })).toBeVisible();
  await expect(page.getByText(/^Synced /)).toBeVisible();
  await expect(page.getByRole("link", { name: "Download OpenAPI" })).toHaveAttribute("href", `/api/workspaces/${WS}/collections/${COL}/apiref/openapi`);

  // AC5: Run opens the endpoint's request in SCR-BEEPOST-TOOL, the hub's Beepost on the web.
  await page.locator(".ep-go").click();
  await expect(page).toHaveURL(new RegExp(`/w/${WS}/c/${COL}/beepost/.+`));
  await expect(page.getByRole("region", { name: "Request" })).toBeVisible();
});
