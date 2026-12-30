// US-H2.4/AC2, AC5 (and the hub side of AC4 and AC6) — every docs page as `<page url>.md` (API-PAGE-MARKDOWN) and
// llms.txt (API-LLMS-TXT), for a member's session, a member's API token and a non-member; the Copy page menu's
// settings (API-HUB-CONFIG); Open in Melaio's link and its one-time source (API-MELAIO-OPEN, API-MELAIO-FETCH).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { configFromEnv } from "../src/config";
import { TICKET_MS, Tickets } from "../src/routes/markdown";
import { addUser, bearer, login, startHub, withSession, type Hub, type Send, type Session } from "./hub";

const HUB = "https://hub.test";
const SPEC = [
  "openapi: 3.0.3",
  "info:",
  "  title: Shop API",
  "  version: \"2.1.0\"",
  "paths:",
  "  /v1/carts:",
  "    post:",
  "      tags: [Carts]",
  "      summary: Create a cart",
  "      responses:",
  "        \"201\":",
  "          description: Created",
  "  /v1/carts/{cartId}:",
  "    get:",
  "      tags: [Carts]",
  "      summary: Get a cart",
  "      parameters:",
  "        - { name: cartId, in: path, required: true, schema: { type: string } }",
  "      responses:",
  "        \"200\":",
  "          description: OK",
  "",
].join("\n");
const INSTALL = "---\ntitle: Install the SDK\n---\nThen [Create a cart](api:POST /v1/carts).\n\n## Next steps\n";
const SECRET = "---\ntitle: W2 secret plan\n---\nOnly for w2.\n";
const GUIDE_MD = "/w/w/guides/getting-started/install.md";
const OVERVIEW_MD = "/w/w/c/store/api.md";
const ENDPOINT_MD = "/w/w/c/store/api/GET/v1/carts/%7BcartId%7D.md";

let hub: Hub;
let member: Session;
let outsider: Session;
let token = "";
let outsiderToken = "";
const as = (s: Session): Send => (o) => hub.raw(withSession(s, o));
const by = (t: string): Send => (o) => hub.raw(bearer(t, o));
const get = (send: Send, url: string) => send({ method: "GET", url });

function must(res: { statusCode: number; body: string }, code: number): void {
  if (res.statusCode !== code) throw new Error(`${res.statusCode} ${res.body}`);
}

async function mint(session: Session, workspace: string): Promise<string> {
  const res = await hub.raw(withSession(session, { method: "POST", url: "/api/tokens", payload: { workspace, role: "viewer" } }));
  must(res, 201);
  return res.json().token;
}

async function guide(ws: string, path: string, text: string): Promise<void> {
  must(await hub.app.inject({ method: "PUT", url: `/api/workspaces/${ws}/guides/${path}`, headers: { "content-type": "text/markdown", "if-none-match": "*" }, payload: text }), 201);
}

beforeAll(async () => {
  hub = await startHub(undefined, { publicUrl: HUB });
  for (const name of ["w", "w2"]) must(await hub.app.inject({ method: "POST", url: "/api/workspaces", payload: { name } }), 201);
  must(await hub.app.inject({ method: "POST", url: "/api/workspaces/w/collections", payload: { name: "store" } }), 201);
  must(await hub.app.inject({ method: "POST", url: "/api/workspaces/w/collections/store/openapi/apply", payload: { text: SPEC } }), 200);
  await guide("w", "getting-started/install", INSTALL);
  await guide("w2", "plans/secret", SECRET);
  await addUser(hub, "member@hub.test", "viewer", "w");
  await addUser(hub, "outsider@hub.test", "viewer", "w2");
  member = await login(hub.raw, "member@hub.test", "member@hub.test-password");
  outsider = await login(hub.raw, "outsider@hub.test", "outsider@hub.test-password");
  token = await mint(member, "w");
  outsiderToken = await mint(outsider, "w2");
});
afterAll(() => hub.close());

