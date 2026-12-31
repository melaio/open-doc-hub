// UC-004 — a guide folder whose editing is limited to groups (API-FOLDER-EDITORS-SET, API-FOLDER-EDITORS-GET), checked where
// a page is saved (API-GUIDE-SAVE). H15.1: AC1, AC2, AC3, AC7, AC8, AC9. Who may call the two endpoints: roles.test.ts.
// H15.2: AC5, AC6, AC12 and deletes, on every other route that writes guides; AC4: mcp-guides.test.ts, mcp-delete.test.ts.
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Role } from "../src/auth/roles";
import type { InjectOptions } from "fastify";
import { addUser, collection, filesUnder, login, startHub, withSession, type Hub, type Send, type StartOptions } from "./hub";
import { startForges } from "./testdata/fake-forge";
import { FakeRepo } from "./testdata/fake-repo";

const INVOICES = "services/billing/invoices";
const REFUNDS = "services/billing/refunds/how-to";
const SEARCH = "services/search/query";
const PAGES = [INVOICES, REFUNDS, SEARCH, "start"];

interface Node { kind: string; path: string; editable?: boolean; children?: Node[] }

let hub: Hub;
afterEach(() => hub?.close());

/** The org admin, who made workspace w: an owner of it. */
const admin: Send = (o) => hub.app.inject(o);
const textOf = (line: string): string => `---\ntitle: A page\n---\n${line}\n`;
const urlOf = (path: string): string => `/api/workspaces/w/guides/${path}`;

async function start(pages: string[] = PAGES, options: StartOptions = {}): Promise<void> {
  hub = await startHub(undefined, options);
  await collection(hub.app);
  for (const path of pages) {
    const res = await admin({ method: "PUT", url: urlOf(path), headers: { "content-type": "text/markdown", "if-none-match": "*" }, payload: textOf("First.") });
    expect(res.statusCode, res.body).toBe(201);
  }
}

async function group(name: string): Promise<string> {
  const res = await admin({ method: "POST", url: "/api/groups", payload: { name } });
  expect(res.statusCode, res.body).toBe(201);
  return res.json().id;
}

/** A signed-in member of w with `role`, in `groups`. */
async function person(name: string, role: Role, ...groups: string[]): Promise<Send> {
  const user = await addUser(hub, `${name}@hub.test`, role);
  for (const id of groups) {
    const res = await admin({ method: "PUT", url: `/api/groups/${id}/members/${user.email}` });
    expect(res.statusCode, res.body).toBe(200);
  }
  const session = await login(hub.raw, user.email, user.password);
  return (o) => hub.raw(withSession(session, o));
}

const editorsUrl = (folder: string): string => `/api/workspaces/w/guide-editors?folder=${encodeURIComponent(folder)}`;
const put = (folder: string, groups: unknown) => admin({ method: "PUT", url: editorsUrl(folder), payload: { groups } });
/** Limits `folder` to `groups`; null removes its limit. */
async function limit(folder: string, groups: string[] | null): Promise<void> {
  const res = await put(folder, groups);
  expect(res.statusCode, res.body).toBe(200);
}
async function view(folder: string) {
  const res = await admin({ method: "GET", url: editorsUrl(folder) });
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
}

async function read(path: string, send: Send = admin): Promise<{ text: string; version: string }> {
  const res = await send({ method: "GET", url: urlOf(path) });
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
}

/** API-GUIDE-SAVE of `line` on the page's current version. */
async function save(send: Send, path: string, line: string) {
  const { version } = await read(path);
  return send({ method: "PUT", url: urlOf(path), headers: { "content-type": "text/markdown", "if-match": `"${version}"` }, payload: textOf(line) });
}

async function saves(send: Send, path: string, line: string): Promise<void> {
  const res = await save(send, path, line);
  expect(res.statusCode, res.body).toBe(200);
  expect((await read(path)).text).toBe(textOf(line));
}

/** The save answers 403 and the page stays as it was; the error. */
async function refused(send: Send, path: string): Promise<string> {
  const before = await read(path);
  const res = await save(send, path, "Not allowed.");
  expect(res.statusCode, res.body).toBe(403);
  expect(await read(path)).toEqual(before);
  return res.json().error;
}

/** The request answers 403 with the groups that may edit services/billing, and no file of the hub comes, goes or moves. */
async function denied(send: Send, opts: InjectOptions): Promise<void> {
  const before = await filesUnder(hub.dataDir);
  const res = await send(opts);
  expect(res.statusCode, `${opts.method} ${String(opts.url)}: ${res.body}`).toBe(403);
  expect(res.json().error).toBe("only Billing team and owners edit services/billing");
  expect(await filesUnder(hub.dataDir)).toEqual(before);
}

