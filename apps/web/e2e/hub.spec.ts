// US-H1.6 end to end (AC1, AC8) against the hub Playwright starts (playwright.config.ts), plus the docs-site rules of
// 2026-12-13: a member lands on the docs, editors reach a small Manage area, and no page shows a Beepost notebook or run
// (AC2-AC7 retired). The tests run in order and build on each other: workspaces, users and members first.
import { expect, test, type Page } from "@playwright/test";
import { ADMIN } from "./env";

test.describe.configure({ mode: "serial" });

interface Who { email: string; password: string; name?: string }
const VIEWER: Who = { email: "viewer@hub.test", password: "viewer-password-1", name: "Vera Viewer" };
const EDITOR: Who = { email: "editor@hub.test", password: "editor-password-1", name: "Eddie Editor" };
const TEMP: Who = { email: "temp@hub.test", password: "temp-password-1", name: "Temp User" };
const COLLECTION = "/w/payments/c/checkout";

async function signIn(page: Page, who: Who) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(who.email);
  await page.getByLabel("Password").fill(who.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  // An admin stays on SCR-WORKSPACE-LIST; a member of a single workspace goes straight to its docs.
  await expect(page).not.toHaveURL(/\/login$/);
}

test("AC1: SCR-AUTH-LOGIN refuses a wrong password and signs the admin in", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel("Email").fill(ADMIN.email);
  await page.getByLabel("Password").fill("not-the-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await signIn(page, ADMIN);
  for (const name of ["payments", "other"]) {
    await page.getByLabel("New workspace name").fill(name);
    await page.getByRole("button", { name: "New workspace" }).click();
    await expect(page.getByRole("list", { name: "Workspaces" }).getByText(name, { exact: true })).toBeVisible();
  }
});

/** The user's row, by its exact email: another email can end with it (apiref-viewer@hub.test). */
const userRow = (page: Page, email: string) =>
  page.getByRole("table", { name: "Users" }).getByRole("row").filter({ has: page.getByRole("cell", { name: email, exact: true }) });

test("AC8: SCR-ADMIN-USERS adds users; a disabled user can't sign in", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.getByRole("link", { name: "Admin · Users" }).click();
  await expect(page.getByRole("heading", { name: "Users" })).toBeVisible();
  for (const who of [VIEWER, EDITOR, TEMP]) {
    await page.getByLabel("New user email").fill(who.email);
    await page.getByLabel("New user name").fill(who.name!);
    await page.getByLabel("New user password").fill(who.password);
    await page.getByRole("button", { name: "+ Add user" }).click();
    // The form is cleared once the user is added: filling it for the next one before that would lose what is typed.
    await expect(page.getByText(`Added ${who.email}`, { exact: true })).toBeVisible();
    await expect(userRow(page, who.email)).toBeVisible();
  }
  const temp = userRow(page, TEMP.email);
  await temp.getByRole("button", { name: "Disable" }).click();
  await expect(temp.getByText("disabled", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.getByLabel("Email").fill(TEMP.email);
  await page.getByLabel("Password").fill(TEMP.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});

test("AC8: SCR-WORKSPACE-MEMBERS adds members, changes a role and removes one", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/w/payments/members");
  const members = page.getByRole("table", { name: "Members" });
  for (const [who, role] of [[VIEWER, "viewer"], [EDITOR, "viewer"], [TEMP, "viewer"]] as const) {
    await page.getByLabel("Member email").fill(who.email);
    await page.getByLabel("New member role").selectOption(role);
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(members.getByRole("row").filter({ hasText: who.email })).toBeVisible();
  }
  await page.getByLabel(`Role of ${EDITOR.email}`).selectOption("editor");
  await expect(page.getByLabel(`Role of ${EDITOR.email}`)).toHaveValue("editor");
  await members.getByRole("row").filter({ hasText: TEMP.email }).getByRole("button", { name: "Remove" }).click();
  await expect(members.getByRole("row").filter({ hasText: TEMP.email })).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel(`Role of ${EDITOR.email}`)).toHaveValue("editor");
  await expect(page.getByLabel(`Role of ${VIEWER.email}`)).toHaveValue("viewer");
});

test("AC1: a member of a single workspace lands on its docs and never sees another workspace", async ({ page }) => {
  await signIn(page, VIEWER);
  await expect(page).toHaveURL(/\/w\/payments\/guides/);
  await expect(page.getByRole("navigation", { name: "Docs" })).toBeVisible();
  await page.goto("/");
  await expect(page).toHaveURL(/\/w\/payments\/guides/);
  await expect(page.getByText("other", { exact: true })).toHaveCount(0);
});

test("Manage: an editor adds an API source and opens its OpenAPI import", async ({ page }) => {
  await signIn(page, EDITOR);
  await page.getByRole("link", { name: "Manage" }).click();
  // US-H7.8: Manage opens SCR-MANAGE-SHELL on Overview; API sources are in its Sources section.
  await expect(page).toHaveURL(/\/w\/payments\/manage\/overview$/);
  await page.getByRole("navigation", { name: "Manage" }).getByRole("link", { name: "Sources" }).click();
  await page.getByLabel("New API source name").fill("checkout");
  await page.getByTitle("Create the API source").click();
  await page.getByRole("main").getByRole("link", { name: "checkout", exact: true }).click();
  await expect(page).toHaveURL(/\/w\/payments\/c\/checkout\/openapi$/);
  await expect(page.getByRole("heading", { name: "Import OpenAPI into checkout" })).toBeVisible();
});

test("the hub shows no Beepost page: old collection, notebook and run links open the API Reference; a viewer has Manage too (US-H7.1/AC5)", async ({ page }) => {
  await signIn(page, VIEWER);
  await expect(page.getByRole("navigation", { name: "Docs" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Manage" })).toBeVisible();
  for (const old of [COLLECTION, `${COLLECTION}/n/create-cart.json`, `${COLLECTION}/run/create-cart.json`]) {
    await page.goto(old);
    await expect(page).toHaveURL(/\/w\/payments\/c\/checkout\/api$/);
  }
});
