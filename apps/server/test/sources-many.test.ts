// H14.2 — a repository attached at a folder of the guides (API-SOURCE-SET with mount), seen in the content tree
// (API-GUIDE-TREE): beside the root's repository and the workspace's own pages, and refused or asked about when the folder
// is taken, has pages or is shared. H14.3 — one of them detached (API-SOURCE-DELETE) and all of them listed
// (API-SOURCE-LIST). H14.8 — a list of them attached at once (API-SOURCE-SET-MANY). The criteria are those of UC-002.
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { addUser, filesUnder, login, startHub, withSession, type Hub, type Send } from "./hub";
import { SHARED_TOKEN, startGitRemote, type GitRemote } from "./testdata/git-remote";
import { docsSources, workspaceIds } from "./testdata/older-sources";

interface Node { kind: string; path: string; title: string; page?: string; children?: Node[] }
interface Trashed { id: string; kind: string; name: string; workspace: string }
/** A source of API-SOURCE-LIST. onDetach: what a detach does with its pages. */
interface Listed { id: string; mount: string; url: string; credential: string; lastError: string | null; attachedAt: string | null; onDetach: "keep" | "trash" }

const BILLING = "services/billing";
const BILLING_PAGES = [`${BILLING}/api/refunds`, `${BILLING}/index`, `${BILLING}/invoices`];

let remote: GitRemote;
let hub: Hub;
const admin: Send = (o) => hub.app.inject(o);

async function workspace(name: string): Promise<void> {
  const res = await admin({ method: "POST", url: "/api/workspaces", payload: { name } });
  expect(res.statusCode, res.body).toBe(201);
}
async function ownPage(ws: string, path: string): Promise<void> {
  const res = await admin({
    method: "PUT", url: `/api/workspaces/${ws}/guides/${path}`, headers: { "content-type": "text/markdown", "if-none-match": "*" }, payload: `# ${path}\n`,
  });
  expect(res.statusCode, res.body).toBe(201);
}
/** API-SOURCE-SET of repo `name` at the folder `mount`. */
const attach = (ws: string, mount: string, name: string, more: Record<string, unknown> = {}) =>
  admin({ method: "PUT", url: `/api/workspaces/${ws}/sources`, payload: { mount, url: remote.url(name), credential: "none", ...more } });
async function attached(ws: string, mount: string, name: string, more: Record<string, unknown> = {}): Promise<void> {
  const res = await attach(ws, mount, name, more);
  expect(res.statusCode, res.body).toBe(200);
}
/** A repository at the root, by the path that means the root. */
async function attachedRoot(ws: string, name: string): Promise<void> {
  const res = await admin({ method: "PUT", url: `/api/workspaces/${ws}/source`, payload: { url: remote.url(name), credential: "none" } });
  expect(res.statusCode, res.body).toBe(200);
}
async function tree(ws: string, send: Send = admin): Promise<Node[]> {
  const res = await send({ method: "GET", url: `/api/workspaces/${ws}/guides` });
  expect(res.statusCode, res.body).toBe(200);
  return res.json().tree;
}
async function textOf(ws: string, path: string): Promise<string> {
  const res = await admin({ method: "GET", url: `/api/workspaces/${ws}/guides/${path}` });
  expect(res.statusCode, res.body).toBe(200);
  return res.json().text;
}
/** The paths of every page, a folder's own page included. */
const pages = (nodes: Node[]): string[] =>
  nodes.flatMap((n) => (n.kind === "page" ? [n.path] : [...(n.page === undefined ? [] : [n.page]), ...pages(n.children ?? [])]));
const under = (folder: string, paths: string[]): string[] => paths.filter((p) => p.startsWith(`${folder}/`)).sort();
/** Every page and folder in the tree's order, without what is at `mount`. */
const outside = (mount: string, nodes: Node[]): Omit<Node, "children">[] =>
  nodes.filter((n) => n.path !== mount).flatMap(({ children, ...n }) => [n, ...outside(mount, children ?? [])]);
