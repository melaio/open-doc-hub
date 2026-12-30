// US-H6.4/AC1–AC5 — comments under H5 audiences: what a group reader reaches, members-only and shared threads, signed-out
// visitors, and an audience that narrows.
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { plainOf } from "@beepost-hub/format";
import { addUser, collection, fixture, login, startHub, withSession, type Hub, type Send, type StartOptions } from "./hub";

const W = "/api/workspaces/acme";
const C = `${W}/comments`;
const op = (path: string, method: string, tag: string) => [
  `  ${path}:`, `    ${method}:`, `      tags: [${tag}]`, "      responses:", '        "200":', "          description: OK",
];
const SPEC = [
  "openapi: 3.0.3", "info:", "  title: Billing", '  version: "1"', "tags:", "  - name: Invoices", "  - name: Refunds", "paths:",
  ...op("/invoices", "get", "Invoices"), ...op("/refunds", "post", "Refunds"), "",
].join("\n");

type Target = Record<string, string>;
interface Anchor { quote: string; prefix: string; suffix: string; offset: number }
interface Thread { id: string; state: string; visibility: string; anchor: Anchor | null; comments: { id: string; text: string }[] }
interface Posted { id: string; thread: string }

const guideAt = (path: string): Target => ({ kind: "guide", path });
const NOTEBOOK: Target = { kind: "notebook", collection: "c", file: "base.json" };
const BILLING: Target = { kind: "apiref", api: "billing" };

let hub: Hub;
/** ana: a viewer; pat: in group Partners and in no workspace; out: in no group and no workspace. */
let ana: Send, pat: Send, out: Send;
let partners = "";
afterEach(() => hub?.close());

async function admin(method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: Record<string, unknown> | string, headers: Record<string, string> = {}) {
  const res = await hub.app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload }) });
  expect(res.statusCode, `${method} ${url}: ${res.body}`).toBeLessThan(300);
  return res;
}

async function signedIn(email: string, role?: "viewer"): Promise<Send> {
  const user = await addUser(hub, email, role, "acme");
  const session = await login(hub.raw, user.email, user.password);
  return (o) => hub.raw(withSession(session, o));
}

const share = (target: Target, audience: string) =>
  admin("PUT", `${W}/audience`, { ...target, audience, ...(audience === "groups" ? { groups: [partners] } : {}) });

/**
 * Workspace acme. For Partners: folder partners but partners/secret, and API billing but its tag folder Refunds. Public: page
 * open. For members: internal/plan, API hidden, and API closed, which names Partners but whose endpoints are all members'.
 */
async function setup(opts: StartOptions = {}): Promise<void> {
  hub = await startHub(undefined, { publicDocs: true, commentRateLimit: 10_000, ...opts });
  await collection(hub.app, "acme", "c");
  for (const path of ["partners/intro", "partners/secret", "internal/plan", "open"]) {
    await admin("PUT", `${W}/guides/${path}`, `---\ntitle: ${path}\n---\nHello\n`, { "content-type": "text/markdown", "if-none-match": "*" });
  }
  await admin("POST", `${W}/collections/c/notebooks?file=base.json`, fixture("example-get.json").toString(), { "content-type": "application/json" });
  for (const name of ["billing", "hidden", "closed"]) {
    await admin("POST", `${W}/collections`, { name });
    await admin("POST", `${W}/collections/${name}/openapi/apply`, { text: SPEC });
  }
  ana = await signedIn("ana@hub.test", "viewer");
  pat = await signedIn("pat@hub.test");
  out = await signedIn("out@hub.test");
  // A shared HUB_DATABASE_URL database keeps the groups of the tests before.
  partners = (await admin("POST", "/api/groups", { name: `Partners ${randomUUID()}` })).json().id;
  await admin("PUT", `/api/groups/${partners}/members/pat@hub.test`);
  await share({ folder: "partners" }, "groups");
  await share({ page: "partners/secret" }, "members");
  await share({ page: "open" }, "public");
  await share({ api: "billing" }, "groups");
  await share({ api: "billing", tag: "Refunds" }, "members");
  await share({ api: "closed" }, "groups");
  for (const tag of ["Invoices", "Refunds"]) await share({ api: "closed", tag }, "members");
}

