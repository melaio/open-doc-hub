// US-H12.5 — a public site on its own domain: an org admin sets it (AC1), the site answers there without its slug (AC2) and
// nothing else does (AC3), the hub's own URLs of the site lead to it (AC4), and it stops at once (AC5).
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { addUser, collection, login, startHub, withSession, type Hub, type Send, type StartOptions } from "./hub";

const HUB = "hub.example.com";
const DOMAIN = "docs.example.com";
const SITE = `https://${DOMAIN}`;
const BILLING = [
  "openapi: 3.0.3", "info:", "  title: Billing", '  version: "1"', "paths:", "  /invoices:", "    get:", "      operationId: listInvoices",
  "      responses:", '        "200":', "          description: OK", "",
].join("\n");
const INDEX = '<!doctype html><html lang="en"><head><title>Open Doc Hub</title></head><body><div id="root"></div></body></html>';

let hub: Hub;
let web: string | undefined;
afterEach(async () => {
  await hub?.close();
  if (web) await rm(web, { recursive: true, force: true });
  web = undefined;
});

const admin: Send = (o) => hub.app.inject(o);
const anon: Send = (o) => hub.raw(o);
/** GET `url` on `host`. */
const on = (host: string, url: string, send: Send = anon) => send({ method: "GET", url, headers: { host } });

async function guide(path: string, ws = "acme"): Promise<void> {
  const res = await admin({
    method: "PUT", url: `/api/workspaces/${ws}/guides/${path}`, headers: { "content-type": "text/markdown", "if-none-match": "*" },
    payload: `---\ntitle: ${path}\n---\nHello\n`,
  });
  expect(res.statusCode, res.body).toBe(201);
}
async function share(target: Record<string, string>, audience: string, ws = "acme"): Promise<void> {
  const res = await admin({ method: "PUT", url: `/api/workspaces/${ws}/audience`, payload: { ...target, audience } });
  expect(res.statusCode, res.body).toBe(200);
}

/** Workspace acme: folder start public but start/secret, API billing public; a hub at HUB with a web build. */
async function setup(opts: StartOptions = {}): Promise<void> {
  web = await mkdtemp(join(tmpdir(), "hub-web-"));
  await writeFile(join(web, "index.html"), INDEX);
  await mkdir(join(web, "assets"));
  await writeFile(join(web, "assets", "index.js"), "export {};\n");
  hub = await startHub(undefined, { publicDocs: true, publicUrl: `https://${HUB}`, webDir: web, ...opts });
  await collection(hub.app, "acme", "billing");
  for (const p of ["start/quick", "start/secret"]) await guide(p);
  const doc = await admin({ method: "POST", url: "/api/workspaces/acme/collections/billing/openapi/apply", payload: { text: BILLING } });
  expect(doc.statusCode, doc.body).toBe(200);
  await share({ folder: "start" }, "public");
  await share({ page: "start/secret" }, "members");
  await share({ api: "billing" }, "public");
}

/** API-SITE-DOMAIN-SET. */
const put = (payload: Record<string, unknown>, ws = "acme", send: Send = admin, headers: Record<string, string> = {}) =>
  send({ method: "PUT", url: `/api/workspaces/${ws}/site/domain`, headers, payload });
async function setDomain(domain: string | null, ws = "acme"): Promise<void> {
  const res = await put({ domain }, ws);
  expect(res.statusCode, `API-SITE-DOMAIN-SET ${domain}: ${res.body}`).toBe(200);
}

const locs = (body: string): string[] => [...body.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]!).sort();
const hrefs = (body: string): string[] => [...body.matchAll(/<a\b[^>]*?\shref="([^"]*)"/g)].map((m) => m[1]!);
const canonical = (body: string): string | undefined => /<link rel="canonical" href="([^"]*)"/.exec(body)?.[1];
/** The URL of each alternate link in HTML or in a sitemap's entry, by its hreflang. */
const alternates = (text: string): Record<string, string> =>
  Object.fromEntries([...text.matchAll(/<(?:xhtml:)?link\b[^>]*\brel="alternate"[^>]*>/g)].map(([tag]) => [
    /\bhreflang="([^"]*)"/.exec(tag)?.[1] ?? "", /\bhref="([^"]*)"/.exec(tag)?.[1] ?? "",
  ]));