describe("US-H2.4/AC2 <page url>.md (API-PAGE-MARKDOWN)", () => {
  const apiMarkdown = async (q = "") => (await get(as(member), `/api/workspaces/w/collections/store/apiref${q}`)).json().markdown as string;

  for (const [who, send] of [["a member's session", () => as(member)], ["a member's API token", () => by(token)]] as const) {
    it(`${who}: a guide's file, the API overview's and an endpoint's Markdown, as text/markdown`, async () => {
      const g = await get(send(), GUIDE_MD);
      expect(g.statusCode, g.body).toBe(200);
      expect(g.headers["content-type"]).toBe("text/markdown; charset=utf-8");
      expect(g.headers["x-api-id"]).toBe("API-PAGE-MARKDOWN");
      expect(g.body).toBe(INSTALL);

      const o = await get(send(), OVERVIEW_MD);
      expect(o.statusCode, o.body).toBe(200);
      expect(o.headers["content-type"]).toBe("text/markdown; charset=utf-8");
      expect(o.body).toContain("Shop API");
      expect(o.body).toBe(await apiMarkdown());

      const e = await get(send(), ENDPOINT_MD);
      expect(e.statusCode, e.body).toBe(200);
      expect(e.body).toContain("/v1/carts/{cartId}");
      expect(e.body).toBe(await apiMarkdown(`?endpoint=${encodeURIComponent("GET /v1/carts/{cartId}")}`));
    });
  }

  it("a non-member's session or API token gets 404 and nothing of the page; no session gets 401", async () => {
    for (const url of [GUIDE_MD, OVERVIEW_MD, ENDPOINT_MD]) {
      for (const send of [as(outsider), by(outsiderToken)]) {
        const r = await get(send, url);
        expect(r.statusCode, url).toBe(404);
        expect(r.body).not.toContain("Install the SDK");
        expect(r.body).not.toContain("Shop API");
      }
      expect((await get(hub.raw, url)).statusCode, url).toBe(401);
    }
    for (const send of [as(member), by(token)]) {
      const r = await get(send, "/w/w2/guides/plans/secret.md");
      expect(r.statusCode).toBe(404);
      expect(r.body).not.toContain("Only for w2");
    }
  });

  it("an unknown page answers 404, a path out of the guides 400; a page URL without .md stays the web UI's", async () => {
    for (const url of ["/w/w/guides/nope.md", "/w/w/c/store/api/GET/v1/nope.md", "/w/w/c/nope/api.md", "/w/w/members.md"]) {
      expect((await get(as(member), url)).statusCode, url).toBe(404);
    }
    const out = await get(as(member), "/w/w/guides/..%2F..%2Fw2%2Fguides%2Fplans%2Fsecret.md");
    expect(out.statusCode).toBe(400);
    expect(out.body).not.toContain("Only for w2");
    expect((await get(as(member), "/w/w/guides/getting-started/install")).headers["x-api-id"]).toBe("API-WEB-STATIC");
  });
});

describe("US-H2.4/AC5 GET /llms.txt (API-LLMS-TXT)", () => {
  const links = (text: string): string[] => [...text.matchAll(/\]\((https:\/\/hub\.test\/[^)\s]+\.md)\)/g)].map((m) => m[1]!);

  for (const [who, send] of [["a member's session", () => as(member)], ["a member's API token", () => by(token)]] as const) {
    it(`${who}: the title and .md URL of every page they can read, each of which opens`, async () => {
      const r = await get(send(), "/llms.txt");
      expect(r.statusCode, r.body).toBe(200);
      expect(r.headers["content-type"]).toBe("text/plain; charset=utf-8");
      expect(r.headers["x-api-id"]).toBe("API-LLMS-TXT");
      expect(r.body.startsWith("# Beepost Hub\n")).toBe(true);
      expect(r.body).toContain(`- [Install the SDK](${HUB}${GUIDE_MD})`);
      expect(r.body).toContain(`- [Shop API](${HUB}${OVERVIEW_MD}): API overview, version 2.1.0`);
      expect(r.body).toContain(`- [Create a cart](${HUB}/w/w/c/store/api/POST/v1/carts.md): POST /v1/carts`);
      expect(r.body).toContain(`- [Get a cart](${HUB}${ENDPOINT_MD}): GET /v1/carts/{cartId}`);
      expect(r.body).not.toContain("W2 secret plan");
      expect(r.body).not.toContain("/w/w2/");
      const urls = links(r.body);
      expect(urls).toHaveLength(4);
      for (const url of urls) expect((await get(send(), url.slice(HUB.length))).statusCode, url).toBe(200);
    });
  }

  it("a non-member sees only their own workspace's pages; no session gets 401", async () => {
    for (const send of [as(outsider), by(outsiderToken)]) {
      const r = await get(send, "/llms.txt");
      expect(r.statusCode).toBe(200);
      expect(links(r.body)).toEqual([`${HUB}/w/w2/guides/plans/secret.md`]);
      expect(r.body).toContain("[W2 secret plan]");
      expect(r.body).not.toContain("Install the SDK");
      expect(r.body).not.toContain("Shop API");
    }
    expect((await get(hub.raw, "/llms.txt")).statusCode).toBe(401);
  });
});

