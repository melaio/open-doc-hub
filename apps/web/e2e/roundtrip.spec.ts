// US-H1.8/AC4 — the Melaio round-trip on a running hub: import a notebook made in Melaio, edit its request as Melaio
// does and save it (API-NOTEBOOK-SAVE; the hub is a docs site with no notebook page since 2026-12-13), run it with
// `beepost run` as a CI job does, export it, and check that every byte outside the edited cell is the Melaio file's and
// that Melaio's reader (packages/format, golden-tested against Melaio) opens it.
// In CI it runs against the compose stack (E2E_HUB_URL) with the image's own CLI (E2E_BEEPOST); locally against the hub
// playwright.config.ts starts, with apps/cli.
import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { editBeepostData, readNotebook } from "@beepost-hub/format";
import { expect, test } from "@playwright/test";
import { ADMIN, HUB_ORIGIN, MOCK_ORIGIN } from "./env";

const WS = "roundtrip";
const COL = "ci";
const FILE = "example-get.json";
/** The request notebook as Melaio wrote it (US-H1.1's fixture): `GET {{baseUrl}}/get?who=melaio`, tests on `args.who`. */
const MELAIO = resolve("../../packages/format/test/fixtures", FILE);
const EDITED_URL = "{{baseUrl}}/anything";
/** The env: baseUrl is the mock API, which echoes the query as `args` (like httpbin). */
const ENV_FILE = "mock.json";
const ENV_TEXT = JSON.stringify({
  format: "melaio.notebook",
  version: 1,
  kind: "env",
  name: "Mock",
  cells: [{ kind: "beepost", variant: "env", data: { vars: [{ key: "baseUrl", value: MOCK_ORIGIN }], profiles: [] } }],
}, null, 2) + "\n";

/** Where the beepost cell's `"data": {…}` object is in a notebook's text: [start, end). */
function dataSpan(text: string): { start: number; end: number } {
  const key = text.search(/"data"\s*:/);
  if (key < 0) throw new Error("no beepost data in the notebook");
  const start = text.indexOf("{", key);
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return { start, end: i + 1 };
  }
  throw new Error("the beepost data object doesn't close");
}

/** beepost: E2E_BEEPOST (e.g. the image's, `docker compose exec -T -e BEEPOST_TOKEN hub beepost`), else apps/cli's. */
function beepost(args: string[], token: string): Promise<{ code: number; out: string }> {
  const custom = process.env.E2E_BEEPOST?.trim();
  const [cmd, ...pre] = custom ? custom.split(/\s+/) : [process.execPath, resolve("../cli/bin/beepost.js")];
  return new Promise((done) => {
    execFile(cmd!, [...pre, ...args], { env: { ...process.env, BEEPOST_TOKEN: token }, timeout: 90_000 }, (err, stdout, stderr) => {
      const code = err ? (typeof err.code === "number" ? err.code : 2) : 0;
      done({ code, out: `${stdout}${stderr}` });
    });
  });
}

test("AC4: import from Melaio, edit and save, beepost run, export: every byte outside the edited cell unchanged", async ({ page }) => {
  test.setTimeout(120_000);
  const melaio = await readFile(MELAIO, "utf8");

  await page.goto("/login");
  await page.getByLabel("Email").fill(ADMIN.email);
  await page.getByLabel("Password").fill(ADMIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Workspaces" })).toBeVisible();
  await page.getByLabel("New workspace name").fill(WS);
  await page.getByRole("button", { name: "New workspace" }).click();
  await expect(page.getByRole("list", { name: "Workspaces" }).getByText(WS, { exact: true })).toBeVisible();
  const me = await page.request.get("/api/auth/me");
  const { csrfToken } = (await me.json()) as { csrfToken: string };
  const csrf = { "x-csrf-token": csrfToken };
  const json = { ...csrf, "content-type": "application/json" };
  const cols = `/api/workspaces/${WS}/collections`;
  const created = await page.request.post(cols, { headers: csrf, data: { name: COL } });
  expect(created.ok(), await created.text()).toBe(true);

  // 1. import the Melaio notebook, its bytes as they are, and the env (API-NOTEBOOK-IMPORT)
  for (const [file, text] of [[FILE, melaio], [ENV_FILE, ENV_TEXT]] as const) {
    const imported = await page.request.post(`${cols}/${COL}/notebooks?file=${encodeURIComponent(file)}`, { headers: json, data: text });
    expect(imported.status(), await imported.text()).toBe(201);
  }

  // 2. edit its request as Melaio does (only the beepost cell's data) and save it on its version (API-NOTEBOOK-SAVE)
  const got = await page.request.get(`${cols}/${COL}/notebooks/${FILE}`);
  expect(got.ok(), await got.text()).toBe(true);
  const edited = editBeepostData(melaio, (data) => ({ ...data, url: EDITED_URL }));
  const saved = await page.request.put(`${cols}/${COL}/notebooks/${FILE}`, { headers: { ...json, "if-match": got.headers()["etag"] ?? "" }, data: edited });
  expect(saved.ok(), await saved.text()).toBe(true);

  // 3. beepost run, as a CI job: an API token of the workspace (API-TOKEN-CREATE), the notebook on the hub, the env
  const minted = await page.request.post("/api/tokens", { headers: csrf, data: { name: "ci", workspace: WS, role: "viewer" } });
  expect(minted.status(), await minted.text()).toBe(201);
  const { token } = (await minted.json()) as { token: string };
  const run = await beepost(["run", `${WS}/${COL}/${FILE}`, "--hub", HUB_ORIGIN, "--env", ENV_FILE], token);
  expect(run.code, run.out).toBe(0);
  expect(run.out).toContain("✓ status is 200");
  expect(run.out).toContain("✓ it echoes the query");

  // 4. export: the file's exact bytes (API-NOTEBOOK-EXPORT)
  const exportedRes = await page.request.get(`${cols}/${COL}/export/${FILE}`);
  expect(exportedRes.ok(), await exportedRes.text()).toBe(true);
  const exported = await exportedRes.text();
  if (process.env.E2E_EXPORT_TO) await writeFile(process.env.E2E_EXPORT_TO, exported);

  // 5. every byte before and after the beepost cell's data is the Melaio file's; inside it, the new URL; Melaio opens it
  const was = dataSpan(melaio);
  const now = dataSpan(exported);
  expect(exported).not.toBe(melaio);
  expect(exported.slice(0, now.start)).toBe(melaio.slice(0, was.start));
  expect(exported.slice(now.end)).toBe(melaio.slice(was.end));
  expect(JSON.parse(exported.slice(now.start, now.end))).toMatchObject({ ...JSON.parse(melaio.slice(was.start, was.end)), url: EDITED_URL });
  const nb = readNotebook(JSON.parse(exported));
  expect(nb.cells.find((c) => c.kind === "beepost")?.data).toMatchObject({ url: EDITED_URL });
});