const list = (send: Send, target: Target, extra: Target = {}) =>
  send({ method: "GET", url: `${C}?${new URLSearchParams({ ...target, ...extra }).toString()}` });
const post = (send: Send, payload: Record<string, unknown>) => send({ method: "POST", url: C, payload: { text: "hello", ...payload } });
const edit = (send: Send, id: string) => send({ method: "PATCH", url: `${C}/${id}`, payload: { text: "edited" } });
const remove = (send: Send, id: string) => send({ method: "DELETE", url: `${C}/${id}` });
const resolve = (send: Send, thread: string, resolved = true) => send({ method: "PATCH", url: `${C}/threads/${thread}`, payload: { resolved } });

async function posted(send: Send, payload: Record<string, unknown>): Promise<Posted> {
  const res = await post(send, payload);
  expect(res.statusCode, res.body).toBe(201);
  return res.json();
}

async function threads(send: Send, target: Target, extra: Target = {}): Promise<Thread[]> {
  const res = await list(send, target, extra);
  expect(res.statusCode, res.body).toBe(200);
  return res.json().threads;
}
const ids = (found: Thread[]) => found.map((t) => t.id);

/** The four calls that name a thread or a comment, each with the id it names. */
const byId = ({ thread, id }: Posted) => [
  { id: thread, send: (s: Send) => post(s, { thread }) },
  { id: thread, send: (s: Send) => resolve(s, thread) },
  { id, send: (s: Send) => edit(s, id) },
  { id, send: (s: Send) => remove(s, id) },
];

/** Every call by id on `comment` answers `send` what it answers on one that doesn't exist. */
async function expectMissing(send: Send, comment: Posted): Promise<void> {
  const gone = byId({ thread: "nope", id: "nope" });
  for (const [i, call] of byId(comment).entries()) {
    const hidden = await call.send(send);
    const missing = await gone[i]!.send(send);
    expect(missing.statusCode, missing.body).toBe(404);
    expect(hidden.statusCode, hidden.body).toBe(404);
    expect(hidden.body.replaceAll(call.id, "nope")).toBe(missing.body);
  }
}

