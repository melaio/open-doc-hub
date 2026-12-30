// US-H2.5 end to end (AC1, AC5, AC6) keyboard first: ⌘K/Ctrl+K, / and the top-bar button open SCR-DOC-SEARCH; ↑/↓
// move, ↵ opens the guide at its heading's anchor; Esc returns focus to the button; recents, the "Did you mean" hint
// and "Search all scopes" work against the hub Playwright starts.
import { expect, request, test, type Page } from "@playwright/test";
import { ADMIN, HUB_ORIGIN } from "./env";

const WS = "searchdocs";
const PAGE = `/w/${WS}/guides/billing/refunds`;
const MOD = process.platform === "darwin" ? "Meta" : "Control";
const GUIDE = "---\ntitle: Refund policy\n---\nRefunds are issued within 5 days.\n\n## Chargebacks\n\nA chargeback reverses a payment.\n\n## Refund states\n\nPending, settled or chargeback.\n";

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  const api = await request.newContext({ baseURL: HUB_ORIGIN });
  const login = await api.post("/api/auth/login", { data: ADMIN });
  expect(login.status(), await login.text()).toBe(200);
  const csrf = { "x-csrf-token": (await login.json()).csrfToken as string };
  const ws = await api.post("/api/workspaces", { headers: csrf, data: { name: WS } });
  expect([201, 409]).toContain(ws.status());
  const put = await api.put(`/api/workspaces/${WS}/guides/billing/refunds`, {
    headers: { ...csrf, "content-type": "text/markdown", "if-none-match": "*" }, data: GUIDE,
  });
  expect([201, 409]).toContain(put.status());
  await api.dispose();
});

async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(ADMIN.email);
  await page.getByLabel("Password").fill(ADMIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Workspaces" })).toBeVisible();
}

test("AC1: ⌘K, / and the Search docs button open SCR-DOC-SEARCH; Esc returns focus", async ({ page }) => {
  await signIn(page);
  await page.goto(PAGE);
  const button = page.getByRole("button", { name: "Search docs" });
  await button.click();
  await expect(page.getByRole("dialog", { name: "Search docs" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(button).toBeFocused();
  await page.keyboard.press(`${MOD}+k`);
  await expect(page.getByRole("dialog", { name: "Search docs" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.keyboard.press("/");
  await expect(page.getByRole("dialog", { name: "Search docs" })).toBeVisible();
});

test("AC5, AC6: ↑/↓ selects, ↵ opens the anchor, recents, the spelling hint and widening the scope", async ({ page }) => {
  await signIn(page);
  await page.goto(PAGE);
  // The listener lives in the portal bar: wait for the page before the first keystroke.
  await expect(page.getByRole("heading", { name: "Refund policy" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Search docs" })).toBeVisible();
  await page.keyboard.press(`${MOD}+k`);
  const dialog = page.getByRole("dialog", { name: "Search docs" });
  await expect(dialog).toBeVisible();
  const input = page.getByRole("textbox", { name: "Search docs" });
  await input.fill("chargeback");
  await expect(dialog.getByRole("heading", { name: /Guides/ })).toBeVisible();
  const hits = dialog.locator(".search-hit");
  await expect(hits.first()).toContainText("Chargebacks");
  await expect(hits.first()).toHaveClass(/\bon\b/);
  await page.keyboard.press("ArrowDown");
  await expect(hits.nth(1)).toHaveClass(/\bon\b/);
  await page.keyboard.press("ArrowUp");
  await expect(hits.first()).toHaveClass(/\bon\b/);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#chargebacks$/);
  await expect(page.getByRole("heading", { name: "Chargebacks" })).toBeVisible();

  await expect(page.getByRole("button", { name: "Search docs" })).toBeVisible();
  await page.keyboard.press(`${MOD}+k`);
  const again = page.getByRole("dialog", { name: "Search docs" });
  await expect(again).toBeVisible();
  await expect(again.getByRole("button", { name: "chargeback", exact: true })).toBeVisible();
  const field = page.getByRole("textbox", { name: "Search docs" });
  await field.fill("chargebak");
  await expect(again.getByText(/No results for/)).toBeVisible();
  await again.getByRole("button", { name: /Did you mean/ }).click();
  await expect(again.locator(".search-hit").first()).toContainText("Chargebacks");

  await again.getByRole("button", { name: "API Reference", exact: true }).click();
  await expect(again.getByText(/No results for/)).toBeVisible();
  await again.getByRole("button", { name: "Search all scopes" }).click();
  await expect(again.locator(".search-hit").first()).toContainText("Chargebacks");
});