async function trashedPages(ws: string): Promise<Trashed[]> {
  const res = await admin({ method: "GET", url: "/api/trash" });
  expect(res.statusCode, res.body).toBe(200);
  return (res.json().items as Trashed[]).filter((i) => i.workspace === ws && i.kind === "guide");
}
const trashed = async (ws: string): Promise<string[]> => (await trashedPages(ws)).map((i) => i.name).sort();
/** API-SOURCE-LIST. */
async function listed(ws: string, send: Send = admin): Promise<Listed[]> {
  const res = await send({ method: "GET", url: `/api/workspaces/${ws}/sources` });
  expect(res.statusCode, res.body).toBe(200);
  return res.json().sources;
}
async function listedAt(ws: string, mount: string): Promise<Listed> {
  const found = (await listed(ws)).find((s) => s.mount === mount);
  expect(found, `a source at "${mount}"`).toBeDefined();
  return found!;
}
/** API-SOURCE-DELETE of source `id`. */
const detach = (ws: string, id: string, confirm = false) =>
  admin({ method: "DELETE", url: `/api/workspaces/${ws}/sources/${id}${confirm ? "?confirm=true" : ""}` });
/** The stored row of the source at `mount`. */
async function rowAt(ws: string, mount: string) {
  const { database } = hub.app.store;
  const id = (await workspaceIds(database))[ws];
  const row = (await docsSources(database)).find((r) => r.workspace_id === id && r.mount === mount);
  expect(row, `a row at "${mount}"`).toBeDefined();
  return row!;
}
/** All that an attach which didn't happen leaves as it was: the tree, the attached repositories, the files and the trash. */
async function state(ws: string) {
  const { database } = hub.app.store;
  const id = (await workspaceIds(database))[ws];
  const sources = (await docsSources(database)).filter((r) => r.workspace_id === id).sort((a, b) => (a.mount < b.mount ? -1 : 1));
  return { tree: await tree(ws), sources, files: await filesUnder(join(hub.dataDir, ws)), trash: await trashed(ws) };
}
async function share(ws: string, folder: string, setting: Record<string, unknown>): Promise<void> {
  const res = await admin({ method: "PUT", url: `/api/workspaces/${ws}/audience`, payload: { folder, ...setting } });
  expect(res.statusCode, res.body).toBe(200);
}
async function audienceOf(ws: string, page: string): Promise<string> {
  const res = await admin({ method: "GET", url: `/api/workspaces/${ws}/audience?page=${encodeURIComponent(page)}` });
  expect(res.statusCode, res.body).toBe(200);
  return res.json().effective.audience;
}

beforeAll(async () => {
  remote = await startGitRemote();
  await remote.repo("team", {
    "index.md": "# Team docs\n", "onboarding.md": "# Onboarding\n", "services/overview.md": "# All services\n",
  });
  // Of its own: the pages restored in the hub are pushed to it.
  await remote.repo("team-restored", { "index.md": "# Team docs\n", "services/overview.md": "# All services\n" });
  await remote.repo("team-with-billing", { "index.md": "# Team docs\n", "services/billing/runbook.md": "# Billing runbook\n" });
  await remote.repo("billing", { "index.md": "# Billing\n", "invoices.md": "# Invoices\n", "api/refunds.md": "# Refunds\n" });
  await remote.repo("billing-in-docs", {
    "README.md": "# Not a guide: outside docs/\n",
    "docs/index.md": "# Billing\n", "docs/invoices.md": "# Invoices\n", "docs/api/refunds.md": "# Refunds\n\n[Invoices](../invoices.md)\n", "docs/api/img/flow.png": "png",
  });
  await remote.repo("a", { "a-guide.md": "# Guide of A\n" });
  await remote.repo("b", { "b-guide.md": "# Guide of B\n" });
  await remote.repo("locked/billing", { "index.md": "# Billing\n", "invoices.md": "# Invoices\n", "api/refunds.md": "# Refunds\n" });
  await remote.repo("locked/payments", { "fees.md": "# Fees\n" });
  await remote.repo("big", { "index.md": "# Big\n", "blob.bin": randomBytes(3 * 1024 * 1024) });
  hub = await startHub(undefined, { publicDocs: true, git: { allowPrivate: true, caFile: remote.caFile, maxMb: 1, pullInterval: 0 } });
}, 60_000);

afterAll(async () => {
  await hub?.close();
  await remote?.close();
});

