// US-H5.4 — the public site: a workspace's public pages for signed-out visitors, under the workspace's name as site.
// Private and missing pages answer the same 404; every route 404 while HUB_PUBLIC_DOCS is off or the workspace is in the
// trash; responses are cached for 60 s, set no cookie and name no member; one IP is rate-limited.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { RateLimit } from "../src/auth/ratelimit";
import { configFromEnv } from "../src/config";
import { ADMIN, collection, login, setRole, startHub, withSession, type Hub, type Send, type StartOptions } from "./hub";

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

async function guide(path: string): Promise<void> {
  const res = await admin({ method: "PUT", url: `/api/workspaces/acme/guides/${path}`, headers: { "content-type": "text/markdown", "if-none-match": "*" }, payload: `---\ntitle: ${path}\n---\nHello\n` });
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
const find = (q: string, scope = "all") => anon({ method: "GET", url: `/api/public/acme/search?q=${encodeURIComponent(q)}&scope=${scope}` });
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
