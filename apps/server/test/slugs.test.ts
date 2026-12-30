// US-H5.5 — site and page slugs with redirects: a workspace's site slug (AC1), page, folder and API slugs unique among
// their siblings with defaults from their names (AC2), one-hop 301s from every old URL (AC3), the sitemap and the
// canonical link (AC4). Renaming a workspace keeps its site (implementation note).
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { urlSlug } from "@beepost-hub/format";
import type { GuideNode } from "../src/storage/guides";
import { guideUrls } from "../src/storage/slugs";
import { collection, startHub, type Hub, type Send, type StartOptions } from "./hub";

const op = (path: string, method: string, extra: string[]) => [
  `  ${path}:`, `    ${method}:`, ...extra.map((l) => `      ${l}`), "      responses:", '        "200":', "          description: OK",
];
const BILLING = [
  "openapi: 3.0.3", "info:", "  title: Billing", '  version: "1"', "tags:", "  - name: Invoices", "  - name: Refunds", "paths:",
  ...op("/invoices", "get", ["operationId: listInvoices", "tags: [Invoices]"]),
  ...op("/refunds", "post", ["operationId: createRefund", "tags: [Refunds]"]),
  "",
].join("\n");
const BASE = "https://docs.test";

let hub: Hub;
afterEach(() => hub?.close());

const admin: Send = (o) => hub.app.inject(o);
const anon: Send = (o) => hub.raw(o);

async function guide(path: string): Promise<void> {
  const res = await admin({ method: "PUT", url: `/api/workspaces/acme/guides/${path}`, headers: { "content-type": "text/markdown", "if-none-match": "*" }, payload: `---\ntitle: ${path}\n---\nHello\n` });
  expect(res.statusCode, res.body).toBe(201);
}
const share = async (target: Record<string, string>, audience: string) => {
  const res = await admin({ method: "PUT", url: "/api/workspaces/acme/audience", payload: { ...target, audience } });
  expect(res.statusCode, res.body).toBe(200);
};

/** Workspace acme: folder start public but start/secret; API billing public but POST /refunds. */
async function setup(opts: StartOptions = {}): Promise<void> {
  hub = await startHub(undefined, { publicDocs: true, publicUrl: BASE, ...opts });
  await collection(hub.app, "acme", "c");
  for (const p of ["start/quick", "start/other", "start/secret"]) await guide(p);
  expect((await admin({ method: "POST", url: "/api/workspaces/acme/collections", payload: { name: "billing" } })).statusCode).toBe(201);
  const doc = await admin({ method: "POST", url: "/api/workspaces/acme/collections/billing/openapi/apply", payload: { text: BILLING } });
  expect(doc.statusCode, doc.body).toBe(200);
  await share({ folder: "start" }, "public");
  await share({ page: "start/secret" }, "members");
  await share({ api: "billing" }, "public");
  await share({ api: "billing", endpoint: "POST /refunds" }, "members");
}

const site = (payload: unknown, ws = "acme") => admin({ method: "PUT", url: `/api/workspaces/${ws}/site`, payload: payload as Record<string, unknown> });
async function slug(payload: Record<string, unknown>, status = 200) {
  const res = await admin({ method: "PUT", url: "/api/workspaces/acme/slug", payload });
  expect(res.statusCode, `${JSON.stringify(payload)}: ${res.body}`).toBe(status);
  return res;
}
const page = (s: string, path: string) => anon({ method: "GET", url: `/api/public/${s}/page?path=${encodeURIComponent(path)}` });
const get = (url: string) => anon({ method: "GET", url });