describe("US-H2.4/AC4 Open in Melaio, the hub side (API-MELAIO-OPEN, API-MELAIO-FETCH)", () => {
  const open = (send: Send, page: string, ws = "w") => send({ method: "POST", url: `/api/workspaces/${ws}/melaio-open`, payload: { page } });
  async function fetched(link: string) {
    const u = new URL(link);
    expect([u.protocol, u.host, u.pathname]).toEqual(["melaio:", "beepost", "/hub"]);
    const src = u.searchParams.get("src")!;
    expect(src).toMatch(/^https:\/\/hub\.test\/api\/melaio-open\/[\w-]{43}$/);
    const res = await get(hub.raw, src.slice(HUB.length));
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect((await get(hub.raw, src.slice(HUB.length))).statusCode).toBe(404);
    return res.json() as { hub: string; workspace: string; title: string; notebooks: { collection: string; file: string; text: string }[] };
  }

  it("an endpoint page: a melaio:// link whose one-time source holds its request notebook", async () => {
    const r = await open(as(member), "c/store/api/POST/v1/carts");
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().count).toBe(1);
    const body = await fetched(r.json().link);
    expect(body).toMatchObject({ hub: HUB, workspace: "w", title: "Create a cart" });
    expect(body.notebooks).toHaveLength(1);
    expect(body.notebooks[0]!.collection).toBe("store");
    expect(JSON.parse(body.notebooks[0]!.text).cells).toBeInstanceOf(Array);
    expect(body.notebooks[0]!.text).toContain("/v1/carts");
  });

  it("a guide opens the requests its api: links name; the API overview its collection's requests", async () => {
    const g = await open(by(token), "guides/getting-started/install");
    expect(g.statusCode, g.body).toBe(200);
    const fromGuide = await fetched(g.json().link);
    expect(fromGuide.title).toBe("Install the SDK");
    expect(fromGuide.notebooks).toHaveLength(1);
    expect(fromGuide.notebooks[0]!.text).toContain("POST");
    const o = await open(as(member), "c/store/api");
    expect(o.statusCode, o.body).toBe(200);
    expect((await fetched(o.json().link)).notebooks).toHaveLength(2);
  });

  it("a non-member gets 404; a page without requests or not a page 404; no page 400", async () => {
    expect((await open(as(outsider), "c/store/api")).statusCode).toBe(404);
    expect((await open(by(outsiderToken), "c/store/api")).statusCode).toBe(404);
    expect((await open(as(outsider), "guides/plans/secret", "w2")).statusCode).toBe(404);
    expect((await open(as(member), "members")).statusCode).toBe(404);
    expect((await as(member)({ method: "POST", url: "/api/workspaces/w/melaio-open", payload: {} })).statusCode).toBe(400);
  });

  it("a ticket opens once, within 5 minutes", () => {
    let now = 1_000;
    const tickets = new Tickets(TICKET_MS, () => now);
    const t = { ws: "w", title: "t", hub: HUB, files: [] };
    const late = tickets.add(t);
    now += TICKET_MS;
    expect(tickets.take(late.id)).toBeUndefined();
    const soon = tickets.add(t);
    now += TICKET_MS - 1;
    expect(tickets.take(soon.id)).toMatchObject({ ws: "w" });
    expect(tickets.take(soon.id)).toBeUndefined();
  });
});

// Last: a second hub empties a shared HUB_DATABASE_URL database.
describe("US-H2.4/AC6 HUB_AI_LINKS (API-HUB-CONFIG)", () => {
  it("on by default; HUB_AI_LINKS=off turns the assistant entries off", async () => {
    expect((await get(as(member), "/api/hub/config")).json()).toEqual({ aiLinks: true, envSetupRole: "editor" });
    expect(configFromEnv({}).aiLinks).toBe(true);
    expect(configFromEnv({ HUB_AI_LINKS: "off" }).aiLinks).toBe(false);
    expect(configFromEnv({ HUB_AI_LINKS: "on" }).aiLinks).toBe(true);
    const off = await startHub(undefined, { aiLinks: false });
    try {
      expect((await off.app.inject({ method: "GET", url: "/api/hub/config" })).json()).toEqual({ aiLinks: false, envSetupRole: "editor" });
    } finally {
      await off.close();
    }
  });
});
