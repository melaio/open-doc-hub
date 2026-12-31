// US-H5.4 — the public site: a workspace's public pages for signed-out visitors, under the workspace's name as site.
// Private and missing pages answer the same 404; every route 404 while HUB_PUBLIC_DOCS is off or the workspace is in the
// trash; responses are cached for 60 s, set no cookie and name no member; one IP is rate-limited.
// US-H12.1 — its languages: the public top folders named by a language tag, when there are two or more.
// US-H12.2 — the HTML of a public page holds its text inside #root, for readers that run no JavaScript.
// US-H12.3 — every read path follows the audience of all guides, for visitors, members and group readers.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { RateLimit } from "../src/auth/ratelimit";
import { configFromEnv } from "../src/config";
import { ADMIN, addUser, collection, login, setRole, startHub, withSession, type Hub, type Send, type StartOptions } from "./hub";

interface Node { kind: string; path: string; children?: Node[] }

const op = (path: string, method: string, extra: string[]) => [
  `  ${path}:`, `    ${method}:`, ...extra.map((l) => `      ${l}`), "      responses:", '        "200":', "          description: OK",
];
const BILLING = [
  "openapi: 3.0.3", "info:", "  title: Billing", '  version: "1"', "  description: Invoices and refunds.", "tags:", "  - name: Invoices", "  - name: Refunds", "paths:",
  ...op("/invoices", "get", ["operationId: listInvoices", "tags: [Invoices]"]),
  ...op("/refunds", "post", ["operationId: createRefund", "tags: [Refunds]"]),
  ...op("/status", "get", ["tags: [Refunds]"]),
  "",
].join("\n");

let hub: Hub;
afterEach(() => hub?.close());

const admin: Send = (o) => hub.app.inject(o);
const anon: Send = (o) => hub.raw(o);
const paths = (nodes: Node[]): string[] => nodes.flatMap((n) => [n.path, ...paths(n.children ?? [])]).sort();

async function guide(path: string, keys = `title: ${path}`): Promise<void> {
  const res = await admin({ method: "PUT", url: `/api/workspaces/acme/guides/${path}`, headers: { "content-type": "text/markdown", "if-none-match": "*" }, payload: `---\n${keys}\n---\nHello\n` });
  expect(res.statusCode, res.body).toBe(201);
}
const share = async (target: Record<string, string>, audience: string) => {
  const res = await admin({ method: "PUT", url: "/api/workspaces/acme/audience", payload: { ...target, audience } });
  expect(res.statusCode, res.body).toBe(200);
};

/** Workspace acme: folder start public but start/secret, internal/plan private; API billing public but POST /refunds. */
async function setup(opts: StartOptions = {}): Promise<void> {
  hub = await startHub(undefined, { publicDocs: true, ...opts });
  await collection(hub.app, "acme", "c");
  for (const p of ["start/quick", "start/secret", "internal/plan"]) await guide(p);
  expect((await admin({ method: "POST", url: "/api/workspaces/acme/collections", payload: { name: "billing" } })).statusCode).toBe(201);
  const doc = await admin({ method: "POST", url: "/api/workspaces/acme/collections/billing/openapi/apply", payload: { text: BILLING } });
  expect(doc.statusCode, doc.body).toBe(200);
  await share({ folder: "start" }, "public");
  await share({ page: "start/secret" }, "members");
  await share({ api: "billing" }, "public");
  await share({ api: "billing", endpoint: "POST /refunds" }, "members");
}

const page = (path: string, send: Send = anon) => send({ method: "GET", url: `/api/public/acme/page?path=${encodeURIComponent(path)}` });
const find = (q: string, scope = "all", lang?: string) =>
  anon({ method: "GET", url: `/api/public/acme/search?q=${encodeURIComponent(q)}&scope=${scope}${lang ? `&lang=${lang}` : ""}` });
const urls = (body: { groups: { hits: { url: string }[] }[] }): string[] => body.groups.flatMap((g) => g.hits.map((h) => h.url)).sort();