async function allowed(send: Send, opts: InjectOptions, code = 200) {
  const res = await send(opts);
  expect(res.statusCode, `${opts.method} ${String(opts.url)}: ${res.body}`).toBe(code);
  return res;
}

/** API-GUIDE-MOVE */
const move = (from: string, to: string): InjectOptions => ({ method: "POST", url: "/api/workspaces/w/guides/move", payload: { from, to } });
/** API-GUIDE-DELETE of a page, on its current version. */
const removal = async (path: string): Promise<InjectOptions> =>
  ({ method: "DELETE", url: urlOf(path), headers: { "if-match": `"${(await read(path)).version}"` } });
const trashed = async (send: Send): Promise<{ id: string; path: string }[]> => (await allowed(send, { method: "GET", url: "/api/trash" })).json().items;

/** services/billing limited to Billing team; an editor in that group and one outside it. */
async function limited(): Promise<{ billing: string; inside: Send; outside: Send }> {
  await start();
  const billing = await group("Billing team");
  const inside = await person("inside", "editor", billing);
  const outside = await person("outside", "editor");
  await limit("services/billing", [billing]);
  return { billing, inside, outside };
}

describe("UC-004 limit who edits a folder", () => {
  it("AC1: an editor in the folder's group saves a page there, one outside it is refused, and both still read it", async () => {
    await start();
    const billing = await group("Billing team");
    const inside = await person("inside", "editor", billing);
    const outside = await person("outside", "editor");
    await limit("services/billing", [billing]);

    expect(await refused(outside, INVOICES)).toBe("only Billing team and owners edit services/billing");
    await saves(inside, INVOICES, "By the team.");
    for (const send of [inside, outside]) expect((await read(INVOICES, send)).text).toBe(textOf("By the team."));
    // A new page there is a write too; a folder without a limit is edited as before.
    const added = await outside({ method: "PUT", url: urlOf("services/billing/new"), headers: { "content-type": "text/markdown", "if-none-match": "*" }, payload: textOf("New.") });
    expect(added.statusCode, added.body).toBe(403);
    expect((await admin({ method: "GET", url: urlOf("services/billing/new") })).statusCode).toBe(404);
    await saves(outside, SEARCH, "By anyone.");
    await saves(admin, INVOICES, "By an owner.");
  });

  it("AC2: the nearest folder's groups count, for every page below it, and replace those of the folder above", async () => {
    await start();
    const billing = await group("Billing team");
    const platform = await group("Platform");
    const biller = await person("biller", "editor", billing);
    const platformer = await person("platformer", "editor", platform);
    await limit("services", [platform]);
    await limit("services/billing", [billing]);

    await refused(platformer, INVOICES);
    await refused(platformer, REFUNDS);
    await saves(platformer, SEARCH, "By Platform.");
    await saves(biller, INVOICES, "By Billing.");
    await saves(biller, REFUNDS, "By Billing.");
    await refused(biller, SEARCH);
  });

  it("AC3: once the owner removes the limit the folder follows the one above, else every editor edits it on the next request", async () => {
    await start();
    const billing = await group("Billing team");
    const platform = await group("Platform");
    const platformer = await person("platformer", "editor", platform);
    const outside = await person("outside", "editor");
    await limit("services", [platform]);
    await limit("services/billing", [billing]);
    await refused(outside, INVOICES);
    await refused(platformer, INVOICES);

    await limit("services/billing", null);
    await saves(platformer, INVOICES, "By Platform.");
    await refused(outside, INVOICES);

    await limit("services", null);
    await saves(outside, INVOICES, "By anyone.");
  });

  it("AC7: a deleted group leaves the folder to the groups left, and to owners only when none is", async () => {
    await start();
    const billing = await group("Billing team");
    const platform = await group("Platform");
    const biller = await person("biller", "editor", billing);
    const platformer = await person("platformer", "editor", platform);
    const outside = await person("outside", "editor");
    const owner = await person("owner", "owner");
    await limit("services/billing", [billing, platform]);
    await saves(platformer, INVOICES, "By Platform.");
    const remove = async (id: string) => expect((await admin({ method: "DELETE", url: `/api/groups/${id}` })).statusCode).toBe(204);

    await remove(platform);
    await refused(platformer, INVOICES);
    await saves(biller, INVOICES, "By Billing.");

    await remove(billing);
    for (const send of [biller, platformer, outside]) await refused(send, INVOICES);
    await saves(owner, INVOICES, "By an owner.");
    expect(await view("services/billing")).toMatchObject({ own: [], effective: [], from: "services/billing" });
  });

  it("AC8: a viewer in the folder's group can't save there: a group only narrows who edits", async () => {
    await start();
    const billing = await group("Billing team");
    const viewer = await person("viewer", "viewer", billing);
    const inside = await person("inside", "editor", billing);
    const outside = await person("outside", "editor");
    await limit("services/billing", [billing]);

    await refused(viewer, INVOICES);
    // The limit is on: it is the role that the viewer lacks, and the group that the editor outside lacks.
    await saves(inside, INVOICES, "By the team.");
    await refused(outside, INVOICES);
  });

  it("AC9: a commit pushed from elsewhere changes a page of a limited folder when it is pulled", async () => {
    const root = await mkdtemp(join(tmpdir(), "beepost-hub-editors-"));
    const forges = await startForges();
    try {
      const repo = new FakeRepo(forges.github, root);
      await repo.init({ "README.md": "# Docs\n" });
      // The branch the workspace follows: FakeRepo pushes later commits to it.
      const branch = await repo.open(1, { [`${INVOICES}.md`]: textOf("First.") });
      await start([], forges.options);
      const attached = await admin({ method: "PUT", url: "/api/workspaces/w/source", payload: { url: repo.url, branch: branch.source, credential: "none" } });
      expect(attached.statusCode, attached.body).toBe(200);
      const billing = await group("Billing team");
      const outside = await person("outside", "editor");
      await limit("services/billing", [billing]);
      await refused(outside, INVOICES);

      const head = await repo.push(branch, { [`${INVOICES}.md`]: textOf("From a laptop.") });
      const pulled = await outside({ method: "POST", url: "/api/workspaces/w/source/pull" });
      expect(pulled.statusCode, pulled.body).toBe(200);
      expect(pulled.json()).toMatchObject({ result: "updated", head });
      expect((await read(INVOICES)).text).toBe(textOf("From a laptop."));
      // The pull doesn't lift the limit.
      await refused(outside, INVOICES);
    } finally {
      await forges.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it("AC5: an editor outside the group is refused an image, a new folder and a restore from the trash there", async () => {
    const { inside, outside } = await limited();
    const upload: InjectOptions = {
      method: "POST", url: `/api/workspaces/w/guide-assets?page=${encodeURIComponent(INVOICES)}&name=shot.png`,
      headers: { "content-type": "image/png" }, payload: Buffer.from("89504e470d0a1a0a", "hex"),
    };
    const folder: InjectOptions = { method: "POST", url: "/api/workspaces/w/guides", payload: { kind: "folder", parent: "services/billing", title: "Archive" } };
    await denied(outside, upload);
    await denied(outside, folder);

    await allowed(admin, await removal(INVOICES), 204);
    await allowed(outside, await removal("start"), 204);
    const items = await trashed(outside);
    const restore = (path: string, name?: string): InjectOptions =>
      ({ method: "POST", url: `/api/trash/${items.find((i) => i.path === path)!.id}/restore`, payload: name ? { name } : {} });
    await denied(outside, restore(INVOICES));
    // A page from elsewhere restored into the folder is a write there too.
    await denied(outside, restore("start", "services/billing/start"));
    // So is taking the folder's page out of it by restoring it elsewhere.
    await denied(outside, restore(INVOICES, "invoices"));
    expect((await trashed(outside)).map((i) => i.path).sort()).toEqual([INVOICES, "start"]);

    await allowed(inside, restore(INVOICES));
    expect((await read(INVOICES)).text).toBe(textOf("First."));
    await allowed(inside, upload, 201);
    await allowed(inside, folder, 201);
    await allowed(outside, restore("start"));
  });

  it("AC6: an editor outside the group moves no page into the folder, out of it or within it, and the pages stay", async () => {
    const { inside, outside } = await limited();
    const before = [await read("start"), await read(INVOICES)];
    await denied(outside, move("start", "services/billing/start"));
    await denied(outside, move(INVOICES, "invoices"));
    await denied(outside, move(INVOICES, "services/billing/bills"));
    expect([await read("start"), await read(INVOICES)]).toEqual(before);

    await allowed(inside, move("start", "services/billing/start"));
    await allowed(inside, move(INVOICES, "invoices"));
    await allowed(outside, move(SEARCH, "query"));
  });

  it("AC6: nor a folder, in or out, nor one that holds the limited folder", async () => {
    const { outside } = await limited();
    await denied(outside, move("services/search", "services/billing/search"));
    await denied(outside, move("services/billing/refunds", "refunds"));
    await denied(outside, move("services/billing", "billing"));
    await denied(outside, move("services", "products"));
    for (const path of PAGES) expect((await read(path)).text).toBe(textOf("First."));

    await allowed(outside, move("services/search", "search"));
  });

  it("AC12: a limit goes with its folder when an owner renames it, or moves the folder above", async () => {
    const { billing, inside, outside } = await limited();
    const owner = await person("owner", "owner");
    const groups = [{ id: billing, name: "Billing team" }];

    await allowed(owner, move("services/billing", "services/payments"));
    expect(await view("services/payments")).toEqual({ folder: "services/payments", own: groups, effective: groups, from: "services/payments" });
    expect(await refused(outside, "services/payments/invoices")).toBe("only Billing team and owners edit services/payments");
    await saves(inside, "services/payments/invoices", "By the team.");

    await allowed(owner, move("services", "products"));
    expect(await view("products/payments")).toEqual({ folder: "products/payments", own: groups, effective: groups, from: "products/payments" });
    await refused(outside, "products/payments/refunds/how-to");
    await saves(outside, "products/search/query", "By anyone.");

    // The limit left the old path: a new folder there has none.
    const again: InjectOptions = { method: "PUT", url: urlOf(INVOICES), headers: { "content-type": "text/markdown", "if-none-match": "*" }, payload: textOf("New.") };
    await allowed(outside, again, 201);
    expect(await view("services/billing")).toEqual({ folder: "services/billing", own: null, effective: null, from: null });
  });

  it("E1: an editor outside the group deletes no page and no empty folder there", async () => {
    const { inside, outside } = await limited();
    const made = await allowed(admin, { method: "POST", url: "/api/workspaces/w/guides", payload: { kind: "folder", parent: "services/billing", title: "Archive" } }, 201);
    expect(made.json().path).toBe("services/billing/archive/index");
    // A folder without a page of its own, as a repository may leave one.
    await mkdir(join(hub.dataDir, "w", "guides", "services", "billing", "bare"));
    const page = await removal(INVOICES);
    const folder = (name: string): InjectOptions => ({ method: "DELETE", url: `${urlOf(`services/billing/${name}`)}?kind=folder` });
    await denied(outside, page);
    await denied(outside, folder("archive"));
    await denied(outside, folder("bare"));
    expect(await trashed(admin)).toEqual([]);

    // Each was still there to delete.
    for (const opts of [page, folder("archive"), folder("bare")]) await allowed(inside, opts, 204);
  });
});

describe("H15.1 a folder's editors in the API", () => {
  it("API-FOLDER-EDITORS-SET and API-FOLDER-EDITORS-GET answer the folder's own groups, the effective ones and where they come from", async () => {
    await start();
    const billing = await group("Billing team");
    const groups = [{ id: billing, name: "Billing team" }];
    const own = { folder: "services/billing", own: groups, effective: groups, from: "services/billing" };
    const set = await put("services/billing", [billing]);
    expect(set.statusCode, set.body).toBe(200);
    expect(set.json()).toEqual(own);
    expect(await view("services/billing")).toEqual(own);
    expect(await view("services/billing/refunds")).toEqual({ folder: "services/billing/refunds", own: null, effective: groups, from: "services/billing" });
    expect(await view("services")).toEqual({ folder: "services", own: null, effective: null, from: null });

    // Refused input leaves the limit as it was.
    expect((await put("services/billing", ["no-such-group"])).statusCode).toBe(400);
    expect((await put("services/billing", "Billing team")).statusCode).toBe(400);
    expect((await put("services/nowhere", [billing])).statusCode).toBe(404);
    expect(await view("services/billing")).toEqual(own);
  });

  it("API-GUIDE-TREE marks the folders and pages the caller can't edit with editable: false, and no other", async () => {
    await start();
    const billing = await group("Billing team");
    const inside = await person("inside", "editor", billing);
    const outside = await person("outside", "editor");
    await limit("services/billing", [billing]);
    const marked = async (send: Send): Promise<string[]> => {
      const res = await send({ method: "GET", url: "/api/workspaces/w/guides" });
      expect(res.statusCode, res.body).toBe(200);
      const walk = (nodes: Node[]): string[] => nodes.flatMap((n) => [...(n.editable === false ? [n.path] : []), ...walk(n.children ?? [])]);
      return walk(res.json().tree).sort();
    };
    expect(await marked(outside)).toEqual(["services/billing", INVOICES, "services/billing/refunds", REFUNDS].sort());
    expect(await marked(inside)).toEqual([]);
    expect(await marked(admin)).toEqual([]);
  });
});
