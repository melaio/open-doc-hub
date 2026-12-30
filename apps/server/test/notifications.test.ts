// US-H6.5/AC1–AC4 — who a mention is suggested and notified to, replies, and the caller's list of notifications.
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { addUser, ADMIN, collection, fixture, login, setRole, startHub, withSession, type Hub, type Send } from "./hub";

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
interface Person { id: string; email: string; send: Send }
interface Notice { id: string; kind: string; workspace: string; target: Target; thread: string; comment: string; from: { name: string } | null; read: boolean }

const guideAt = (path: string): Target => ({ kind: "guide", path });
const INTRO = guideAt("partners/intro");
const PLAN = guideAt("internal/plan");
const NOTEBOOK: Target = { kind: "notebook", collection: "c", file: "base.json" };
const INVOICES: Target = { kind: "apiref", api: "billing", endpoint: "GET /invoices" };
const REFUNDS: Target = { kind: "apiref", api: "billing", endpoint: "POST /refunds" };

let hub: Hub;
/** ana, ben: viewers of acme; pat: in group Partners and in no workspace; out: in no group and no workspace. */
let ana: Person, ben: Person, pat: Person, out: Person;
let partners = "";
afterEach(() => hub?.close());

async function admin(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: Record<string, unknown> | string, headers: Record<string, string> = {}) {
  const res = await hub.app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload }) });
  expect(res.statusCode, `${method} ${url}: ${res.body}`).toBeLessThan(300);
  return res;
}

async function person(email: string, role?: "viewer"): Promise<Person> {
  const user = await addUser(hub, email, role, "acme");
  const session = await login(hub.raw, user.email, user.password);
  return { id: user.id, email, send: (o) => hub.raw(withSession(session, o)) };
}

const share = (target: Target, audience: string) =>
  admin("PUT", `${W}/audience`, { ...target, audience, ...(audience === "groups" ? { groups: [partners] } : {}) });

/** Workspace acme: folder partners and API billing but its tag folder Refunds are for Partners, the rest for members. */
async function setup(): Promise<void> {
  hub = await startHub(undefined, { publicDocs: true, commentRateLimit: 10_000 });
  await collection(hub.app, "acme", "c");
  for (const path of ["partners/intro", "internal/plan", "open"]) {
    await admin("PUT", `${W}/guides/${path}`, `---\ntitle: ${path}\n---\nHello\n`, { "content-type": "text/markdown", "if-none-match": "*" });
  }
  await admin("POST", `${W}/collections/c/notebooks?file=base.json`, fixture("example-get.json").toString(), { "content-type": "application/json" });
  await admin("POST", `${W}/collections`, { name: "billing" });
  await admin("POST", `${W}/collections/billing/openapi/apply`, { text: SPEC });
  ana = await person("ana@hub.test", "viewer");
  ben = await person("ben@hub.test", "viewer");
  pat = await person("pat@hub.test");
  out = await person("out@hub.test");
  partners = (await admin("POST", "/api/groups", { name: `Partners ${randomUUID()}` })).json().id;
  await admin("PUT", `/api/groups/${partners}/members/pat@hub.test`);
  await share({ folder: "partners" }, "groups");
  await share({ page: "open" }, "public");
  await share({ api: "billing" }, "groups");
  await share({ api: "billing", tag: "Refunds" }, "members");
}

async function posted(by: Person, payload: Record<string, unknown>): Promise<{ id: string; thread: string; text: string; mentions?: { id: string; name: string }[] }> {
  const res = await by.send({ method: "POST", url: C, payload: { text: "hello", ...payload } });
  expect(res.statusCode, res.body).toBe(201);
  return res.json();
}
const at = (...people: { id: string }[]) => `Hi ${people.map((p) => `@[${p.id}]`).join(" and ")}, is this true?`;

async function inbox(of: Person): Promise<{ unread: number; notifications: Notice[] }> {
  const res = await of.send({ method: "GET", url: "/api/notifications" });
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
}
const about = async (of: Person) => (await inbox(of)).notifications.map((n) => [n.kind, n.comment]);
const read = (by: Person, payload: Record<string, unknown>) => by.send({ method: "POST", url: "/api/notifications/read", payload });