describe("US-H5.4 what search engines and proxies see", () => {
  it("a page's own description goes before the start of its text", async () => {
    await setup();
    const put = await admin({
      method: "PUT", url: "/api/workspaces/acme/guides/start/described", headers: { "content-type": "text/markdown", "if-none-match": "*" },
      payload: "---\ntitle: Described\ndescription: What this page is for.\n---\nThe text starts here.\n",
    });
    expect(put.statusCode, put.body).toBe(201);
    expect((await page("start/described")).json().description).toBe("What this page is for.");
  });

  it("/robots.txt and /sitemap.xml name the public sites only", async () => {
    await setup({ publicUrl: "https://docs.example.com" });
    await collection(hub.app, "hidden", "c");
    const robots = await anon({ method: "GET", url: "/robots.txt" });
    expect(robots.statusCode, robots.body).toBe(200);
    expect(robots.headers["content-type"]).toMatch(/text\/plain/);
    expect(robots.body).toContain("Allow: /api/public/\nDisallow: /api/\n");
    expect(robots.body).toContain("Sitemap: https://docs.example.com/sitemap.xml");
    const index = await anon({ method: "GET", url: "/sitemap.xml" });
    expect(index.statusCode, index.body).toBe(200);
    expect(index.body.match(/<loc>[^<]*<\/loc>/g)).toEqual(["<loc>https://docs.example.com/acme/sitemap.xml</loc>"]);
  });

  it("with nothing public, /robots.txt keeps crawlers out and /sitemap.xml is a 404", async () => {
    await setup({ publicDocs: true });
    await share({ folder: "start" }, "members");
    await share({ api: "billing" }, "members");
    expect((await anon({ method: "GET", url: "/robots.txt" })).body).toBe("User-agent: *\nDisallow: /\n");
    expect((await anon({ method: "GET", url: "/sitemap.xml" })).statusCode).toBe(404);
  });

  it("HUB_TRUST_PROXY: each visitor behind the proxy has their own rate limit; without it the header is ignored", async () => {
    const from = (ip: string) => anon({ method: "GET", url: "/api/public/nobody", headers: { "x-forwarded-for": ip } });
    hub = await startHub(undefined, { publicDocs: true, publicRateLimit: 1, trustProxy: "loopback" });
    expect((await from("198.51.100.1")).statusCode).toBe(404);
    expect((await from("198.51.100.1")).statusCode).toBe(429);
    expect((await from("198.51.100.2")).statusCode).toBe(404);
    await hub.close();
    hub = await startHub(undefined, { publicDocs: true, publicRateLimit: 1 });
    expect((await from("198.51.100.1")).statusCode).toBe(404);
    expect((await from("198.51.100.2")).statusCode).toBe(429);
  });

  it("reads HUB_TRUST_PROXY as a switch or the proxies' addresses, and refuses a number of proxies", () => {
    const read = (value?: string) => configFromEnv({ HUB_TRUST_PROXY: value }).trustProxy;
    expect([undefined, "", "off", "0"].map(read)).toEqual([false, false, false, false]);
    expect(read("on")).toBe(true);
    expect(() => read("1")).toThrow(/HUB_TRUST_PROXY must be/);
    expect(read("uniquelocal")).toBe("uniquelocal");
    expect(read("10.0.0.0/8, 127.0.0.1")).toBe("10.0.0.0/8, 127.0.0.1");
  });
});

