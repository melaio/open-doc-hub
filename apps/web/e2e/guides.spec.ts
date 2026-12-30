// US-H2.1 end to end (AC2, AC3, AC4) against the hub Playwright starts (playwright.config.ts): the admin writes guides
// through API-GUIDE-SAVE, then opens SCR-GUIDE-DETAIL: the tabs, the tree, the page and the outline; scrolling moves the
// highlighted outline item and the reading progress while the outline stays in view; a URL's anchor opens at its heading.
import { expect, request, test, type Page } from "@playwright/test";
import { ADMIN, HUB_ORIGIN } from "./env";

const WS = "handbook";
const PAGE = `/w/${WS}/guides/getting-started/install`;
const para = (n: number) => Array.from({ length: n }, (_, i) => `Paragraph ${i + 1}: ${"filler text that makes the page long enough to scroll. ".repeat(8)}`).join("\n\n");
const INSTALL = `---\ntitle: Install the SDK\norder: 2\n---\nInstall the latest SDK and send your first request.\n\n## Requirements\n\n${para(4)}\n\n## Install\n\n${para(2)}\n\n### With npm\n\n${para(3)}\n\n### With pnpm\n\n${para(3)}\n\n## Test your installation\n\n${para(4)}\n\n## Next steps\n\n${para(8)}\n`;
const GUIDES: Record<string, string> = {
  "getting-started/_group": "---\ntitle: Getting started\norder: 1\n---\n",
  "getting-started/overview": "---\ntitle: Overview\norder: 1\n---\nWhat the SDK does.\n",
  "getting-started/install": INSTALL,
  "upgrade/go": "---\ntitle: Go v4\n---\nUpgrade to Go v4.\n",
};

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  const api = await request.newContext({ baseURL: HUB_ORIGIN });
  const login = await api.post("/api/auth/login", { data: ADMIN });
  expect(login.status(), await login.text()).toBe(200);
  const csrf = { "x-csrf-token": (await login.json()).csrfToken as string };
  const ws = await api.post("/api/workspaces", { headers: csrf, data: { name: WS } });
  expect([201, 409]).toContain(ws.status());
  for (const [path, text] of Object.entries(GUIDES)) {
    const url = `/api/workspaces/${WS}/guides/${path}`;
    const got = await api.get(url);
    const version: Record<string, string> = got.ok() ? { "if-match": got.headers().etag! } : { "if-none-match": "*" };
    const put = await api.put(url, { headers: { ...csrf, "content-type": "text/markdown", ...version }, data: text });
    expect(put.ok(), await put.text()).toBeTruthy();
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

const outlineOf = (page: Page) => page.getByRole("navigation", { name: "On this page" });
const progressOf = async (page: Page) => Number(await outlineOf(page).getByRole("progressbar").getAttribute("aria-valuenow"));

test("AC2: SCR-GUIDE-DETAIL shows the tabs, the tree with the page highlighted and its groups unfolded, the page and the outline", async ({ page }) => {
  await signIn(page);
  await page.goto(PAGE);
  const tabs = page.getByRole("navigation", { name: "Docs" }).getByRole("link");
  await expect(tabs).toHaveText(["Guides", "API Reference"]);
  await expect(tabs.first()).toHaveAttribute("aria-current", "page");
  const tree = page.getByRole("navigation", { name: "Guides", exact: true });
  await expect(tree.getByRole("link", { name: "Install the SDK" })).toHaveAttribute("aria-current", "page");
  await expect(tree.getByRole("button", { name: "Getting started", exact: true })).toHaveAttribute("aria-expanded", "true");
  await expect(tree.getByRole("button", { name: "Upgrade", exact: true })).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("heading", { level: 1, name: "Install the SDK" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Requirements" })).toBeVisible();
  await expect(outlineOf(page).getByRole("link")).toHaveText(["Requirements", "Install", "With npm", "With pnpm", "Test your installation", "Next steps"]);
});

test("AC3: scrolling highlights the heading being read and fills the progress bar; the outline stays in view", async ({ page }) => {
  await signIn(page);
  await page.goto(PAGE);
  const outline = outlineOf(page);
  await expect(outline.getByRole("link", { name: "Requirements" })).toHaveAttribute("aria-current", "location");
  const before = await progressOf(page);
  await page.locator("#test-your-installation").evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 60));
  await expect(outline.getByRole("link", { name: "Test your installation" })).toHaveAttribute("aria-current", "location");
  await expect(outline.getByRole("link", { name: "Requirements" })).not.toHaveAttribute("aria-current", "location");
  expect(await progressOf(page)).toBeGreaterThan(before);
  // Sticky: after scrolling the outline is still at the top of the window, under the top bar.
  await expect(outline).toBeInViewport();
  const box = await outline.boundingBox();
  const bar = await page.locator(".portal-top").boundingBox();
  const barBottom = bar!.y + bar!.height;
  expect(box!.y).toBeGreaterThanOrEqual(barBottom);
  expect(box!.y).toBeLessThan(barBottom + 60);
  await outline.getByRole("button", { name: "Back to top" }).click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await expect(outline.getByRole("link", { name: "Requirements" })).toHaveAttribute("aria-current", "location");
});

test("AC4: a URL with an anchor opens the page at that heading", async ({ page }) => {
  await signIn(page);
  await page.goto(`${PAGE}#install-with-npm`);
  await expect(page.locator("h3#install-with-npm")).toBeInViewport();
  await expect(page.locator("h2#requirements")).not.toBeInViewport();
  await expect(outlineOf(page).getByRole("link", { name: "With npm" })).toHaveAttribute("aria-current", "location");
});