describe("H14.2 API-SOURCE-SET at a folder, API-GUIDE-TREE", () => {
  it("UC-002/AC1 a second repository is shown at services/billing, and every page of the root as before", async () => {
    await workspace("both");
    await attachedRoot("both", "team");
    const before = await tree("both");
    expect(pages(before)).toContain("services/overview");
    await attached("both", BILLING, "billing-in-docs", { folder: "docs" });
    const after = await tree("both");
    expect(under(BILLING, pages(after))).toEqual(BILLING_PAGES);
    expect(outside(BILLING, after)).toEqual(outside(BILLING, before));
    expect(await textOf("both", `${BILLING}/invoices`)).toBe("# Invoices\n");
    expect(await textOf("both", "services/overview")).toBe("# All services\n");
  });

  it("UC-002/AC2 with none at the root, a member sees two repositories in the folder services beside the workspace's own pages", async () => {
    await workspace("pair");
    await ownPage("pair", "welcome");
    const user = await addUser(hub, "viewer@hub.test", "viewer", "pair");
    const session = await login(hub.raw, user.email, user.password);
    await attached("pair", "services/a", "a");
    await attached("pair", "services/b", "b");
    const seen = await tree("pair", (o) => hub.raw(withSession(session, o)));
    expect(pages(seen).sort()).toEqual(["services/a/a-guide", "services/b/b-guide", "welcome"]);
    const services = seen.filter((n) => n.path === "services");
    expect(services).toHaveLength(1);
    expect(services[0]).toMatchObject({ kind: "group", title: "Services" });
    expect(services[0]!.children!.map((n) => [n.kind, n.path])).toEqual([["group", "services/a"], ["group", "services/b"]]);
  });

  it("UC-002/AC6 another repository at the same folder, around it or inside it is refused and nothing changes", async () => {
    await workspace("taken");
    await attached("taken", BILLING, "billing");
    const before = await state("taken");
    for (const mount of [BILLING, "services", `${BILLING}/api`]) {
      const res = await attach("taken", mount, "a", { confirm: true, confirmAudience: true });
      expect(res.statusCode, `${mount} ${res.body}`).toBe(409);
      expect(res.json().error, mount).toContain(BILLING);
      expect(await state("taken"), mount).toEqual(before);
    }
  });

  it("UC-002/AC6 a folder whose name only starts with the taken one's is free", async () => {
    await workspace("beside");
    await attached("beside", BILLING, "billing");
    await attached("beside", "services/billing-eu", "a");
    expect(pages(await tree("beside")).sort()).toEqual(["services/billing-eu/a-guide", ...BILLING_PAGES].sort());
  });

  it("UC-002/AC7 two own pages in the folder: the owner is told of 2 pages and asked; confirmed, they are in the trash", async () => {
    await workspace("held");
    for (const path of [`${BILLING}/old`, `${BILLING}/setup/keys`, "services/notes"]) await ownPage("held", path);
    const before = await state("held");
    const asked = await attach("held", BILLING, "billing");
    expect(asked.statusCode, asked.body).toBe(409);
    expect(asked.json()).toMatchObject({ pages: 2, files: 0 });
    expect(await state("held")).toEqual(before);
    await attached("held", BILLING, "billing", { confirm: true });
    expect(await trashed("held")).toEqual([`${BILLING}/old`, `${BILLING}/setup/keys`]);
    expect(pages(await tree("held")).sort()).toEqual([...BILLING_PAGES, "services/notes"].sort());
  });

  it("UC-002/AC8 a folder with pages of the root's repository is refused, confirmed or not, naming that repository", async () => {
    await workspace("rooted");
    await attachedRoot("rooted", "team-with-billing");
    const before = await state("rooted");
    for (const confirm of [false, true]) {
      const res = await attach("rooted", BILLING, "billing", { confirm });
      expect(res.statusCode, res.body).toBe(409);
      expect(res.json().error).toContain(remote.url("team-with-billing"));
      expect(await state("rooted")).toEqual(before);
    }
  });

  it("UC-002/AC9 in a public folder the owner is told the pages will be public, and nothing is attached until they confirm", async () => {
    await workspace("open");
    await ownPage("open", "services/intro");
    await share("open", "services", { audience: "public" });
    const before = await state("open");
    // `confirm` is the answer to another question (AC7).
    for (const more of [{}, { confirm: true }]) {
      const asked = await attach("open", BILLING, "billing", more);
      expect(asked.statusCode, asked.body).toBe(409);
      expect(asked.json()).toMatchObject({ audience: "public", error: expect.stringMatching(/public/i) });
      expect(await state("open")).toEqual(before);
    }
    await attached("open", BILLING, "billing", { confirmAudience: true });
    expect(under(BILLING, pages(await tree("open")))).toEqual(BILLING_PAGES);
    expect(await audienceOf("open", `${BILLING}/invoices`)).toBe("public");
  });

  it("UC-002/AC9 in a folder shared with a group the owner is told which group will read the pages", async () => {
    await workspace("partners");
    await ownPage("partners", "services/intro");
    const group = await admin({ method: "POST", url: "/api/groups", payload: { name: "Payment partners" } });
    expect(group.statusCode, group.body).toBe(201);
    await share("partners", "services", { audience: "groups", groups: [group.json().id] });
    const before = await state("partners");
    const asked = await attach("partners", BILLING, "billing");
    expect(asked.statusCode, asked.body).toBe(409);
    expect(asked.json()).toMatchObject({ audience: "groups", error: expect.stringContaining("Payment partners") });
    expect(await state("partners")).toEqual(before);
  });

  it("UC-002/RULE-02 in a folder nobody shared, the repository's pages are for members only", async () => {
    await workspace("closed");
    await attached("closed", BILLING, "billing");
    expect(await audienceOf("closed", `${BILLING}/invoices`)).toBe("members");
  });

  it("links and images of the repository lead to its pages and files at that folder", async () => {
    await workspace("linked");
    await attached("linked", BILLING, "billing-in-docs", { folder: "docs" });
    const links = await admin({
      method: "POST", url: "/api/workspaces/linked/guides/links", payload: { page: `${BILLING}/api/refunds`, hrefs: ["../invoices.md"] },
    });
    expect(links.statusCode, links.body).toBe(200);
    expect(links.json().links["../invoices.md"]).toMatchObject({ path: `${BILLING}/invoices` });
    const image = await admin({ method: "GET", url: `/api/workspaces/linked/guide-assets/${BILLING}/api/img/flow.png` });
    expect(image.statusCode, image.body).toBe(200);
    expect(image.body).toBe("png");
  });

  it("the repository's folder is neither moved nor deleted; the pages beside it are saved", async () => {
    await workspace("guarded");
    await ownPage("guarded", "services/notes");
    await attached("guarded", BILLING, "billing");
    const before = await state("guarded");
    const url = "/api/workspaces/guarded/guides";
    for (const req of [
      { method: "POST" as const, url: `${url}/move`, payload: { from: "services", to: "products", kind: "folder" } },
      { method: "DELETE" as const, url: `${url}/${BILLING}?kind=folder` },
    ]) {
      const res = await admin(req);
      expect(res.statusCode, `${req.method} ${req.url} ${res.body}`).toBe(409);
      expect(res.json().error).toContain(BILLING);
    }
    expect(await state("guarded")).toEqual(before);
    await ownPage("guarded", "services/more");
  });

  it("no collection takes the folder the repositories are cloned to", async () => {
    await workspace("reserved");
    const res = await admin({ method: "POST", url: "/api/workspaces/reserved/collections", payload: { name: "Sources" } });
    expect(res.statusCode, res.body).toBe(409);
  });

  it("UC-002/AC10 a repository that can't be reached, is too big or lacks the docs folder: why, and all else unchanged", async () => {
    await workspace("failing");
    await attachedRoot("failing", "team");
    await attached("failing", "services/a", "a");
    const before = await state("failing");
    const cases: [string, Record<string, unknown>, number, RegExp][] = [
      ["missing", {}, 422, /^git: /],
      ["private/secret", {}, 422, /^git: /],
      ["big", {}, 413, /HUB_GIT_MAX_MB/],
      ["billing", { folder: "handbook" }, 422, /no folder handbook/],
    ];
    for (const [name, more, status, why] of cases) {
      const res = await attach("failing", BILLING, name, more);
      expect(res.statusCode, `${name} ${res.body}`).toBe(status);
      expect(res.json().error, name).toMatch(why);
      expect(await state("failing"), name).toEqual(before);
    }
  });

  it("UC-002/AC10 a failed attach leaves the folder's own pages where they are, even when confirmed", async () => {
    await workspace("spared");
    await ownPage("spared", `${BILLING}/old`);
    const before = await state("spared");
    const res = await attach("spared", BILLING, "big", { confirm: true });
    expect(res.statusCode, res.body).toBe(413);
    expect(await state("spared")).toEqual(before);
  });
});