describe("US-H5.4 public site", () => {
  it("AC1: a signed-out visitor gets the public tree and pages, without notebook or import source", async () => {
    await setup();
    const tree = await anon({ method: "GET", url: "/api/public/acme" });
    expect(tree.statusCode, tree.body).toBe(200);
    expect(tree.headers["x-api-id"]).toBe("API-PUBLIC-TREE");
    expect(paths(tree.json().guides)).toEqual(["start", "start/quick"]);
    expect(tree.json().apis).toEqual([expect.objectContaining({ collection: "billing", title: "Billing" })]);

    const g = await page("start/quick");
    expect(g.statusCode, g.body).toBe(200);
    expect(g.json()).toMatchObject({ kind: "guide", path: "start/quick", title: "start/quick", description: "Hello" });
    expect(g.json()).not.toHaveProperty("updatedBy");

    const overview = await page("api/billing");
    expect(overview.statusCode, overview.body).toBe(200);
    expect(overview.json()).toMatchObject({ kind: "api", title: "Billing", description: "Invoices and refunds.", page: { kind: "overview", endpoints: 2 } });
    expect(overview.json().api.source).toBeNull();
    const endpoint = await page("api/billing/GET/invoices");
    expect(endpoint.statusCode, endpoint.body).toBe(200);
    expect(endpoint.json().page).toMatchObject({ kind: "endpoint", method: "GET", path: "/invoices", notebook: null });
  });

  it("AC1: a public page's URL serves the web UI with its title and description in the head; a private one 404", async () => {
    const INDEX = "<!doctype html><html><head><title>Open Doc Hub</title></head><body><div id=root></div></body></html>";
    const web = await mkdtemp(join(tmpdir(), "hub-web-"));
    await writeFile(join(web, "index.html"), INDEX);
    try {
      await setup({ webDir: web });
      const quick = await anon({ method: "GET", url: "/acme/start/quick" });
      expect(quick.statusCode, quick.body).toBe(200);
      expect(quick.headers["content-type"]).toMatch(/text\/html/);
      expect(quick.headers["cache-control"]).toBe("public, max-age=60");
      expect(quick.headers["set-cookie"]).toBeUndefined();
      expect(quick.body).toContain("<title>start/quick · acme</title>");
      expect(quick.body).toContain('<meta name="description" content="Hello" />');
      const api = await anon({ method: "GET", url: "/acme/api/billing" });
      expect(api.statusCode, api.body).toBe(200);
      expect(api.body).toContain("<title>Billing · acme</title>");
      expect(api.body).toContain("Invoices and refunds.");
      for (const url of ["/acme/start/secret", "/acme/internal/plan", "/acme/api/billing/POST/refunds", "/nobody/page"]) {
        const res = await anon({ method: "GET", url });
        expect(res.statusCode, url).toBe(404);
        expect(res.body, url).toBe(INDEX);
      }
      // The app's own paths are served as before.
      expect((await anon({ method: "GET", url: "/login" })).body).toBe(INDEX);
      expect((await anon({ method: "GET", url: "/w/acme/guides/start/quick" })).body).toBe(INDEX);

      // AC2: with HUB_PUBLIC_DOCS off the same page is the 404 of a missing one.
      await hub.app.close();
      hub = await startHub(hub.dataDir, { keepDatabase: true, publicDocs: false, webDir: web });
      const off = await anon({ method: "GET", url: "/acme/start/quick" });
      expect(off.statusCode).toBe(404);
      expect(off.body).toBe(INDEX);
    } finally {
      await rm(web, { recursive: true, force: true });
    }
  });

  it("AC2: a private page answers the 404 of a missing one; with HUB_PUBLIC_DOCS off every public route answers 404", async () => {
    await setup();
    const hidden = await page("start/secret");
    expect(hidden.statusCode).toBe(404);
    expect(hidden.json()).toEqual({ error: "no guide start/secret" });
    expect((await page("start/nope")).json()).toEqual({ error: "no guide start/nope" });
    expect((await page("internal/plan")).statusCode).toBe(404);
    expect((await page("start/secret", admin)).statusCode).toBe(404); // a member's session changes nothing here
    const refund = await page("api/billing/POST/refunds");
    expect(refund.statusCode).toBe(404);
    expect(refund.json()).toEqual({ error: "Billing has no endpoint POST /refunds" });
    expect((await anon({ method: "GET", url: "/api/public/nobody" })).statusCode).toBe(404);
    expect((await anon({ method: "GET", url: "/api/public/c" })).statusCode).toBe(404);

    await hub.app.close();
    hub = await startHub(hub.dataDir, { keepDatabase: true, publicDocs: false });
    for (const url of ["/api/public/acme", "/api/public/acme/page?path=start/quick", "/api/public/acme/search?q=hello", "/acme/start/quick.md", "/acme/llms.txt"]) {
      const res = await anon({ method: "GET", url });
      expect(res.statusCode, url).toBe(404);
      expect(res.json(), url).toEqual({ error: "no public site acme" });
    }
  });

  it("a public page's links lead to public URLs, and API-PUBLIC-ASSET serves only the files a public page shows", async () => {
    await setup();
    const start = join(hub.dataDir, "acme", "guides", "start");
    const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from("a screenshot")]);
    await mkdir(join(start, "assets"), { recursive: true });
    for (const name of ["shot.png", "private.png"]) await writeFile(join(start, "assets", name), png);
    await writeFile(join(start, "quick.md"), "---\ntitle: Quick\n---\n## Set up\n\nHello\n");
    await writeFile(join(start, "secret.md"), "---\ntitle: Secret\n---\n![Private](assets/private.png)\n");
    await writeFile(join(start, "links.md"), [
      "---", "title: Links", "---",
      "[Quick](quick.md#set-up) [Secret](secret.md) [Plan](../internal/plan.md) [Nothing](nope.md)", "",
      "[Invoices](api:GET /invoices) [Refund](api:POST /refunds) [Gone](api:GET /gone)", "",
      "![Shot](assets/shot.png)", "",
    ].join("\n"));

    const shot = "/api/public/acme/asset/start/assets/shot.png?page=start%2Flinks";
    const links = await page("start/links");
    expect(links.statusCode, links.body).toBe(200);
    expect(links.json().links).toEqual({
      "quick.md#set-up": "/acme/start/quick#set-up", "assets/shot.png": shot, "api:GET /invoices": "/acme/api/billing/GET/invoices",
    });

    const image = await anon({ method: "GET", url: shot });
    expect(image.statusCode, image.body).toBe(200);
    expect(image.headers["x-api-id"]).toBe("API-PUBLIC-ASSET");
    expect(image.headers["content-type"]).toBe("image/png");
    expect(image.headers["cache-control"]).toBe("public, max-age=60");
    expect(image.headers["x-content-type-options"]).toBe("nosniff");
    expect(image.headers["set-cookie"]).toBeUndefined();
    expect(image.rawPayload.equals(png)).toBe(true);
    expect((await anon({ method: "GET", url: shot, headers: { "if-none-match": String(image.headers.etag) } })).statusCode).toBe(304);

    // A private page's image, asked through its own page and through a public one that doesn't show it.
    const asset = (name: string, from: string, send: Send = anon) => send({ method: "GET", url: `/api/public/acme/asset/start/assets/${name}?page=${from}` });
    expect((await asset("private.png", "start/secret")).statusCode).toBe(404);
    expect((await asset("private.png", "start/secret", admin)).statusCode).toBe(404);
    expect((await asset("private.png", "start/links")).statusCode).toBe(404);
    expect((await asset("shot.png", "start/nope")).statusCode).toBe(404);
    expect((await anon({ method: "GET", url: "/api/public/acme/asset/start/assets/shot.png" })).statusCode).toBe(400);
  });

  it("AC3: search, the .md views and llms.txt hold the public pages only", async () => {
    await setup();
    const found = await find("hello", "guides");
    expect(found.statusCode, found.body).toBe(200);
    const hello = found.json();
    expect(urls(hello)).toEqual(["/acme/start/quick"]);
    expect(hello.total).toBe(1);
    const billing = (await find("billing", "api")).json();
    expect(urls(billing)).toEqual(["/acme/api/billing/GET/invoices", "/acme/api/billing/GET/status"]);
    expect((await find("hello", "collections")).json().total).toBe(0);
    expect((await find("internel", "guides")).json().suggestion).not.toBe("internal");

    const md = (path: string) => anon({ method: "GET", url: `/acme/${path}.md` });
    const quick = await md("start/quick");
    expect(quick.statusCode, quick.body).toBe(200);
    expect(quick.headers["content-type"]).toContain("text/markdown");
    expect(quick.body).toBe("# start/quick\n\nHello\n");
    expect((await md("start/secret")).statusCode).toBe(404);
    const overview = await md("api/billing");
    expect(overview.statusCode, overview.body).toBe(200);
    expect(overview.body).toContain("/invoices");
    expect(overview.body).not.toContain("/refunds");
    expect((await md("api/billing/GET/invoices")).statusCode).toBe(200);
    expect((await md("api/billing/POST/refunds")).statusCode).toBe(404);

    const llms = await anon({ method: "GET", url: "/acme/llms.txt" });
    expect(llms.statusCode, llms.body).toBe(200);
    expect(llms.headers["x-api-id"]).toBe("API-PUBLIC-LLMS");
    expect(llms.body).toContain("/acme/start/quick.md");
    expect(llms.body).toContain("/acme/api/billing.md");
    expect(llms.body).toContain("/acme/api/billing/GET/invoices.md");
    for (const hidden of ["secret", "internal", "/refunds"]) expect(llms.body).not.toContain(hidden);
  });

  it("AC4: public responses are cached for a minute, set no cookie and name no env, secret or member", async () => {
    await setup();
    // A member who wrote a public page, a shared variable and a secret: none of them may show.
    const dana = { email: "dana@hub.test", password: "dana-password", name: "Dana Member" };
    const user = await admin({ method: "POST", url: "/api/users", payload: dana });
    expect(user.statusCode, user.body).toBe(201);
    await setRole(hub, dana.email, "editor", "acme");
    const session = await login(anon, dana.email, dana.password);
    const wrote = await anon(withSession(session, { method: "PUT", url: "/api/workspaces/acme/guides/start/team", headers: { "content-type": "text/markdown", "if-none-match": "*" }, payload: "---\ntitle: Team\n---\nHello\n" }));
    expect(wrote.statusCode, wrote.body).toBe(201);
    for (const [name, payload] of [["billingHost", { value: "billing.internal.test" }], ["stripeLiveKey", { value: "sk-live-1", secret: true }]] as const) {
      const set = await admin({ method: "PUT", url: `/api/workspaces/acme/env/shared/${name}`, payload });
      expect(set.statusCode, set.body).toBe(200);
    }
    const hidden = [ADMIN.email, dana.email, dana.name, "billingHost", "billing.internal.test", "stripeLiveKey", "sk-live-1"];

    const calls = [
      "/api/public/acme/page?path=start/team", "/acme/start/team.md", "/api/public/acme/page?path=api/billing", "/acme/api/billing.md",
      "/api/public/acme", "/api/public/acme/page?path=start/quick", "/api/public/acme/page?path=api/billing/GET/invoices",
      "/api/public/acme/search?q=hello", "/acme/start/quick.md", "/acme/llms.txt",
    ];
    for (const url of calls) {
      for (const send of [anon, admin]) {
        const res = await send({ method: "GET", url });
        expect(res.statusCode, `${url}: ${res.body}`).toBe(200);
        expect(res.headers["cache-control"], url).toBe("public, max-age=60");
        expect(res.headers["set-cookie"], url).toBeUndefined();
        for (const text of hidden) expect(res.body, url).not.toContain(text);
      }
    }
  });

  it("AC5: no limit by default; beyond HUB_PUBLIC_RATE_LIMIT requests a minute one IP gets 429 with Retry-After", async () => {
    for (const env of [{}, { HUB_PUBLIC_RATE_LIMIT: "" }, { HUB_PUBLIC_RATE_LIMIT: "0" }]) expect(configFromEnv(env).publicRateLimit).toBe(0);
    const none = new RateLimit(0);
    for (let i = 0; i < 1000; i++) expect(none.take("203.0.113.1")).toBe(0);
    expect(configFromEnv({ HUB_PUBLIC_RATE_LIMIT: "3" }).publicRateLimit).toBe(3);
    await setup({ publicRateLimit: 3 });
    for (let i = 0; i < 3; i++) expect((await anon({ method: "GET", url: "/api/public/acme" })).statusCode).toBe(200);
    const over = await anon({ method: "GET", url: "/acme/llms.txt" });
    expect(over.statusCode).toBe(429);
    expect(Number(over.headers["retry-after"])).toBeGreaterThan(0);
    // Member routes are not counted.
    expect((await admin({ method: "GET", url: "/api/workspaces/acme/guides" })).statusCode).toBe(200);
  });

  it("AC6: a workspace in the trash takes its public pages down at once; restoring it brings them back", async () => {
    await setup();
    expect((await page("start/quick")).statusCode).toBe(200);
    const trashed = await admin({ method: "DELETE", url: "/api/workspaces/acme" });
    expect(trashed.statusCode, trashed.body).toBe(200);
    expect((await page("start/quick")).statusCode).toBe(404);
    expect((await anon({ method: "GET", url: "/acme/llms.txt" })).statusCode).toBe(404);
    const restored = await admin({ method: "POST", url: `/api/trash/${trashed.json().id}/restore` });
    expect(restored.statusCode, restored.body).toBe(200);
    expect((await page("start/quick")).statusCode).toBe(200);
    expect(urls((await find("hello", "guides")).json())).toEqual(["/acme/start/quick"]);
  });
});