describe("US-H6.4 comments under audiences", () => {
  it("AC1: a page the caller may not read answers every comment endpoint the 404 of a missing one", async () => {
    await setup();
    /** A hidden page, a missing one, and the name that tells them apart. */
    const pairs: [hidden: Target, missing: Target, name: string][] = [
      [guideAt("internal/plan"), guideAt("nope"), "internal/plan"],
      [guideAt("partners/secret"), guideAt("nope"), "partners/secret"],
      [{ kind: "apiref", api: "hidden" }, { kind: "apiref", api: "nope" }, "hidden"],
      [{ kind: "apiref", api: "hidden", endpoint: "GET /invoices" }, { kind: "apiref", api: "nope", endpoint: "GET /invoices" }, "hidden"],
      // It names their group, but they read none of its endpoints.
      [{ kind: "apiref", api: "closed" }, { kind: "apiref", api: "nope" }, "closed"],
      [{ ...BILLING, endpoint: "POST /refunds" }, { ...BILLING, endpoint: "POST /nope" }, "/refunds"],
      [{ ...BILLING, tag: "Refunds" }, { ...BILLING, tag: "nope" }, "Refunds"],
      [NOTEBOOK, { ...NOTEBOOK, file: "nope.json" }, "base.json"],
    ];
    const anchor = { quote: "Hello", prefix: "", suffix: "", offset: 0 };
    for (const [hidden, missing, name] of pairs) {
      const there = await posted(ana, { target: hidden, visibility: "shared" });
      const other = name === "/refunds" ? "/nope" : name === "base.json" ? "nope.json" : "nope";
      for (const call of [(t: Target) => list(pat, t), (t: Target) => post(pat, { target: t }), (t: Target) => post(pat, { target: t, anchor })]) {
        const a = await call(hidden);
        const b = await call(missing);
        expect(b.statusCode, b.body).toBe(404);
        expect(a.statusCode, `${JSON.stringify(hidden)}: ${a.body}`).toBe(404);
        expect(a.body.replaceAll(name, other)).toBe(b.body);
      }
      await expectMissing(pat, there);
      expect(ids(await threads(ana, hidden))).toEqual([there.thread]);
    }
    // A members-only thread of a page they do read is missing too.
    await expectMissing(pat, await posted(ana, { target: guideAt("partners/intro") }));
  });

  it("AC2: a group reader comments only on pages shared with their group", async () => {
    await setup();
    for (const target of [guideAt("partners/intro"), BILLING, { ...BILLING, tag: "Invoices" }, { ...BILLING, endpoint: "GET /invoices" }]) {
      const theirs = await posted(ana, { target, visibility: "shared" });
      const own = await posted(pat, { target });
      const reply = await posted(pat, { thread: theirs.thread });
      expect(ids(await threads(pat, target))).toEqual([theirs.thread, own.thread]);
      expect((await resolve(pat, theirs.thread)).statusCode).toBe(200);
      expect(ids(await threads(pat, target))).toEqual([own.thread]);
      expect((await resolve(pat, theirs.thread, false)).statusCode).toBe(200);
      // Their own comments only, as any member.
      expect((await edit(pat, theirs.id)).statusCode).toBe(403);
      expect((await remove(pat, theirs.id)).statusCode).toBe(403);
      expect((await edit(pat, reply.id)).statusCode).toBe(200);
      expect((await remove(pat, reply.id)).statusCode).toBe(204);
    }
    expect((await list(pat, NOTEBOOK)).statusCode).toBe(404);
    expect((await post(pat, { target: NOTEBOOK })).statusCode).toBe(404);

    // A public page is read by any signed-in caller, its comments by members only.
    await posted(ana, { target: guideAt("open"), visibility: "shared" });
    for (const send of [pat, out]) {
      expect((await send({ method: "GET", url: `${W}/guides/open` })).statusCode).toBe(200);
      expect((await list(send, guideAt("open"))).statusCode).toBe(404);
      expect((await post(send, { target: guideAt("open") })).statusCode).toBe(404);
    }

    // A page shared with another group only isn't theirs, until its audience names their group too.
    const others = (await admin("POST", "/api/groups", { name: `Others ${randomUUID()}` })).json().id;
    const places: [target: Target, setting: Target][] = [[guideAt("internal/plan"), { page: "internal/plan" }], [{ kind: "apiref", api: "hidden" }, { api: "hidden" }]];
    for (const [target, setting] of places) {
      await admin("PUT", `${W}/audience`, { ...setting, audience: "groups", groups: [others] });
      const there = await posted(ana, { target, visibility: "shared" });
      expect((await list(pat, target)).statusCode).toBe(404);
      expect((await post(pat, { target })).statusCode).toBe(404);
      await expectMissing(pat, there);
      await admin("PUT", `${W}/audience`, { ...setting, audience: "groups", groups: [others, partners] });
      expect(ids(await threads(pat, target))).toEqual([there.thread]);
      await posted(pat, { thread: there.thread });
    }
  });

  it("AC2: an anchor on an API's overview tells a group reader nothing of a hidden endpoint", async () => {
    await setup();
    const text = plainOf((await admin("GET", `${W}/collections/billing/apiref`)).json().markdown);
    const anchorOn = (quote: string): Anchor => {
      const offset = text.indexOf(quote);
      expect(offset, quote).toBeGreaterThan(0);
      const end = offset + quote.length;
      return { quote, prefix: text.slice(Math.max(0, offset - 200), offset), suffix: text.slice(end, end + 200), offset };
    };
    const seen = anchorOn("/invoices");
    expect(seen.suffix).toContain("/refunds");
    const a = await posted(ana, { target: BILLING, visibility: "shared", anchor: seen });
    const b = await posted(ana, { target: BILLING, visibility: "shared", anchor: anchorOn("/refunds") });
    const res = await list(pat, BILLING);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.body).not.toContain("/refunds");
    expect(res.json().threads).toMatchObject([{ id: a.thread, state: "open", anchor: { quote: "/invoices" } }, { id: b.thread, anchor: null }]);
    expect((await threads(ana, BILLING)).map((t) => t.anchor?.quote)).toEqual(["/invoices", "/refunds"]);
    // Nor does a try at commenting on it: it answers as any text that isn't there.
    const probe = (quote: string) => post(pat, { target: BILLING, anchor: { quote, prefix: "", suffix: "", offset: 0 } });
    const hidden = await probe("/refunds");
    expect(hidden.statusCode).toBe(400);
    expect(hidden.body).toBe((await probe("/nowhere")).body);
    expect((await probe("/invoices")).statusCode).toBe(201);
  });

  it("AC3: a member's thread is members-only unless shared, a group reader's always shared", async () => {
    await setup();
    const target = guideAt("partners/intro");
    const internal = await posted(ana, { target, text: "internal talk" });
    const shared = await posted(ana, { target, visibility: "shared" });
    const asked = await posted(ana, { target, visibility: "members" });
    const theirs = await posted(pat, { target });
    const forced = await posted(pat, { target, visibility: "members" });
    expect((await threads(ana, target)).map((t) => [t.id, t.visibility])).toEqual([
      [internal.thread, "members"], [shared.thread, "shared"], [asked.thread, "members"], [theirs.thread, "shared"], [forced.thread, "shared"],
    ]);
    const seen = await list(pat, target);
    expect(ids(seen.json().threads)).toEqual([shared.thread, theirs.thread, forced.thread]);
    expect(seen.body).not.toContain("internal talk");

    // Nor among the resolved ones.
    for (const t of [internal, shared]) expect((await resolve(ana, t.thread)).statusCode).toBe(200);
    expect(ids(await threads(pat, target, { resolved: "1" }))).toEqual([shared.thread, theirs.thread, forced.thread]);

    for (const bad of [{ target, visibility: "public" }, { target, visibility: null }, { thread: shared.thread, visibility: "shared" }]) {
      expect((await post(ana, bad)).statusCode, JSON.stringify(bad)).toBe(400);
    }
  });

  it("US-H6.6/AC4: a group reader gets counts of the shared threads on the pages they comment on only", async () => {
    await setup();
    const tree = (send: Send, of: Target) => send({ method: "GET", url: `${C}/counts?${new URLSearchParams(of).toString()}` });
    async function counts(send: Send, of: Target): Promise<Record<string, number>> {
      const res = await tree(send, of);
      expect(res.statusCode, res.body).toBe(200);
      return res.json().counts;
    }
    const guides: Target = { kind: "guide" };
    for (const path of ["partners/intro", "partners/secret", "internal/plan", "open"]) await posted(ana, { target: guideAt(path), visibility: "shared" });
    await posted(ana, { target: guideAt("partners/intro") });
    for (const endpoint of ["GET /invoices", "POST /refunds"]) await posted(ana, { target: { ...BILLING, endpoint }, visibility: "shared" });
    await posted(ana, { target: { ...BILLING, endpoint: "GET /invoices" } });
    await posted(ana, { target: BILLING, visibility: "shared" });

    expect(await counts(ana, guides)).toEqual({ "partners/intro": 2, "partners/secret": 1, "internal/plan": 1, open: 1 });
    expect(await counts(pat, guides)).toEqual({ "partners/intro": 1 });
    expect(await counts(out, guides)).toEqual({});
    expect(await counts(ana, BILLING)).toEqual({ "": 1, "GET /invoices": 2, "POST /refunds": 1 });
    expect(await counts(pat, BILLING)).toEqual({ "": 1, "GET /invoices": 1 });

    // A tree hidden from them answers as a missing one.
    const pairs: [hidden: Target, missing: Target, name: string, other: string][] = [
      [{ kind: "apiref", api: "hidden" }, { kind: "apiref", api: "nope" }, "hidden", "nope"],
      [{ kind: "apiref", api: "closed" }, { kind: "apiref", api: "nope" }, "closed", "nope"],
      [{ kind: "notebook", collection: "c" }, { kind: "notebook", collection: "nope" }, "collection c", "collection nope"],
    ];
    for (const [hidden, missing, name, other] of pairs) {
      const [a, b] = [await tree(pat, hidden), await tree(pat, missing)];
      expect(b.statusCode, b.body).toBe(404);
      expect(a.statusCode, a.body).toBe(404);
      expect(a.body.replaceAll(name, other)).toBe(b.body);
    }
    expect((await tree(hub.raw, guides)).statusCode).toBe(401);

    await share({ page: "partners/intro" }, "members");
    expect(await counts(pat, guides)).toEqual({});
  });

  it("AC4: a signed-out visitor gets 401 from every comment endpoint, and a public page holds no comment data", async () => {
    const web = await mkdtemp(join(tmpdir(), "hub-web-"));
    await writeFile(join(web, "index.html"), "<!doctype html><html><head><title>Hub</title></head><body><div id=root></div></body></html>");
    try {
      await setup({ webDir: web });
      await share({ api: "hidden" }, "public");
      const pages: [target: Target, tree: Target, path: string][] = [
        [guideAt("open"), { kind: "guide" }, "open"],
        [{ kind: "apiref", api: "hidden", endpoint: "GET /invoices" }, { kind: "apiref", api: "hidden" }, "api/hidden/GET/invoices"],
      ];
      for (const [target, tree, path] of pages) {
        const there = await posted(ana, { target, visibility: "shared", text: "a remark on it" });
        const get = (of: string, query: Target) => hub.raw({ method: "GET", url: `${W}/${of}?${new URLSearchParams(query).toString()}` });
        const calls = [
          await list(hub.raw, target), await post(hub.raw, { target }), ...(await Promise.all(byId(there).map((c) => c.send(hub.raw)))),
          await get("comments/counts", tree), await get("mentions", target), await get("mentions", { thread: there.thread }),
        ];
        for (const res of calls) {
          expect(res.statusCode, res.body).toBe(401);
          expect(res.body).not.toContain("a remark on it");
        }
        for (const url of [`/acme/${path}`, `/api/public/acme/page?path=${path}`, `/acme/${path}.md`, "/api/public/acme"]) {
          const res = await hub.raw({ method: "GET", url });
          expect(res.statusCode, `${url}: ${res.body}`).toBe(200);
          for (const secret of ["a remark on it", there.thread, there.id, "threads", "comments"]) expect(res.body, url).not.toContain(secret);
        }
        expect((await hub.raw({ method: "GET", url: `/acme/${path}` })).headers["content-type"]).toContain("text/html");
        expect(await threads(ana, target)).toHaveLength(1);
      }
    } finally {
      await rm(web, { recursive: true, force: true });
    }
  });

  it("AC5: when an audience narrows, the threads are gone at once for who lost access", async () => {
    await setup();
    /** The page's count in its tree, or the status when the tree itself isn't there. */
    const count = async (send: Send, tree: Target, page: string): Promise<number | undefined> => {
      const res = await send({ method: "GET", url: `${C}/counts?${new URLSearchParams(tree).toString()}` });
      return res.statusCode === 200 ? res.json().counts[page] : res.statusCode;
    };
    // `lost`: an API whose last readable endpoint goes is a missing one, the guides only leave the page out.
    const places: [target: Target, setting: Target, tree: Target, page: string, lost: number | undefined][] = [
      [guideAt("partners/intro"), { page: "partners/intro" }, { kind: "guide" }, "partners/intro", undefined],
      [{ ...BILLING, endpoint: "GET /invoices" }, { api: "billing", tag: "Invoices" }, BILLING, "GET /invoices", 404],
    ];
    for (const [target, setting, tree, page, lost] of places) {
      const theirs = await posted(ana, { target, visibility: "shared" });
      const own = await posted(pat, { target });
      expect(await threads(pat, target)).toHaveLength(2);
      expect(await count(pat, tree, page)).toBe(2);
      await share(setting, "members");
      expect((await list(pat, target)).statusCode).toBe(404);
      expect(await count(pat, tree, page)).toBe(lost);
      for (const t of [theirs, own]) await expectMissing(pat, t);
      expect(await threads(ana, target)).toHaveLength(2);
      expect(await count(ana, tree, page)).toBe(2);
      await share(setting, "inherit");
      expect(ids(await threads(pat, target))).toEqual([theirs.thread, own.thread]);
      expect(await count(pat, tree, page)).toBe(2);
    }
    // Leaving the group does the same.
    await admin("DELETE", `/api/groups/${partners}/members/pat@hub.test`);
    for (const [target, , tree, page, lost] of places) {
      expect((await list(pat, target)).statusCode).toBe(404);
      expect(await count(pat, tree, page)).toBe(lost);
    }
  });
});
