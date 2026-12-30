// US-H5.4/AC7 end to end: SCR-PUBLIC-DOCS for a signed-out visitor (the page, its title in the HTML head, Sign in, no
// Manage, no Run, no private page in the tree) and the same page for a signed-in member. Skipped on a hub with
// HUB_PUBLIC_DOCS off.
import { expect, request, test, type Page } from "@playwright/test";
import { ADMIN, HUB_ORIGIN } from "./env";

const SITE = "pubdocs";
const BILLING = {
  openapi: "3.0.3", info: { title: "Billing", version: "1" },
  paths: { "/invoices": { get: { summary: "List invoices", responses: { "200": { description: "OK" } } } } },
};
let publicOn = false;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  const api = await request.newContext({ baseURL: HUB_ORIGIN });
  const login = await api.post("/api/auth/login", { data: ADMIN });
  expect(login.status(), await login.text()).toBe(200);
  const csrf = { "x-csrf-token": (await login.json()).csrfToken as string };
  const ws = await api.post("/api/workspaces", { headers: csrf, data: { name: SITE } });
  expect([201, 409]).toContain(ws.status());
  for (const [path, title] of [["start/quick", "Quickstart"], ["internal/plan", "Internal plan"]] as const) {
    const put = await api.put(`/api/workspaces/${SITE}/guides/${path}`, {
      headers: { ...csrf, "content-type": "text/markdown", "if-none-match": "*" }, data: `---\ntitle: ${title}\n---\nStart here with the API.\n`,
    });
    expect([201, 409]).toContain(put.status());
  }
  const share = await api.put(`/api/workspaces/${SITE}/audience`, { headers: csrf, data: { folder: "start", audience: "public" } });
  publicOn = share.status() === 200;
  const col = await api.post(`/api/workspaces/${SITE}/collections`, { headers: csrf, data: { name: "billing" } });
  expect([201, 409]).toContain(col.status());
  const doc = await api.post(`/api/workspaces/${SITE}/collections/billing/openapi/apply`, { headers: csrf, data: { text: JSON.stringify(BILLING) } });
  expect(doc.status(), await doc.text()).toBe(200);
  if (publicOn) {
    const shareApi = await api.put(`/api/workspaces/${SITE}/audience`, { headers: csrf, data: { api: "billing", audience: "public" } });
    expect(shareApi.status(), await shareApi.text()).toBe(200);
  }
  await api.dispose();
});

async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(ADMIN.email);
  await page.getByLabel("Password").fill(ADMIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Workspaces" })).toBeVisible();
}

/** An endpoint page is where a member gets Run: here it has neither Run nor Manage. */
async function endpointWithoutRun(page: Page) {
  await page.goto(`/${SITE}/api/billing/GET/invoices`);
  await expect(page.getByRole("heading", { name: "List invoices" })).toBeVisible();
  await expect(page.getByText("Run", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Manage" })).toHaveCount(0);
}

test("AC7: a signed-out visitor reads a public page with Sign in, without Manage, Run or private pages", async ({ page }) => {
  test.skip(!publicOn, "this hub runs with HUB_PUBLIC_DOCS off");
  await page.goto(`/${SITE}/start/quick`);
  await expect(page.getByRole("heading", { name: "Quickstart" })).toBeVisible();
  await expect(page).toHaveTitle(/Quickstart/);
  await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Manage" })).toHaveCount(0);
  const nav = page.getByRole("navigation", { name: "Public docs" });
  await expect(nav.getByRole("link", { name: "Quickstart" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Internal plan" })).toHaveCount(0);

  await endpointWithoutRun(page);
  await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();

  await page.goto(`/${SITE}/internal/plan`);
  await expect(page.getByText("This page doesn't exist or isn't public.")).toBeVisible();
});

test("AC7: a signed-in member opening a public URL sees the same page", async ({ page }) => {
  test.skip(!publicOn, "this hub runs with HUB_PUBLIC_DOCS off");
  await signIn(page);
  await page.goto(`/${SITE}/start/quick`);
  await expect(page.getByRole("heading", { name: "Quickstart" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Your workspaces" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Manage" })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Public docs" }).getByRole("link", { name: "Internal plan" })).toHaveCount(0);
  await endpointWithoutRun(page);
});