describe("US-H5.5 slugs and redirects", () => {
  it("AC1: API-SITE-SLUG-SET sets the site slug; reserved and taken slugs answer 409, bad ones 400", async () => {
    await setup();
    const before = await admin({ method: "GET", url: "/api/workspaces/acme/site" });
    expect(before.statusCode, before.body).toBe(200);
    expect(before.headers["x-api-id"]).toBe("API-SITE-SLUG-GET");
    expect(before.json()).toMatchObject({ slug: "acme", own: false, url: `${BASE}/acme`, publicDocs: true, canSet: true });

    const set = await site({ slug: "acme-docs" });
    expect(set.statusCode, set.body).toBe(200);
    expect(set.headers["x-api-id"]).toBe("API-SITE-SLUG-SET");
    expect(set.json()).toMatchObject({ slug: "acme-docs", own: true, url: `${BASE}/acme-docs` });
    expect((await page("acme-docs", "start/quick")).statusCode).toBe(200);

    for (const s of ["api", "w", "admin", "assets", "login", "health", "llms.txt", "sitemap.xml"]) expect((await site({ slug: s })).statusCode, s).toBe(409);
    for (const s of ["ab", "Acme", "-acme", "acme-", "a".repeat(41), "ac me", 7]) expect((await site({ slug: s })).statusCode, String(s)).toBe(400);

    await collection(hub.app, "beta", "c");
    expect((await site({ slug: "acme-docs" }, "beta")).statusCode).toBe(409); // acme's own slug
    expect((await site({ slug: "beta" })).statusCode).toBe(409); // beta's name serves as its site

    const cleared = await site({ slug: null });
    expect(cleared.json()).toMatchObject({ slug: "acme", own: false });
    expect((await get("/api/public/acme-docs")).headers.location).toBe("/api/public/acme");
  });

  it("AC2: API-PAGE-SLUG-SET sets a page's, folder's or API's slug, unique among its siblings", async () => {
    await setup();
    const set = await slug({ page: "start/quick", slug: "quickstart" });
    expect(set.headers["x-api-id"]).toBe("API-PAGE-SLUG-SET");
    expect(set.json()).toEqual({ target: { type: "page", path: "start/quick" }, slug: { slug: "quickstart", own: true }, url: `${BASE}/acme/start/quickstart` });
    await slug({ page: "start/other", slug: "quickstart" }, 409);
    await slug({ page: "start/other", slug: "secret" }, 409); // start/secret's, from its name (private pages count)
    await slug({ folder: "start", slug: "api" }, 409); // the API Reference's path in a site
    await slug({ page: "start/quick", slug: "Quick Start" }, 400);
    await slug({ page: "start/quick", api: "billing", slug: "x" }, 400);
    await slug({ page: "start/nope", slug: "nope" }, 404);

    const api = await slug({ api: "billing", slug: "payments" });
    expect(api.json()).toMatchObject({ slug: { slug: "payments", own: true }, url: `${BASE}/acme/api/payments` });
    await slug({ api: "c", slug: "payments" }, 409);

    const tree = (await get("/api/public/acme")).json();
    expect(tree.pages).toEqual({ "start/quick": "/acme/start/quickstart", "start/other": "/acme/start/other" });
    expect(tree.apis).toEqual([expect.objectContaining({ collection: "billing", slug: "payments", url: "/acme/api/payments" })]);
    expect((await page("acme", "start/quickstart")).json()).toMatchObject({ kind: "guide", path: "start/quick", url: "/acme/start/quickstart" });

    // AC5: SCR-AUDIENCE-DIALOG reads the slug and the public URL with the audience.
    const view = await admin({ method: "GET", url: "/api/workspaces/acme/audience?page=start%2Fquick" });
    expect(view.json()).toMatchObject({ slug: { slug: "quickstart", own: true }, url: `${BASE}/acme/start/quickstart` });
    expect((await admin({ method: "GET", url: "/api/workspaces/acme/audience?folder=start" })).json()).toMatchObject({ slug: { slug: "start", own: false }, url: null });

    // Cleared: back to the file's name.
    expect((await slug({ page: "start/quick", slug: null })).json().slug).toEqual({ slug: "quick", own: false });
  });

  it("AC2: without its own slug a page or folder has the tree's (ODF), -2 on a clash, never api at the top", () => {
    expect(urlSlug("Getting_Started v2")).toBe("getting-started-v2");
    expect(urlSlug("Đi đâu")).toBe("di-dau");
    const tree: GuideNode[] = [
      { kind: "group", path: "api", slug: "api", title: "API", children: [{ kind: "page", path: "api/keys", slug: "keys", title: "Keys" }] },
      {
        kind: "group", path: "Getting_Started", slug: "getting-started", title: "Getting started",
        children: [{ kind: "page", path: "Getting_Started/a.b", slug: "a-b", title: "A" }, { kind: "page", path: "Getting_Started/a_b", slug: "a-b-2", title: "B" }],
      },
    ];
    expect(Object.fromEntries(guideUrls(tree, new Map()).pages)).toEqual({
      "api/keys": "api-2/keys", "Getting_Started/a.b": "getting-started/a-b", "Getting_Started/a_b": "getting-started/a-b-2",
    });
    // An own slug claims first: the other page keeps its name's.
    expect(guideUrls(tree, new Map([["Getting_Started/a_b", "a-b"]])).pages.get("Getting_Started/a.b")).toBe("getting-started/a-b-2");
  });

  it("AC3: an old page URL answers 301 to the current one in one hop; an old URL a page takes again stops redirecting", async () => {
    await setup();
    await slug({ page: "start/quick", slug: "quickstart" });
    const old = await page("acme", "start/quick");
    expect(old.statusCode).toBe(301);
    expect(old.headers.location).toBe("/api/public/acme/page?path=start%2Fquickstart");
    const md = await get("/acme/start/quick.md");
    expect(md.statusCode).toBe(301);
    expect(md.headers.location).toBe("/acme/start/quickstart.md");

    await slug({ page: "start/quick", slug: "intro" });
    for (const was of ["start/quick", "start/quickstart"]) expect((await page("acme", was)).headers.location, was).toBe("/api/public/acme/page?path=start%2Fintro");

    // start/other takes start/quick: it answers, without a redirect.
    await slug({ page: "start/other", slug: "quick" });
    const taken = await page("acme", "start/quick");
    expect(taken.statusCode, taken.body).toBe(200);
    expect(taken.json().path).toBe("start/other");
    expect((await page("acme", "start/other")).headers.location).toBe("/api/public/acme/page?path=start%2Fquick");

    // A folder's slug moves every page in it.
    await slug({ folder: "start", slug: "begin" });
    expect((await page("acme", "start/intro")).headers.location).toBe("/api/public/acme/page?path=begin%2Fintro");
    expect((await page("acme", "start/quickstart")).headers.location).toBe("/api/public/acme/page?path=begin%2Fintro");
    expect((await page("acme", "start/quick")).headers.location).toBe("/api/public/acme/page?path=begin%2Fquick");
    // An old URL of a private page answers the 404 of a missing one, never its new URL.
    const secret = await page("acme", "start/secret");
    expect(secret.statusCode).toBe(404);
    expect(secret.json()).toEqual({ error: "no guide start/secret" });

    // A moved page keeps its own slug and URL; the redirects to it follow.
    const mv = await admin({ method: "POST", url: "/api/workspaces/acme/guides/move", payload: { from: "start/quick", to: "start/first" } });
    expect(mv.statusCode, mv.body).toBe(200);
    expect((await page("acme", "begin/intro")).json().path).toBe("start/first");
    expect((await page("acme", "start/quickstart")).headers.location).toBe("/api/public/acme/page?path=begin%2Fintro");
    // A page moved without its own slug: its old URL redirects.
    const mv2 = await admin({ method: "POST", url: "/api/workspaces/acme/guides/move", payload: { from: "start/secret", to: "start/later" } });
    expect(mv2.statusCode, mv2.body).toBe(200);
    await share({ page: "start/later" }, "public");
    expect((await page("acme", "begin/secret")).headers.location).toBe("/api/public/acme/page?path=begin%2Flater");
  });

  it("AC3: an API's old slug and a renamed collection's old URL redirect; a hidden endpoint stays 404", async () => {
    await setup();
    const ren = await admin({ method: "PATCH", url: "/api/workspaces/acme/collections/billing", payload: { name: "pay" } });
    expect(ren.statusCode, ren.body).toBe(200);
    expect((await page("acme", "api/billing/GET/invoices")).headers.location).toBe("/api/public/acme/page?path=api%2Fpay%2FGET%2Finvoices");
    await slug({ api: "pay", slug: "payments" });
    for (const was of ["api/billing", "api/pay"]) expect((await page("acme", was)).headers.location, was).toBe("/api/public/acme/page?path=api%2Fpayments");
    expect((await page("acme", "api/payments")).statusCode).toBe(200);
    expect((await page("acme", "api/billing/POST/refunds")).statusCode).toBe(404);
  });

  it("AC3: an old site slug answers 301 to the current site in one hop, until another site takes it", async () => {
    await setup();
    await site({ slug: "acme-docs" });
    expect((await get("/api/public/acme")).headers.location).toBe("/api/public/acme-docs");
    await site({ slug: "acme-two" });
    for (const s of ["acme", "acme-docs"]) {
      const res = await get(`/api/public/${s}`);
      expect(res.statusCode, s).toBe(301);
      expect(res.headers.location, s).toBe("/api/public/acme-two");
    }
    expect((await get("/acme-docs/llms.txt")).headers.location).toBe("/acme-two/llms.txt");
    expect((await get("/acme-docs/sitemap.xml")).headers.location).toBe("/acme-two/sitemap.xml");
    expect((await get("/acme-docs/start/quick.md")).headers.location).toBe("/acme-two/start/quick.md");
    expect((await get("/api/public/acme-docs/search?q=hello")).headers.location).toBe("/api/public/acme-two/search?q=hello");
    const hits = (await get("/api/public/acme-two/search?q=hello&scope=guides")).json();
    expect(hits.groups.flatMap((g: { hits: { url: string }[] }) => g.hits.map((h) => h.url)).sort()).toEqual(["/acme-two/start/other", "/acme-two/start/quick"]);

    await collection(hub.app, "beta", "c");
    expect((await site({ slug: "acme-docs" }, "beta")).statusCode).toBe(200);
    expect((await get("/api/public/acme-docs")).statusCode).toBe(404); // beta's now, and nothing of it is public
  });

  it("implementation note: renaming a workspace keeps its site", async () => {
    await setup();
    const ren = await admin({ method: "PATCH", url: "/api/workspaces/acme", payload: { name: "acme2" } });
    expect(ren.statusCode, ren.body).toBe(200);
    expect((await admin({ method: "GET", url: "/api/workspaces/acme2/site" })).json()).toMatchObject({ slug: "acme", own: true });
    expect((await page("acme", "start/quick")).statusCode).toBe(200);
    expect((await get("/api/public/acme2")).headers.location).toBe("/api/public/acme");
  });

  it("AC4: sitemap.xml lists each public page's canonical URL and last change; a page's head carries rel=canonical", async () => {
    const INDEX = "<!doctype html><html><head><title>Open Doc Hub</title></head><body><div id=root></div></body></html>";
    const web = await mkdtemp(join(tmpdir(), "hub-web-"));
    await writeFile(join(web, "index.html"), INDEX);
    try {
      await setup({ webDir: web });
      await slug({ page: "start/quick", slug: "quickstart" });
      const map = await get("/acme/sitemap.xml");
      expect(map.statusCode, map.body).toBe(200);
      expect(map.headers["x-api-id"]).toBe("API-PUBLIC-SITEMAP");
      expect(map.headers["content-type"]).toMatch(/application\/xml/);
      expect(map.headers["cache-control"]).toBe("public, max-age=60");
      expect(map.body).toMatch(/<loc>https:\/\/docs\.test\/acme\/start\/quickstart<\/loc><lastmod>\d{4}-\d\d-\d\dT[^<]+<\/lastmod>/);
      for (const loc of ["/acme/start/other", "/acme/api/billing", "/acme/api/billing/GET/invoices"]) expect(map.body).toContain(`<loc>${BASE}${loc}</loc>`);
      for (const hidden of ["secret", "refunds", "start/quick<"]) expect(map.body).not.toContain(hidden);

      const html = await get("/acme/start/quickstart");
      expect(html.statusCode, html.body).toBe(200);
      expect(html.body).toContain(`<link rel="canonical" href="${BASE}/acme/start/quickstart" />`);
      const old = await get("/acme/start/quick?ref=mail");
      expect(old.statusCode).toBe(301);
      expect(old.headers.location).toBe("/acme/start/quickstart?ref=mail");
    } finally {
      await rm(web, { recursive: true, force: true });
    }
  });
});