describe("H14.3 API-SOURCE-DELETE of one source, API-SOURCE-LIST", () => {
  it("UC-002/AC4 with none at the root, the pages of a detached repository stay, as the workspace's own", async () => {
    await workspace("kept");
    await ownPage("kept", "services/notes");
    await attached("kept", BILLING, "billing-in-docs", { folder: "docs" });
    await attached("kept", "services/a", "a");
    const other = await rowAt("kept", "services/a");
    const shown = pages(await tree("kept")).sort();
    expect(under(BILLING, shown)).toEqual(BILLING_PAGES);
    const source = await listedAt("kept", BILLING);
    expect(source.onDetach).toBe("keep");

    const res = await detach("kept", source.id);
    expect(res.statusCode, res.body).toBe(204);
    expect(pages(await tree("kept")).sort()).toEqual(shown);
    expect(await textOf("kept", `${BILLING}/invoices`)).toBe("# Invoices\n");
    const image = await admin({ method: "GET", url: `/api/workspaces/kept/guide-assets/${BILLING}/api/img/flow.png` });
    expect(image.statusCode, image.body).toBe(200);
    expect(image.body).toBe("png");
    expect(await trashed("kept")).toEqual([]);
    // The workspace's own: a page is saved there, which an attached repository refuses until H14.4.
    await ownPage("kept", `${BILLING}/new`);
    // The other repository is as it was, and nothing is left of the clone.
    expect((await listed("kept")).map((s) => s.mount)).toEqual(["services/a"]);
    expect(await rowAt("kept", "services/a")).toEqual(other);
    const files = await filesUnder(join(hub.dataDir, "kept"));
    expect(files.filter((f) => f.startsWith(`sources/${source.id}/`))).toEqual([]);
    expect(files.some((f) => f.startsWith(`sources/${other.id}/`))).toBe(true);
  }, 60_000);

  it("UC-002/AC5 with a repository at the root, the hub says the pages go to the trash, and they are restored from there", async () => {
    await workspace("binned");
    await attachedRoot("binned", "team-restored");
    const rootPages = pages(await tree("binned")).sort();
    const root = await rowAt("binned", "");
    await attached("binned", BILLING, "billing");
    const source = await listedAt("binned", BILLING);
    expect(source.onDetach).toBe("trash");
    const before = await state("binned");

    const asked = await detach("binned", source.id);
    expect(asked.statusCode, asked.body).toBe(409);
    expect(asked.json()).toMatchObject({ pages: 3, error: expect.stringMatching(/trash/i) });
    expect(await state("binned")).toEqual(before);

    const res = await detach("binned", source.id, true);
    expect(res.statusCode, res.body).toBe(204);
    expect(pages(await tree("binned")).sort()).toEqual(rootPages);
    expect(await trashed("binned")).toEqual(BILLING_PAGES);
    expect((await listed("binned")).map((s) => s.mount)).toEqual([""]);
    expect(await rowAt("binned", "")).toEqual(root);

    for (const item of await trashedPages("binned")) {
      const back = await admin({ method: "POST", url: `/api/trash/${item.id}/restore` });
      expect(back.statusCode, `${item.name} ${back.body}`).toBe(200);
    }
    expect(pages(await tree("binned")).sort()).toEqual([...rootPages, ...BILLING_PAGES].sort());
    expect(await textOf("binned", `${BILLING}/invoices`)).toBe("# Invoices\n");
    expect(await trashed("binned")).toEqual([]);
    // Each is committed and pushed to the root's repository, two folders down too: git 2.39 left those out without an error.
    const pushed = (await remote.since("team-restored", root.head as string)).flatMap((c) => c.files);
    expect(pushed.sort()).toEqual(BILLING_PAGES.map((p) => `${p}.md`));
  }, 60_000);

  it("UC-002/3a detaching the root's repository keeps its pages, and the other repositories stay attached", async () => {
    await workspace("unrooted");
    await attachedRoot("unrooted", "team");
    await attached("unrooted", BILLING, "billing");
    const other = await rowAt("unrooted", BILLING);
    const shown = pages(await tree("unrooted")).sort();
    const root = await listedAt("unrooted", "");
    expect(root.onDetach).toBe("keep");
    const res = await detach("unrooted", root.id);
    expect(res.statusCode, res.body).toBe(204);
    expect(pages(await tree("unrooted")).sort()).toEqual(shown);
    expect(await trashed("unrooted")).toEqual([]);
    expect(await rowAt("unrooted", BILLING)).toEqual(other);
    // No repository is at the root any more: the pages of the one left would stay too.
    expect(await listed("unrooted")).toMatchObject([{ id: other.id, mount: BILLING, onDetach: "keep" }]);
  }, 60_000);

  it("UC-002/AC11 an editor is refused an attach and a detach, and the list they see has no token or private key", async () => {
    const token = "glpat-many-token-0123456789";
    await workspace("secretive");
    await attached("secretive", BILLING, "billing", { credential: "token", token });
    const key = await admin({ method: "POST", url: "/api/workspaces/secretive/sources/key", payload: { mount: "services/keyed" } });
    expect(key.statusCode, key.body).toBe(200);
    const user = await addUser(hub, "editor@hub.test", "editor", "secretive");
    const session = await login(hub.raw, user.email, user.password);
    const editor: Send = (o) => hub.raw(withSession(session, o));
    const billing = await rowAt("secretive", BILLING);
    const before = await state("secretive");
    const url = "/api/workspaces/secretive/sources";
    const input = { mount: "services/a", url: remote.url("a"), credential: "none" };
    for (const req of [
      { method: "PUT" as const, url, payload: input },
      { method: "POST" as const, url: `${url}/test`, payload: input },
      { method: "POST" as const, url: `${url}/key`, payload: { mount: "services/a" } },
      { method: "DELETE" as const, url: `${url}/${billing.id}` },
      { method: "DELETE" as const, url: `${url}/${billing.id}?confirm=true` },
    ]) {
      const res = await editor(req);
      expect(res.statusCode, `${req.method} ${req.url} ${res.body}`).toBe(403);
    }
    expect(await state("secretive")).toEqual(before);

    // No git host of these tests speaks SSH: the source with the generated key is marked attached in its row.
    const keyed = await rowAt("secretive", "services/keyed");
    await hub.app.store.database.batch([{ sql: "UPDATE docs_sources SET state = 'attached' WHERE id = ?", params: [keyed.id] }]);
    const res = await editor({ method: "GET", url });
    expect(res.statusCode, res.body).toBe(200);
    const sources: Listed[] = res.json().sources;
    expect(sources.map((s) => [s.mount, s.credential]).sort()).toEqual([[BILLING, "token"], ["services/keyed", "ssh"]]);
    expect(res.body).not.toMatch(/PRIVATE KEY|"(token|private_?key|webhook_?secret)":/i);
    for (const secret of [token, billing.token, billing.webhook_secret, keyed.private_key]) {
      expect(secret).toBeTruthy();
      expect(res.body).not.toContain(secret);
    }
  }, 60_000);

  it("UC-002/RULE-03 a source is detached only through its own workspace; an unknown one answers 404", async () => {
    await workspace("mine");
    await workspace("theirs");
    await attached("theirs", BILLING, "billing");
    const { id } = await listedAt("theirs", BILLING);
    for (const [ws, source] of [["mine", id], ["theirs", "nope"]] as const) {
      const res = await detach(ws, source, true);
      expect(res.statusCode, `${ws} ${res.body}`).toBe(404);
    }
    expect((await listed("theirs")).map((s) => s.id)).toEqual([id]);
    expect(under(BILLING, pages(await tree("theirs")))).toEqual(BILLING_PAGES);
  });
});