describe("US-H12.1 languages on the public site", () => {
  const BASE = "https://docs.example.com";
  let web: string | undefined;
  afterEach(async () => {
    if (web) await rm(web, { recursive: true, force: true });
    web = undefined;
  });

  /**
   * setup()'s site with two public languages, Vietnamese first in the tree: `start` and `vault/setup` in both, `only`
   * in English only, `notes` public in English and private in Vietnamese. `vi/draft`, the first Vietnamese page, and all
   * of `fr` are private; `start` and `video` are in no language.
   */
  async function languages(): Promise<void> {
    web = await mkdtemp(join(tmpdir(), "hub-web-"));
    await writeFile(join(web, "index.html"), '<!doctype html><html lang="en"><head><title>Open Doc Hub</title></head><body><div id=root></div></body></html>');
    await setup({ publicUrl: BASE, webDir: web });
    await guide("vi/draft", "title: Draft\norder: 1");
    for (const lang of ["vi", "en"]) {
      await guide(`${lang}/start`, `title: ${lang}/start\norder: 2`);
      await guide(`${lang}/notes`);
      await guide(`${lang}/vault/setup`);
    }
    await guide("en/only", "title: Glossary");
    await guide("fr/start");
    await guide("video/tour");
    await writeFile(join(hub.dataDir, "acme", "guides", "vi", "_group.md"), "---\ntitle: Tài liệu\norder: 1\n---\n");
    for (const folder of ["vi", "en", "video"]) await share({ folder }, "public");
    for (const p of ["vi/draft", "vi/notes"]) await share({ page: p }, "members");
  }

  const tree = async () => {
    const res = await anon({ method: "GET", url: "/api/public/acme" });
    expect(res.statusCode, res.body).toBe(200);
    return res.json();
  };
  const html = async (path: string): Promise<string> => {
    const res = await anon({ method: "GET", url: `/acme/${path}` });
    expect(res.statusCode, res.body).toBe(200);
    return res.body;
  };
  /** The URL of each alternate link in HTML or in a sitemap's entry, by its hreflang. */
  const alternates = (text: string): Record<string, string> =>
    Object.fromEntries([...text.matchAll(/<(?:xhtml:)?link\b[^>]*\brel="alternate"[^>]*>/g)].map(([tag]) => [
      /\bhreflang="([^"]*)"/.exec(tag)?.[1] ?? "", /\bhref="([^"]*)"/.exec(tag)?.[1] ?? "",
    ]));
  const sitemap = async (): Promise<{ body: string; entry: (path: string) => string }> => {
    const res = await anon({ method: "GET", url: "/acme/sitemap.xml" });
    expect(res.statusCode, res.body).toBe(200);
    const entries = res.body.match(/<url>[\s\S]*?<\/url>/g) ?? [];
    return {
      body: res.body,
      entry: (path) => {
        const found = entries.find((e) => e.includes(`<loc>${BASE}/acme/${path}</loc>`));
        expect(found, path).toBeDefined();
        return found!;
      },
    };
  };

  it("AC1: API-PUBLIC-TREE lists the languages in tree order with their own name and first public page; none with fewer than two", async () => {
    await languages();
    expect((await tree()).languages).toEqual([
      { tag: "vi", name: "Tiếng Việt", url: "/acme/vi/start" },
      { tag: "en", name: "English", url: "/acme/en/start" },
    ]);
    await share({ folder: "en" }, "members");
    expect((await tree()).languages).toEqual([]);
  });

  it("AC3: a search with lang finds the pages of that language and of none; its counts and suggestion follow", async () => {
    await languages();
    // More English pages than one answer holds: a filter after the query would lose the Vietnamese ones.
    for (let i = 1; i <= 12; i++) await guide(`en/more/p${i}`);
    const vi = await find("hello", "guides", "vi");
    expect(vi.statusCode, vi.body).toBe(200);
    expect(urls(vi.json())).toEqual(["/acme/start/quick", "/acme/vi/start", "/acme/vi/vault/setup", "/acme/video/tour"]);
    expect(vi.json().total).toBe(4);
    expect(vi.json().groups[0].count).toBe(4);
    // start, notes, vault/setup, only and the 12 more; start/quick and video/tour.
    expect((await find("hello", "guides", "en")).json().total).toBe(18);
    expect(urls((await find("tour", "guides", "en")).json())).toEqual(["/acme/video/tour"]);
    expect(urls((await find("billing", "api", "vi")).json())).toEqual(["/acme/api/billing/GET/invoices", "/acme/api/billing/GET/status"]);

    expect((await find("glosary", "guides", "en")).json().suggestion).toBe("glossary");
    const none = (await find("glosary", "guides", "vi")).json();
    expect(none.total).toBe(0);
    expect(none.suggestion).not.toBe("glossary");
  });

  it("AC5: a page's HTML has its language and an hreflang link for itself and each translation; the sitemap lists the same", async () => {
    await languages();
    const both = (path: string) => ({ vi: `${BASE}/acme/vi/${path}`, en: `${BASE}/acme/en/${path}` });
    const map = await sitemap();
    for (const [path, lang, links] of [
      ["vi/start", "vi", both("start")],
      ["en/start", "en", both("start")],
      ["vi/vault/setup", "vi", both("vault/setup")],
      ["en/only", "en", { en: `${BASE}/acme/en/only` }],
    ] as const) {
      const body = await html(path);
      expect(/<html[^>]*\blang="([^"]*)"/.exec(body)?.[1], path).toBe(lang);
      expect(alternates(body), path).toEqual(links);
      expect(alternates(map.entry(path)), path).toEqual(links);
    }
    expect(map.body).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"');
    // A page in no language is a translation of nothing.
    expect(alternates(await html("start/quick"))).toEqual({});
    expect(alternates(map.entry("start/quick"))).toEqual({});
  });

  it("AC6: /<site> opens the browser's first language that the site has, else the first in tree order", async () => {
    await languages();
    const root = (accept?: string) => anon({ method: "GET", url: "/acme", headers: accept ? { "accept-language": accept } : {} });
    for (const [accept, lang] of [
      ["en", "en"],
      ["en-US,en;q=0.9,vi;q=0.8", "en"],
      ["vi;q=0.4, en;q=0.9", "en"],
      ["fr, en;q=0.5", "en"], // fr is private
      ["vi-VN", "vi"],
      ["de", "vi"],
      [undefined, "vi"],
    ] as const) {
      const res = await root(accept);
      expect(res.statusCode, accept).toBe(302);
      expect(res.headers.location, accept).toBe(`/acme/${lang}/start`);
      expect(String(res.headers.vary), accept).toMatch(/accept-language/i);
    }
    // Without languages it answers as before.
    await share({ folder: "en" }, "members");
    const plain = await root("en");
    expect(plain.statusCode, plain.body).toBe(200);
    expect(plain.headers.vary).toBeUndefined();
  });

  it("AC7: a private translation is in no switch, hreflang link or sitemap until it is public", async () => {
    await languages();
    const self = { en: `${BASE}/acme/en/notes` };
    const before = await tree();
    expect(before.languages).toEqual([expect.objectContaining({ tag: "vi" }), expect.objectContaining({ tag: "en" })]);
    expect(JSON.stringify(before)).not.toMatch(/vi\/(notes|draft)|fr\/start/);
    expect(alternates(await html("en/notes"))).toEqual(self);
    const map = await sitemap();
    expect(alternates(map.entry("en/notes"))).toEqual(self);
    expect(map.body).not.toMatch(/\/vi\/(notes|draft)|\/fr\//);

    await share({ page: "vi/notes" }, "public");
    const both = { ...self, vi: `${BASE}/acme/vi/notes` };
    expect(alternates(await html("en/notes"))).toEqual(both);
    expect(alternates((await sitemap()).entry("en/notes"))).toEqual(both);
    expect((await tree()).pages["vi/notes"]).toBe("/acme/vi/notes");
  });
});