const suggest = (by: Person, query: Target) => by.send({ method: "GET", url: `${W}/mentions?${new URLSearchParams(query).toString()}` });
async function names(by: Person, query: Target): Promise<string[]> {
  const res = await suggest(by, query);
  expect(res.statusCode, res.body).toBe(200);
  return res.json().users.map((u: { name: string }) => u.name);
}

describe("US-H6.5 mentions and notifications", () => {
  it("AC1: suggests only who reads the page and the thread, by name or email prefix", async () => {
    await setup();
    // A new thread is members-only unless shared; the caller isn't suggested to themselves.
    expect(await names(ana, INTRO)).toEqual(["admin", "ben"]);
    expect(await names(ana, { ...INTRO, visibility: "shared" })).toEqual(["admin", "ben", "pat"]);
    for (const target of [PLAN, NOTEBOOK, REFUNDS, guideAt("open")]) {
      expect(await names(ana, { ...target, visibility: "shared" }), JSON.stringify(target)).toEqual(["admin", "ben"]);
    }
    expect(await names(ana, { ...INVOICES, visibility: "shared" })).toEqual(["admin", "ben", "pat"]);

    // In a thread, who reads that one.
    const internal = await posted(ana, { target: INTRO });
    const shared = await posted(ana, { target: INTRO, visibility: "shared" });
    expect(await names(ana, { thread: internal.thread })).toEqual(["admin", "ben"]);
    expect(await names(ana, { thread: shared.thread })).toEqual(["admin", "ben", "pat"]);

    // A name's prefix, or an email's, whatever the case.
    await admin("PATCH", `/api/users/${ben.id}`, { name: "Zoé Martin" });
    expect(await names(ana, { ...INTRO, q: "ZOÉ" })).toEqual(["Zoé Martin"]);
    expect(await names(ana, { ...INTRO, q: "ben@" })).toEqual(["Zoé Martin"]);
    expect(await names(ana, { ...INTRO, q: "martin" })).toEqual([]);
    expect((await suggest(ana, { ...INTRO, q: "ben" })).json().users).toEqual([{ id: ben.id, name: "Zoé Martin", email: ben.email }]);

    // A group reader: the same people on a page they read, without their emails; the 404 of a missing page or thread elsewhere.
    expect((await suggest(pat, { ...INTRO, q: "zo" })).json().users).toEqual([{ id: ben.id, name: "Zoé Martin" }]);
    for (const [hidden, missing] of [[PLAN, guideAt("nope")], [{ thread: internal.thread }, { thread: "nope" }]] as [Target, Target][]) {
      const a = await suggest(pat, hidden);
      const b = await suggest(pat, missing);
      expect([a.statusCode, b.statusCode]).toEqual([404, 404]);
      expect(a.body.replace("internal/plan", "nope").replace(internal.thread, "nope")).toBe(b.body);
    }

    // A disabled user reads nothing.
    await admin("PATCH", `/api/users/${ben.id}`, { disabled: true });
    expect(await names(ana, INTRO)).toEqual(["admin"]);
  });

  it("AC1: suggests at most 10", async () => {
    await setup();
    for (let i = 10; i < 22; i++) await addUser(hub, `user${i}@hub.test`, "viewer", "acme");
    expect(await names(ana, { ...INTRO, q: "user" })).toEqual(Array.from({ length: 10 }, (_, i) => `user${i + 10}`));
  });

  it("AC2: a mention notifies who may read the thread, once, and no one else", async () => {
    await setup();
    const one = await posted(ana, { target: INTRO, text: at(ben, ben, pat, out, ana, { id: randomUUID() }) });
    expect((await inbox(ben)).notifications).toEqual([{
      id: expect.any(String), kind: "mention", workspace: "acme", target: INTRO, thread: one.thread, comment: one.id,
      from: { id: ana.id, name: "ana" }, createdAt: expect.any(String), read: false,
    }]);
    // The thread is members-only: not pat, nor someone outside, nor the author themselves.
    for (const p of [pat, out, ana]) expect((await inbox(p)).notifications).toEqual([]);

    const shared = await posted(ana, { target: INTRO, visibility: "shared", text: at(pat) });
    expect(await about(pat)).toEqual([["mention", shared.id]]);
    // A page they don't read, in a reply too.
    const plan = await posted(ana, { target: PLAN, visibility: "shared", text: at(pat) });
    await posted(ben, { thread: plan.thread, text: at(pat, out) });
    expect(await about(pat)).toEqual([["mention", shared.id]]);
    // Sharing the page later doesn't bring back what was never sent.
    await share({ page: "internal/plan" }, "groups");
    expect(await about(pat)).toEqual([["mention", shared.id]]);

    // An edit notifies who it adds, and no one twice.
    const edited = await posted(ana, { target: PLAN, text: "nobody yet" });
    for (const text of [at(ben), `${at(ben)} Really?`]) {
      const res = await ana.send({ method: "PATCH", url: `${C}/${edited.id}`, payload: { text } });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().mentions).toEqual([{ id: ben.id, name: "ben" }]);
    }
    expect((await about(ben)).filter(([, id]) => id === edited.id)).toEqual([["mention", edited.id]]);
  });

  it("AC2: a mention is stored as the user's id and listed with their current name", async () => {
    await setup();
    const made = await posted(ana, { target: INTRO, text: at(ben) });
    expect(made).toMatchObject({ text: at(ben), mentions: [{ id: ben.id, name: "ben" }] });
    await admin("PATCH", `/api/users/${ben.id}`, { name: "Benoît" });
    const res = await ana.send({ method: "GET", url: `${C}?${new URLSearchParams(INTRO).toString()}` });
    expect(res.json().threads[0].comments[0]).toMatchObject({ text: at(ben), mentions: [{ id: ben.id, name: "Benoît" }] });
  });

  it("AC3: a reply notifies the authors of the earlier comments, not its own author", async () => {
    await setup();
    const first = await posted(ana, { target: INTRO, visibility: "shared" });
    const second = await posted(pat, { thread: first.thread });
    expect(await about(ana)).toEqual([["reply", second.id]]);
    const third = await posted(ana, { thread: first.thread });
    const fourth = await posted(ben, { thread: first.thread, text: at(pat) });
    expect(await about(ana)).toEqual([["reply", fourth.id], ["reply", second.id]]);
    // Mentioned and an author: one, the mention.
    expect(await about(pat)).toEqual([["mention", fourth.id], ["reply", third.id]]);
    expect(await about(ben)).toEqual([]);
    // A deleted comment takes its notifications along.
    expect((await ben.send({ method: "DELETE", url: `${C}/${fourth.id}` })).statusCode).toBe(204);
    expect(await about(ana)).toEqual([["reply", second.id]]);
    expect(await about(pat)).toEqual([["reply", third.id]]);
    // Who can no longer read the page isn't told.
    await share({ folder: "partners" }, "members");
    await posted(ana, { thread: first.thread });
    await share({ folder: "partners" }, "groups");
    expect(await about(pat)).toEqual([["reply", third.id]]);
  });

  it("AC4: lists the caller's own newest first with the unread count, and marks one or all read", async () => {
    await setup();
    const made = [];
    for (const target of [INTRO, NOTEBOOK, INVOICES]) made.push(await posted(ana, { target, text: at(ben) }));
    const box = await inbox(ben);
    expect(box.unread).toBe(3);
    expect(box.notifications.map((n) => n.comment)).toEqual(made.map((m) => m.id).reverse());
    expect(box.notifications.map((n) => n.target)).toEqual([INVOICES, NOTEBOOK, INTRO]);

    const one = box.notifications[1]!;
    const res = await read(ben, { id: one.id });
    expect([res.statusCode, res.json()]).toEqual([200, { unread: 2 }]);
    expect((await read(ben, { id: one.id })).json()).toEqual({ unread: 2 });
    expect((await inbox(ben)).notifications.map((n) => n.read)).toEqual([false, true, false]);
    // Someone else's is missing.
    expect((await read(ana, { id: one.id })).statusCode).toBe(404);
    for (const bad of [{}, { all: false }, { id: 1 }, { id: one.id, all: true }]) expect((await read(ben, bad)).statusCode, JSON.stringify(bad)).toBe(400);
    expect((await read(ben, { all: true })).json()).toEqual({ unread: 0 });
    const after = await inbox(ben);
    expect([after.unread, after.notifications.every((n) => n.read)]).toEqual([0, true]);
  });

  it("AC4: the list stops at 50, the unread count doesn't", async () => {
    await setup();
    const { thread } = await posted(ana, { target: INTRO, text: at(ben) });
    let last = "";
    for (let i = 0; i < 51; i++) last = (await posted(ana, { thread, text: at(ben) })).id;
    const box = await inbox(ben);
    expect([box.unread, box.notifications.length, box.notifications[0]!.comment]).toEqual([52, 50, last]);
    expect((await read(ben, { all: true })).json()).toEqual({ unread: 0 });
  });

  it("AC4: one whose page or thread the caller can no longer read is in neither the list, the count nor what is marked", async () => {
    await setup();
    const intro = await posted(ana, { target: INTRO, visibility: "shared", text: at(pat) });
    const invoices = await posted(ana, { target: INVOICES, visibility: "shared", text: at(pat) });
    const [, hidden] = (await inbox(pat)).notifications;
    expect(hidden!.comment).toBe(intro.id);

    await share({ folder: "partners" }, "members");
    expect((await inbox(pat)).unread).toBe(1);
    expect(await about(pat)).toEqual([["mention", invoices.id]]);
    const gone = await read(pat, { id: hidden!.id });
    const missing = await read(pat, { id: "nope" });
    expect([gone.statusCode, missing.statusCode]).toEqual([404, 404]);
    expect(gone.body.replace(hidden!.id, "nope")).toBe(missing.body);
    expect((await read(pat, { all: true })).json()).toEqual({ unread: 0 });
    // Shared again, it is back and still unread.
    await share({ folder: "partners" }, "groups");
    expect((await inbox(pat)).notifications.map((n) => [n.comment, n.read])).toEqual([[invoices.id, true], [intro.id, false]]);

    // Out of the group, nothing is left; the same for a member who leaves the workspace.
    await admin("DELETE", `/api/groups/${partners}/members/pat@hub.test`);
    expect(await inbox(pat)).toEqual({ unread: 0, notifications: [] });
    await posted(ana, { target: PLAN, text: at(ben) });
    expect((await inbox(ben)).unread).toBe(1);
    await admin("DELETE", `${W}/members/ben@hub.test`);
    expect(await inbox(ben)).toEqual({ unread: 0, notifications: [] });
    await setRole(hub, "ben@hub.test", "viewer", "acme");
    expect((await inbox(ben)).unread).toBe(1);
    // A member who becomes a group reader no longer reads the members-only thread of a page they still read.
    await posted(ana, { target: INTRO, text: at(ben) });
    await admin("PUT", `/api/groups/${partners}/members/ben@hub.test`);
    await admin("DELETE", `${W}/members/ben@hub.test`);
    expect(await inbox(ben)).toEqual({ unread: 0, notifications: [] });
  });

  it("AC4: a page in the trash hides its notifications until it is restored", async () => {
    await setup();
    const made = [await posted(ana, { target: NOTEBOOK, text: at(ben) }), await posted(ana, { target: INTRO, text: at(ben) })];
    await admin("DELETE", `${W}/collections/c`);
    expect(await about(ben)).toEqual([["mention", made[1]!.id]]);
    const items = (await admin("GET", "/api/trash")).json().items as { id: string; name: string }[];
    await admin("POST", `/api/trash/${items.find((i) => i.name === "c")!.id}/restore`);
    expect(await about(ben)).toEqual([["mention", made[1]!.id], ["mention", made[0]!.id]]);
    // An org admin, a member nowhere, is notified as a reader of everything.
    const root = (await admin("GET", "/api/users")).json().users.find((u: { email: string }) => u.email === ADMIN.email) as { id: string };
    const toRoot = await posted(ana, { target: PLAN, text: at(root) });
    expect((await admin("GET", "/api/notifications")).json().notifications[0].comment).toBe(toRoot.id);
  });
});