describe("H14.8 API-SOURCE-SET-MANY", () => {
  /** API-SOURCE-SET-MANY of `urls` below the folder services, with the shared token. */
  const attachMany = (ws: string, urls: string[]) =>
    admin({ method: "POST", url: `/api/workspaces/${ws}/sources/many`, payload: { parent: "services", token: SHARED_TOKEN, urls } });
  /** Waits until the attached repositories are those at `mounts`: the clones run in the background. */
  const attachedAt = (ws: string, mounts: string[]) =>
    vi.waitFor(async () => expect((await listed(ws)).map((s) => s.mount).sort()).toEqual(mounts), { timeout: 20_000, interval: 100 });

  it("UC-002/AC3 of three addresses two are shown at services/<name>, and the wrong one is reported with its reason", async () => {
    await workspace("listed");
    const [billing, missing, payments] = ["locked/billing", "locked/missing", "locked/payments"].map((name) => remote.url(name)) as [string, string, string];
    const res = await attachMany("listed", [billing, missing, payments]);
    expect(res.statusCode, res.body).toBe(202);
    expect(res.json().results).toEqual([
      { url: billing, mount: BILLING },
      { url: missing, error: expect.stringMatching(/^git: /) },
      { url: payments, mount: "services/payments" },
    ]);
    await attachedAt("listed", [BILLING, "services/payments"]);
    expect(pages(await tree("listed")).sort()).toEqual([...BILLING_PAGES, "services/payments/fees"].sort());
    // The token is kept for each of them and shown to nobody (UC-002/RULE-03).
    const list = await admin({ method: "GET", url: "/api/workspaces/listed/sources" });
    expect((list.json().sources as Listed[]).map((s) => s.credential)).toEqual(["token", "token"]);
    for (const body of [res.body, list.body]) expect(body).not.toContain(SHARED_TOKEN);
  }, 60_000);

  it("UC-002/1a each address that can't be attached is reported with its reason, and what is there stays", async () => {
    await workspace("mixed");
    await attached("mixed", "services/a", "a");
    await ownPage("mixed", "services/b/old");
    const other = await rowAt("mixed", "services/a");
    const file = "file:///srv/docs.git";
    const urls = [remote.url("a"), remote.url("b"), remote.url("locked/billing"), remote.url("billing"), file];
    const res = await attachMany("mixed", urls);
    expect(res.statusCode, res.body).toBe(202);
    expect(res.json().results).toEqual([
      { url: urls[0], error: expect.stringContaining("services/a") },
      { url: urls[1], error: expect.stringMatching(/services\/b already has 1 page/) },
      { url: urls[2], mount: BILLING },
      // The same name as the one before it, so the same folder.
      { url: urls[3], error: expect.stringContaining(BILLING) },
      { url: file, error: expect.stringMatching(/only https/) },
    ]);
    await attachedAt("mixed", ["services/a", BILLING]);
    expect(await rowAt("mixed", "services/a")).toEqual(other);
    expect((await rowAt("mixed", BILLING)).url).toBe(urls[2]);
    expect(pages(await tree("mixed")).sort()).toEqual(["services/a/a-guide", "services/b/old", ...BILLING_PAGES].sort());
    expect(await trashed("mixed")).toEqual([]);
  }, 60_000);

  it("UC-002/1a one whose clone fails after the answer is listed with its reason and not shown; it is attached again or removed", async () => {
    await workspace("late");
    const urls = [remote.url("big"), remote.url("a")];
    const res = await attachMany("late", urls);
    expect(res.json().results).toEqual([{ url: urls[0], mount: "services/big" }, { url: urls[1], mount: "services/a" }]);
    await attachedAt("late", ["services/a", "services/big"]);
    const failed = await listedAt("late", "services/big");
    expect(failed).toMatchObject({ url: urls[0], lastError: expect.stringMatching(/HUB_GIT_MAX_MB/), attachedAt: null });
    expect(pages(await tree("late"))).toEqual(["services/a/a-guide"]);
    // Attached again, with a repository that fits, it is as any other.
    await attached("late", "services/big", "b");
    expect(await listedAt("late", "services/big")).toMatchObject({ url: remote.url("b"), lastError: null, attachedAt: expect.any(String) });
    expect(pages(await tree("late")).sort()).toEqual(["services/a/a-guide", "services/big/b-guide"]);

    await workspace("late-removed");
    await attachMany("late-removed", [remote.url("big")]);
    await attachedAt("late-removed", ["services/big"]);
    const gone = await detach("late-removed", (await listedAt("late-removed", "services/big")).id);
    expect(gone.statusCode, gone.body).toBe(204);
    expect(await listed("late-removed")).toEqual([]);
  }, 60_000);

  it("UC-002/1a more than 100 addresses are refused and none is attached", async () => {
    await workspace("crowded");
    const res = await attachMany("crowded", Array.from({ length: 101 }, (_, i) => remote.url(`service-${i}`)));
    expect(res.statusCode, res.body).toBe(400);
    expect(res.json().error).toContain("100");
    expect(await listed("crowded")).toEqual([]);
  });
});