describe("US-H12.2 a public page's HTML holds its text", () => {
  const BASE = "https://docs.example.com";
  const SCRIPT = '<script type="module" src="/assets/index.js"></script>';
  const INDEX = `<!doctype html><html lang="en"><head><title>Open Doc Hub</title></head><body><div id="root"></div>${SCRIPT}</body></html>`;
  let web: string | undefined;
  afterEach(async () => {
    if (web) await rm(web, { recursive: true, force: true });
    web = undefined;
  });

  /** setup()'s site, served with a web UI's index.html. */
  async function site(): Promise<void> {
    web = await mkdtemp(join(tmpdir(), "hub-web-"));
    await writeFile(join(web, "index.html"), INDEX);
    await setup({ publicUrl: BASE, webDir: web });
  }
  /** A page of the public folder `start`, as a file. */
  const write = (name: string, keys: string[], body: string[]) =>
    writeFile(join(hub.dataDir, "acme", "guides", "start", `${name}.md`), ["---", ...keys, "---", ...body, ""].join("\n"));
  /** API shop, public, with a described endpoint. */
  async function shop(): Promise<void> {
    expect((await admin({ method: "POST", url: "/api/workspaces/acme/collections", payload: { name: "shop" } })).statusCode).toBe(201);
    const text = [
      "openapi: 3.0.3", "info:", "  title: Shop API", '  version: "1"', "  description: Everything a shop sells.", "paths:",
      ...op("/orders", "get", ["summary: List orders", "description: Returns the orders of one customer."]), "",
    ].join("\n");
    const doc = await admin({ method: "POST", url: "/api/workspaces/acme/collections/shop/openapi/apply", payload: { text } });
    expect(doc.statusCode, doc.body).toBe(200);
    await share({ api: "shop" }, "public");
  }

  const html = async (url: string): Promise<string> => {
    const res = await anon({ method: "GET", url });
    expect(res.statusCode, `${url}: ${res.body}`).toBe(200);
    return res.body;
  };
  /** What the page's HTML holds inside #root. */
  const root = async (url: string): Promise<string> => {
    const body = await html(url);
    const from = body.indexOf('<div id="root">'), to = body.lastIndexOf(`</div>${SCRIPT}`);
    expect(from, body).toBeGreaterThan(0);
    expect(to, body).toBeGreaterThan(from);
    return body.slice(from + '<div id="root">'.length, to);
  };
  const withoutNav = (text: string): string => text.replace(/<nav\b[\s\S]*?<\/nav>/g, "");
  const plain = (text: string): string => text.replace(/<[^>]*>/g, "");
  const h1 = (text: string): string | undefined => /<h1\b[^>]*>([\s\S]*?)<\/h1>/.exec(text)?.[1];
  /** Each link's target and text. */
  const anchors = (text: string): [string, string][] =>
    [...text.matchAll(/<a\b[^>]*?\shref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => [m[1]!.replace(/&amp;/g, "&"), plain(m[2]!)]);

  it("AC1: a guide's HTML holds its title as h1 and its Markdown rendered, with tables and the web UI's heading ids", async () => {
    await site();
    await write("text", ["title: Set up the shop"], [
      "A **bold** start that pays $$5.", "",
      "## Install", "", "### With npm", "", "## Install", "", "## Cài đặt", "",
      "| Name | Size |", "| --- | --- |", "| cart | 10 |",
    ]);
    const text = withoutNav(await root("/acme/start/text"));
    expect(h1(text)).toBe("Set up the shop");
    expect(text).toMatch(/<strong>bold<\/strong>/);
    expect(text).toContain("start that pays $$5.");
    const headings = [...text.matchAll(/<h([2-6])\b[^>]*?\sid="([^"]*)"[^>]*>([\s\S]*?)<\/h\1>/g)].map((m) => [m[1], m[2], plain(m[3]!)]);
    expect(headings).toEqual([
      ["2", "install", "Install"], ["3", "install-with-npm", "With npm"], ["2", "install-1", "Install"], ["2", "cai-dat", "Cài đặt"],
    ]);
    expect(text).toMatch(/<table\b/);
    expect(text).toMatch(/<th\b[^>]*>Name<\/th>/);
    expect(text).toMatch(/<td\b[^>]*>cart<\/td>/);
  });

  it("AC2: links and images have the public URLs of API-PUBLIC-PAGE's links; a link to a private page is plain text", async () => {
    await site();
    const assets = join(hub.dataDir, "acme", "guides", "start", "assets");
    await mkdir(assets, { recursive: true });
    await writeFile(join(assets, "shot.png"), Buffer.from("89504e470d0a1a0a", "hex"));
    await write("quick", ["title: Quick"], ["## Set up", "", "Hello"]);
    await write("links", ["title: Links"], [
      "[Go quick](quick.md#set-up) [Go secret](secret.md) [Go plan](../internal/plan.md) [Go nowhere](nope.md) [Go ref][hidden]", "",
      "[Go invoices](api:GET /invoices) [Go refund](api:POST /refunds) [Go out](https://example.com/out)", "",
      "![Shot](assets/shot.png)", "",
      "[hidden]: secret.md",
    ]);
    const { links } = (await page("start/links")).json() as { links: Record<string, string> };
    expect(Object.keys(links).sort()).toEqual(["api:GET /invoices", "assets/shot.png", "quick.md#set-up"]);

    const text = withoutNav(await root("/acme/start/links"));
    const found = anchors(text);
    expect(found).toContainEqual([links["quick.md#set-up"], "Go quick"]);
    expect(found).toContainEqual([links["api:GET /invoices"], "Go invoices"]);
    expect(found).toContainEqual(["https://example.com/out", "Go out"]);
    expect([...text.matchAll(/<img\b[^>]*?\ssrc="([^"]*)"/g)].map((m) => m[1])).toEqual([links["assets/shot.png"]]);
    for (const label of ["Go secret", "Go plan", "Go nowhere", "Go ref", "Go refund"]) {
      expect(plain(text), label).toContain(label);
      expect(found.filter(([, t]) => t.includes(label)), label).toEqual([]);
    }
    // Not even as an attribute or as unrendered Markdown.
    expect(text).not.toMatch(/secret\.md|internal\/plan|nope\.md|\/refunds/);
  });

  it("AC3: an endpoint's HTML holds its title, method, path and description; an API overview's its title and description", async () => {
    await site();
    await shop();
    const endpoint = withoutNav(await root("/acme/api/shop/GET/orders"));
    expect(h1(endpoint)).toBe("List orders");
    expect(plain(endpoint)).toMatch(/\bGET\b/);
    expect(plain(endpoint)).toContain("/orders");
    expect(plain(endpoint)).toContain("Returns the orders of one customer.");
    const overview = withoutNav(await root("/acme/api/shop"));
    expect(h1(overview)).toBe("Shop API");
    expect(plain(overview)).toContain("Everything a shop sells.");
  });

  it("AC4: a crawler that follows the HTML's links from one page reaches every public page, and no other", async () => {
    await site();
    await shop();
    await guide("start/deep/more");
    const map = await anon({ method: "GET", url: "/acme/sitemap.xml" });
    expect(map.statusCode, map.body).toBe(200);
    const all = [...map.body.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => new URL(m[1]!).pathname).sort();
    expect(all).toEqual(expect.arrayContaining(["/acme/start/quick", "/acme/start/deep/more", "/acme/api/billing/GET/invoices", "/acme/api/shop/GET/orders"]));

    const seen = new Set<string>();
    const queue = ["/acme/start/quick"];
    while (queue.length) {
      const at = queue.pop()!;
      if (seen.has(at)) continue;
      seen.add(at);
      for (const [href] of anchors(await root(at))) {
        const to = new URL(href, `${BASE}${at}`);
        if (to.origin === BASE && to.pathname.startsWith("/acme/") && !to.pathname.endsWith(".md")) queue.push(to.pathname);
      }
    }
    expect([...seen].sort()).toEqual(all);
  });

  it("AC5: raw HTML in the Markdown is dropped and an unsafe link target is removed", async () => {
    await site();
    await write("unsafe", ["title: <img src=x onerror=boom()>"], [
      "<script>alert(1)</script>", "",
      'Safe text <b onclick="alert(2)">here</b>', "",
      "[Plain](javascript:alert(3)) [Mixed](JaVaScRiPt:alert(4)) [Encoded](&#106;avascript:alert(5)) [Named][bad]", "",
      "[Page](data:text/html,alert(6)) ![Pic](javascript:alert(7))", "",
      "[bad]: javascript:alert(8)",
    ]);
    const text = await root("/acme/start/unsafe");
    for (const kept of ["Safe text", "Plain", "Mixed", "Encoded", "Named", "Page"]) expect(plain(text)).toContain(kept);
    expect(text).not.toMatch(/<script|<b\b|onclick|alert\(/i);
    expect(text).not.toMatch(/(?:href|src)="\s*(?:javascript|data):/i);
    // The title is text too, wherever it shows.
    expect(text).not.toMatch(/<img[^>]*onerror/i);
  });

  it("AC6: a private or missing page answers 404 with the plain index.html, while a public one has its text", async () => {
    await site();
    expect(plain(await root("/acme/start/quick"))).toContain("Hello");
    for (const url of ["/acme/start/secret", "/acme/internal/plan", "/acme/start/nope", "/acme/api/billing/POST/refunds", "/acme/api/nope", "/nobody/page"]) {
      const res = await anon({ method: "GET", url });
      expect(res.statusCode, url).toBe(404);
      expect(res.body, url).toBe(INDEX);
    }
  });

  it("AC8: a page's HTML has its Open Graph title, description and URL", async () => {
    await site();
    await write("card", ["title: Share me", 'description: Say "hi" & go.'], ["Hello"]);
    const og = (body: string): Record<string, string> => Object.fromEntries(
      [...body.slice(0, body.indexOf("</head>")).matchAll(/<meta\b[^>]*\bproperty="og:([^"]*)"[^>]*>/g)].map((m) => [m[1]!, /\bcontent="([^"]*)"/.exec(m[0])?.[1] ?? ""]),
    );
    expect(og(await html("/acme/start/card"))).toMatchObject({
      title: expect.stringContaining("Share me"), description: "Say &quot;hi&quot; &amp; go.", url: `${BASE}/acme/start/card`,
    });
    expect(og(await html("/acme/api/billing"))).toMatchObject({
      title: expect.stringContaining("Billing"), description: "Invoices and refunds.", url: `${BASE}/acme/api/billing`,
    });
  });
});

describe("US-H12.3 one audience for all guides", () => {
  const BASE = "https://docs.example.com";

  it("AC4: the public tree, pages, .md views, search, llms.txt and sitemap follow it; a page that sets members stays a 404", async () => {
    await setup({ publicUrl: BASE });
    await guide("top");
    expect((await page("internal/plan")).statusCode).toBe(404);
    await share({ guides: "all" }, "public");

    const tree = await anon({ method: "GET", url: "/api/public/acme" });
    expect(tree.statusCode, tree.body).toBe(200);
    expect(paths(tree.json().guides)).toEqual(["internal", "internal/plan", "start", "start/quick", "top"]);
    for (const path of ["internal/plan", "top"]) {
      expect((await page(path)).statusCode, path).toBe(200);
      expect((await anon({ method: "GET", url: `/acme/${path}.md` })).statusCode, path).toBe(200);
    }
    expect(urls((await find("hello", "guides")).json())).toEqual(["/acme/internal/plan", "/acme/start/quick", "/acme/top"]);
    const llms = await anon({ method: "GET", url: "/acme/llms.txt" });
    const map = await anon({ method: "GET", url: "/acme/sitemap.xml" });
    for (const path of ["internal/plan", "top", "start/quick"]) {
      expect(llms.body).toContain(`/acme/${path}.md`);
      expect(map.body).toContain(`<loc>${BASE}/acme/${path}</loc>`);
    }

    // Its own `members` wins everywhere.
    expect((await page("start/secret")).json()).toEqual({ error: "no guide start/secret" });
    expect((await anon({ method: "GET", url: "/acme/start/secret.md" })).statusCode).toBe(404);
    expect(llms.body).not.toContain("secret");
    expect(map.body).not.toContain("secret");

    // Back to members, only what is public by itself is left.
    await share({ guides: "all" }, "members");
    expect(paths((await anon({ method: "GET", url: "/api/public/acme" })).json().guides)).toEqual(["start", "start/quick"]);
    expect((await page("top")).statusCode).toBe(404);
  });

  it("AC4: it alone makes a workspace a public site, and opens no API", async () => {
    await setup({ publicUrl: BASE });
    await share({ folder: "start" }, "inherit");
    await share({ api: "billing" }, "inherit");
    expect((await anon({ method: "GET", url: "/api/public/acme" })).statusCode).toBe(404);
    await share({ guides: "all" }, "public");
    const tree = await anon({ method: "GET", url: "/api/public/acme" });
    expect(tree.statusCode, tree.body).toBe(200);
    expect(paths(tree.json().guides)).toEqual(["internal", "internal/plan", "start", "start/quick"]);
    expect(tree.json().apis).toEqual([]);
    expect((await page("api/billing")).statusCode).toBe(404);
    expect((await anon({ method: "GET", url: "/sitemap.xml" })).body).toContain(`<loc>${BASE}/acme/sitemap.xml</loc>`);
  });

  it("AC4: the portal's tree marks it, and a reader of its group reads the pages, search and llms.txt; a visitor doesn't", async () => {
    await setup();
    await guide("top");
    const made = await admin({ method: "POST", url: "/api/groups", payload: { name: "Partners" } });
    expect(made.statusCode, made.body).toBe(201);
    const pat = await addUser(hub, "pat@hub.test");
    expect((await admin({ method: "PUT", url: `/api/groups/${made.json().id}/members/${pat.email}` })).statusCode).toBe(200);
    const session = await login(anon, pat.email, pat.password);
    const reader: Send = (o) => anon(withSession(session, o));
    const all = await admin({ method: "PUT", url: "/api/workspaces/acme/audience", payload: { guides: "all", audience: "groups", groups: [made.json().id] } });
    expect(all.statusCode, all.body).toBe(200);

    const marks = { internal: "groups", "internal/plan": "groups", start: "public", "start/quick": "public", top: "groups" };
    const portal = (send: Send) => send({ method: "GET", url: "/api/workspaces/acme/guides" });
    expect((await portal(admin)).json().audiences).toEqual(marks);
    const tree = await portal(reader);
    expect(tree.statusCode, tree.body).toBe(200);
    expect(paths(tree.json().tree)).toEqual(["internal", "internal/plan", "start", "start/quick", "top"]);
    expect(tree.json().audiences).toEqual(marks);
    const read = async (path: string) => (await reader({ method: "GET", url: `/api/workspaces/acme/guides/${path}` })).statusCode;
    expect([await read("internal/plan"), await read("top"), await read("start/secret")]).toEqual([200, 200, 404]);
    const found = await reader({ method: "GET", url: "/api/search?q=hello&scope=guides" });
    expect(found.statusCode, found.body).toBe(200);
    expect(urls(found.json())).toEqual(["/w/acme/guides/internal/plan", "/w/acme/guides/start/quick", "/w/acme/guides/top"]);
    const llms = await reader({ method: "GET", url: "/llms.txt" });
    expect(llms.statusCode, llms.body).toBe(200);
    expect(llms.body).toContain("internal/plan");
    expect(llms.body).not.toContain("start/secret");

    // A groups audience is no public one.
    expect(paths((await anon({ method: "GET", url: "/api/public/acme" })).json().guides)).toEqual(["start", "start/quick"]);
    expect((await page("top")).statusCode).toBe(404);
  });
});