describe("US-H12.5 a site on its own domain", () => {
  it("AC1: an org admin sets, changes and removes a workspace's domain; a workspace owner can't", async () => {
    await setup();
    const view = async () => (await admin({ method: "GET", url: "/api/workspaces/acme/site" })).json();
    const set = await put({ domain: DOMAIN });
    expect(set.statusCode, set.body).toBe(200);
    expect(set.headers["x-api-id"]).toBe("API-SITE-DOMAIN-SET");
    expect(set.json()).toMatchObject({ domain: DOMAIN });
    expect(await view()).toMatchObject({ slug: "acme", domain: DOMAIN });
    expect((await on(DOMAIN, "/start/quick")).statusCode).toBe(200);

    await setDomain("help.example.com");
    expect(await view()).toMatchObject({ domain: "help.example.com" });
    expect((await on("help.example.com", "/start/quick")).statusCode).toBe(200);
    expect((await on(DOMAIN, "/start/quick")).statusCode).toBe(404);

    const olga = await addUser(hub, "olga@hub.test", "owner", "acme");
    const session = await login(anon, olga.email, olga.password);
    expect((await put({ domain: DOMAIN }, "acme", (o) => anon(withSession(session, o)))).statusCode).toBe(403);

    await setDomain(null);
    expect(await view()).toMatchObject({ slug: "acme", domain: null });
  });

  it("AC1: a bad host name answers 400; the hub's own host or another workspace's domain 409", async () => {
    await setup();
    await collection(hub.app, "beta", "c");
    await setDomain(DOMAIN);
    const bad = [
      `https://${DOMAIN}`, `${DOMAIN}/docs`, `${DOMAIN}:8443`, "docs..example.com", "-docs.example.com", "docs-.example.com", "my docs.example.com",
      "*.example.com", `${"a".repeat(64)}.example.com`, 7, undefined,
    ];
    for (const domain of bad) expect((await put({ domain }, "beta")).statusCode, String(domain)).toBe(400);
    for (const domain of [HUB, HUB.toUpperCase(), DOMAIN, DOMAIN.toUpperCase()]) expect((await put({ domain }, "beta")).statusCode, domain).toBe(409);
    // Its own domain again is no clash, and one given up is free.
    await setDomain(DOMAIN);
    await setDomain(null);
    await setDomain(DOMAIN, "beta");

    // Without HUB_PUBLIC_URL the hub's own host is the one it is asked on.
    await hub.close();
    hub = await startHub(undefined, { publicDocs: true });
    await collection(hub.app, "acme", "c");
    expect((await put({ domain: HUB }, "acme", admin, { host: HUB })).statusCode).toBe(409);
  });

  it("AC2: on that host the site, its pages, .md views, llms.txt, sitemap.xml and robots.txt answer without the site slug", async () => {
    await setup();
    await setDomain(DOMAIN);

    const home = await on(DOMAIN, "/");
    expect(home.statusCode, home.body).toBe(200);
    expect(hrefs(home.body)).toEqual(expect.arrayContaining(["/start/quick", "/api/billing"]));
    expect(hrefs(home.body).filter((h) => h.startsWith("/acme"))).toEqual([]);
    const quick = await on(DOMAIN, "/start/quick");
    expect(quick.statusCode, quick.body).toBe(200);
    expect(quick.headers["content-type"]).toMatch(/text\/html/);
    expect(quick.body).toContain("<title>start/quick");
    expect(quick.body).toContain("Hello");
    expect(hrefs(quick.body).filter((h) => h.startsWith("/acme"))).toEqual([]);
    for (const url of ["/api/billing", "/api/billing/GET/invoices"]) {
      const res = await on(DOMAIN, url);
      expect(res.statusCode, `${url}: ${res.body}`).toBe(200);
      expect(res.headers["content-type"], url).toMatch(/text\/html/);
    }
    // A host name has no case.
    expect((await on(DOMAIN.toUpperCase(), "/start/quick")).statusCode).toBe(200);
    // What the pages load.
    expect((await on(DOMAIN, "/assets/index.js")).statusCode).toBe(200);
    // A private page is the 404 of a missing one.
    for (const url of ["/start/secret", "/start/nope", "/start/secret.md"]) expect((await on(DOMAIN, url)).statusCode, url).toBe(404);

    const md = await on(DOMAIN, "/start/quick.md");
    expect(md.statusCode, md.body).toBe(200);
    expect(md.headers["content-type"]).toContain("text/markdown");
    expect(md.body).toBe("# start/quick\n\nHello\n");
    const api = await on(DOMAIN, "/api/billing.md");
    expect(api.statusCode, api.body).toBe(200);
    expect(api.body).toContain("/invoices");

    const llms = await on(DOMAIN, "/llms.txt");
    expect(llms.statusCode, llms.body).toBe(200);
    expect(llms.body).toContain("start/quick.md");
    expect(llms.body).not.toContain("secret");
    const map = await on(DOMAIN, "/sitemap.xml");
    expect(map.statusCode, map.body).toBe(200);
    expect(locs(map.body)).toEqual([`${SITE}/api/billing`, `${SITE}/api/billing/GET/invoices`, `${SITE}/start/quick`]);
    const robots = await on(DOMAIN, "/robots.txt");
    expect(robots.statusCode, robots.body).toBe(200);
    expect(robots.body).toContain(`Sitemap: ${SITE}/sitemap.xml`);
    // The site's API Reference is under /api/ here, so crawlers may read it.
    expect(robots.body).not.toMatch(/^Disallow: \/(api\/?)?$/m);
  });

  it("AC2: the host is X-Forwarded-Host from a trusted proxy only", async () => {
    const proxied = (url: string) =>
      anon({ method: "GET", url, headers: { host: "127.0.0.1:8080", "x-forwarded-host": DOMAIN, "x-forwarded-proto": "https" } });
    await setup({ trustProxy: "loopback" });
    await setDomain(DOMAIN);
    expect((await proxied("/start/quick")).statusCode).toBe(200);
    expect((await proxied("/start/quick.md")).statusCode).toBe(200);
    expect((await proxied("/login")).statusCode).toBe(404);

    await hub.close();
    await rm(web!, { recursive: true, force: true });
    await setup();
    await setDomain(DOMAIN);
    expect((await proxied("/start/quick")).statusCode).toBe(404);
    expect((await proxied("/start/quick.md")).statusCode).toBe(404);
    expect((await proxied("/login")).statusCode).toBe(200);
  });

  it("AC3: on that host the app, sign-in, /mcp and every API but the site's public ones are 404, with a session cookie too", async () => {
    await setup();
    await collection(hub.app, "beta", "c");
    await guide("open", "beta");
    await share({ page: "open" }, "public", "beta");
    await setDomain(DOMAIN);
    expect((await on(HUB, "/api/public/beta")).statusCode).toBe(200);

    const credentials = { email: "admin@hub.test", password: "admin-password" };
    for (const [who, send] of [["signed out", anon], ["org admin", admin]] as const) {
      for (const url of [
        "/login", "/setup", "/account", "/admin/users", "/trash", "/w/acme", "/w/acme/guides/start/quick", "/w/acme/guides/start/quick.md", "/healthz", "/mcp",
        "/api/auth/me", "/api/workspaces", "/api/workspaces/acme/guides", "/api/workspaces/acme/site", "/api/search?q=hello", "/api/hub/config", "/api/users",
        "/beta/open", "/beta/open.md", "/api/public/beta", "/api/public/beta/page?path=open", "/api/public/beta/llms.txt",
      ]) {
        expect((await on(DOMAIN, url, send)).statusCode, `${who}: GET ${url}`).toBe(404);
      }
      const signIn = await send({ method: "POST", url: "/api/auth/login", headers: { host: DOMAIN }, payload: credentials });
      expect(signIn.statusCode, `${who}: sign-in`).toBe(404);
      expect(signIn.headers["set-cookie"], who).toBeUndefined();
      const mcp = await send({
        method: "POST", url: "/mcp", headers: { host: DOMAIN, accept: "application/json, text/event-stream" }, payload: { jsonrpc: "2.0", id: 1, method: "ping" },
      });
      expect(mcp.statusCode, `${who}: /mcp`).toBe(404);
      expect((await put({ domain: null }, "acme", send, { host: DOMAIN })).statusCode, `${who}: API-SITE-DOMAIN-SET`).toBe(404);

      // The site's public API, with this host's URLs.
      const tree = await on(DOMAIN, "/api/public/acme", send);
      expect(tree.statusCode, tree.body).toBe(200);
      expect(tree.json().pages).toEqual({ "start/quick": "/start/quick" });
      expect(tree.json().apis).toEqual([expect.objectContaining({ collection: "billing", url: "/api/billing" })]);
      const read = await on(DOMAIN, "/api/public/acme/page?path=start/quick", send);
      expect(read.statusCode, read.body).toBe(200);
      expect(read.json().url).toBe("/start/quick");
      const found = await on(DOMAIN, "/api/public/acme/search?q=hello&scope=guides", send);
      expect(found.statusCode, found.body).toBe(200);
      expect(found.json().groups.flatMap((g: { hits: { url: string }[] }) => g.hits.map((h) => h.url))).toEqual(["/start/quick"]);
      // Not the signed-in caller's own llms.txt.
      const llms = await on(DOMAIN, "/llms.txt", send);
      expect(llms.statusCode, llms.body).toBe(200);
      expect(llms.body, who).not.toContain("secret");
    }
    // The hub's own host still has all of it.
    expect((await on(HUB, "/login")).statusCode).toBe(200);
    expect((await on(HUB, "/api/auth/me", admin)).statusCode).toBe(200);
  });

  it("AC4: the hub's URLs of the site answer 301 to the domain; canonical, hreflang, sitemap and llms.txt URLs use it", async () => {
    await setup();
    for (const lang of ["en", "vi"]) {
      await guide(`${lang}/intro`);
      await share({ folder: lang }, "public");
    }
    await setDomain(DOMAIN);
    const moved = async (from: string, to: string) => {
      const res = await on(HUB, from);
      expect(res.statusCode, `${from}: ${res.body}`).toBe(301);
      expect(new URL(String(res.headers.location)).href, from).toBe(to);
      // Kept by no cache, so a removed domain isn't opened again (AC5).
      expect(res.headers["cache-control"], from).toBe("no-store");
    };
    await moved("/acme", `${SITE}/`);
    await moved("/acme/start/quick", `${SITE}/start/quick`);
    await moved("/acme/start/quick?from=mail", `${SITE}/start/quick?from=mail`);
    await moved("/acme/start/quick.md", `${SITE}/start/quick.md`);
    await moved("/acme/api/billing/GET/invoices", `${SITE}/api/billing/GET/invoices`);
    for (const file of ["llms.txt", "sitemap.xml"]) await moved(`/acme/${file}`, `${SITE}/${file}`);
    // A private or missing page redirects nowhere.
    for (const url of ["/acme/start/secret", "/acme/start/nope", "/acme/start/secret.md"]) {
      const res = await on(HUB, url);
      expect(res.statusCode, url).toBe(404);
      expect(res.headers.location, url).toBeUndefined();
    }

    const both = { en: `${SITE}/en/intro`, vi: `${SITE}/vi/intro` };
    const intro = await on(DOMAIN, "/en/intro");
    expect(intro.statusCode, intro.body).toBe(200);
    expect(canonical(intro.body)).toBe(both.en);
    expect(alternates(intro.body)).toEqual(both);
    expect(canonical((await on(DOMAIN, "/api/billing")).body)).toBe(`${SITE}/api/billing`);
    const map = (await on(DOMAIN, "/sitemap.xml")).body;
    expect(locs(map)).toEqual([`${SITE}/api/billing`, `${SITE}/api/billing/GET/invoices`, both.en, `${SITE}/start/quick`, both.vi]);
    const entry = (map.match(/<url>[\s\S]*?<\/url>/g) ?? []).find((e) => e.includes(`<loc>${both.vi}</loc>`));
    expect(alternates(entry ?? "")).toEqual(both);
    const llms = (await on(DOMAIN, "/llms.txt")).body;
    for (const path of ["start/quick.md", "en/intro.md", "api/billing.md", "api/billing/GET/invoices.md"]) expect(llms).toContain(`(${SITE}/${path})`);
    expect(llms).not.toContain(HUB);
    // The hub's index names the site's sitemap at its domain.
    expect(locs((await on(HUB, "/sitemap.xml")).body)).toEqual([`${SITE}/sitemap.xml`]);

    // An old URL of a page leads to its new one in one hop.
    const slug = await admin({ method: "PUT", url: "/api/workspaces/acme/slug", payload: { page: "start/quick", slug: "quickstart" } });
    expect(slug.statusCode, slug.body).toBe(200);
    await moved("/acme/start/quick", `${SITE}/start/quickstart`);
    const old = await on(DOMAIN, "/start/quick");
    expect(old.statusCode, old.body).toBe(301);
    expect(new URL(String(old.headers.location), SITE).href).toBe(`${SITE}/start/quickstart`);
  });

  it("AC5: making the site private or removing the domain stops it at once; the /<site>/ URLs work again after a removal", async () => {
    await setup();
    await setDomain(DOMAIN);
    const site = ["/", "/start/quick", "/start/quick.md", "/api/billing", "/llms.txt", "/sitemap.xml", "/api/public/acme"];
    for (const url of site) expect((await on(DOMAIN, url)).statusCode, url).toBe(200);

    // Private: nothing answers there, not even the hub's app, and the hub's own URL doesn't name the domain.
    await share({ folder: "start" }, "members");
    await share({ api: "billing" }, "members");
    for (const url of [...site, "/login", "/api/workspaces"]) expect((await on(DOMAIN, url, admin)).statusCode, url).toBe(404);
    const hidden = await on(HUB, "/acme/start/quick");
    expect(hidden.statusCode).toBe(404);
    expect(hidden.headers.location).toBeUndefined();

    await share({ folder: "start" }, "public");
    expect((await on(DOMAIN, "/start/quick")).statusCode).toBe(200);
    expect((await on(HUB, "/acme/start/quick")).statusCode).toBe(301);

    await setDomain(null);
    for (const url of ["/start/quick", "/start/quick.md"]) expect((await on(DOMAIN, url)).statusCode, url).toBe(404);
    const back = await on(HUB, "/acme/start/quick");
    expect(back.statusCode, back.body).toBe(200);
    expect(canonical(back.body)).toBe(`https://${HUB}/acme/start/quick`);
    expect((await on(HUB, "/acme/start/quick.md")).statusCode).toBe(200);
    expect((await on(HUB, "/acme/llms.txt")).body).toContain(`https://${HUB}/acme/start/quick.md`);
    expect(locs((await on(HUB, "/sitemap.xml")).body)).toEqual([`https://${HUB}/acme/sitemap.xml`]);
  });
});
