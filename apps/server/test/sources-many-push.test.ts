// H14.4 — a page is saved in the repository it is shown from (API-GUIDE-SAVE and the other writes of a page): one commit
// there by the editor, pushed, and none in any other repository; kept while that repository can't be reached; and a folder a
// repository is attached at, or in, is neither moved nor deleted. The criteria are those of UC-003; the MCP half of AC2 is
// in mcp-guides.test.ts. H14.6 — a page moved to a folder of another repository (API-GUIDE-MOVE): one commit in each.
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { filesUnder, login, setRole, sha256, startHub, withSession, type Hub, type Send, type Session } from "./hub";
import { gitIn, startGitRemote, type GitRemote } from "./testdata/git-remote";

const BILLING = "services/billing";
const ANN = { email: "ann@hub.test", password: "ann@hub.test-password", name: "Ann Editor" };
const AUTHOR = "Ann Editor <ann@hub.test>";
const MD = { "content-type": "text/markdown" };
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
const SETUP = "# Setup\n\nInstall it.\n";

let remote: GitRemote;
let hub: Hub;
let ann: Session;
const admin: Send = (o) => hub.app.inject(o);
const ed: Send = (o) => hub.raw(withSession(ann, o));

/** A new hub whose schedule pulls every `pullInterval` seconds (0: never), with Ann. */
async function open(pullInterval: number): Promise<void> {
  hub = await startHub(undefined, { publicDocs: true, git: { allowPrivate: true, caFile: remote.caFile, pullInterval } });
  const made = await admin({ method: "POST", url: "/api/users", payload: ANN });
  expect(made.statusCode, made.body).toBe(201);
}

const teamOf = (ws: string): string => `${ws}-team`;
const billingOf = (ws: string): string => `${ws}-billing`;

/** Workspace `ws`, Ann its editor, with a repository of its own at services/billing (its pages in docs/) and, unless `root` is false, one at the root. */
async function workspace(ws: string, root = true): Promise<void> {
  const made = await admin({ method: "POST", url: "/api/workspaces", payload: { name: ws } });
  expect(made.statusCode, made.body).toBe(201);
  const attach = async (payload: Record<string, unknown>) => {
    const res = await admin({ method: "PUT", url: `/api/workspaces/${ws}/sources`, payload: { credential: "none", ...payload } });
    expect(res.statusCode, res.body).toBe(200);
  };
  if (root) {
    await remote.repo(teamOf(ws), { "index.md": "# Team docs\n", "services/overview.md": "# All services\n" });
    await attach({ mount: "", url: remote.url(teamOf(ws)) });
  }
  await remote.repo(billingOf(ws), { "README.md": "# Billing's code\n", "docs/index.md": "# Billing\n", "docs/setup.md": SETUP });
  await attach({ mount: BILLING, url: remote.url(billingOf(ws)), folder: "docs" });
  await setRole(hub, ANN.email, "editor", ws);
  ann = await login(hub.raw, ANN.email, ANN.password);
}

const guideUrl = (ws: string, path: string): string => `/api/workspaces/${ws}/guides/${path}`;
async function read(ws: string, path: string): Promise<{ text: string; etag: string }> {
  const res = await ed({ method: "GET", url: guideUrl(ws, path) });
  expect(res.statusCode, res.body).toBe(200);
  return { text: res.json().text, etag: String(res.headers.etag) };
}
const save = (ws: string, path: string, text: string, etag: string) =>
  ed({ method: "PUT", url: guideUrl(ws, path), headers: { ...MD, "if-match": etag }, payload: text });

/** The root's repository on its host and in the hub: its head there, its head here, and what is not committed here. */
async function rootState(ws: string) {
  const clone = join(hub.dataDir, ws, "guides");
  return { remote: await remote.head(teamOf(ws)), head: await gitIn(["rev-parse", "HEAD"], clone), dirty: await gitIn(["status", "--porcelain", "--untracked-files=all"], clone) };
}

beforeAll(async () => {
  remote = await startGitRemote();
  await open(0);
}, 60_000);

afterEach(() => remote.up());

afterAll(async () => {
  await hub?.close();
  await remote?.close();
});

describe("H14.4 API-GUIDE-SAVE commits a page in the repository it is shown from", () => {
  it("UC-003/AC1 a page of services/billing saved on the web is one new commit by the editor there, and none in the root's", async () => {
    await workspace("both");
    const billing = await remote.head(billingOf("both"));
    const root = await rootState("both");
    const page = await read("both", `${BILLING}/setup`);
    const text = `${page.text}\nThen run it.\n`;
    const res = await save("both", `${BILLING}/setup`, text, page.etag);
    expect(res.statusCode, res.body).toBe(200);
    expect(await remote.since(billingOf("both"), billing)).toEqual([{ author: AUTHOR, files: ["docs/setup.md"] }]);
    expect(await remote.text(billingOf("both"), "docs/setup.md")).toBe(text);
    expect(await rootState("both")).toEqual(root);
    // Main step 3: the answer says which repository took the change.
    expect(res.json()).toMatchObject({ path: `${BILLING}/setup`, version: sha256(text), git: { mount: BILLING, pushed: true, commit: await remote.head(billingOf("both")) } });
    expect((await read("both", `${BILLING}/setup`)).text).toBe(text);
  });

  it("UC-003/RULE-01 a page of the root's repository is committed there only, and the answer says so", async () => {
    await workspace("top");
    const billing = await remote.head(billingOf("top"));
    const team = await remote.head(teamOf("top"));
    const page = await read("top", "services/overview");
    const res = await save("top", "services/overview", `${page.text}\nBilling first.\n`, page.etag);
    expect(res.statusCode, res.body).toBe(200);
    expect(await remote.since(teamOf("top"), team)).toEqual([{ author: AUTHOR, files: ["services/overview.md"] }]);
    expect(await remote.head(billingOf("top"))).toBe(billing);
    expect(res.json().git).toMatchObject({ mount: "", pushed: true });
  });

  it("UC-003/RULE-01 with no repository at the root, a page of services/billing is committed and the workspace's own pages are not", async () => {
    await workspace("rootless", false);
    const before = await remote.head(billingOf("rootless"));
    const own = await ed({ method: "PUT", url: guideUrl("rootless", "welcome"), headers: { ...MD, "if-none-match": "*" }, payload: "# Welcome\n" });
    expect(own.statusCode, own.body).toBe(201);
    expect(own.json().git).toBeUndefined();
    const page = await read("rootless", `${BILLING}/setup`);
    const res = await save("rootless", `${BILLING}/setup`, `${page.text}\nMore.\n`, page.etag);
    expect(res.statusCode, res.body).toBe(200);
    expect(await remote.since(billingOf("rootless"), before)).toEqual([{ author: AUTHOR, files: ["docs/setup.md"] }]);
  });

  it("UC-003/main a page and an image added, a page renamed, deleted and restored in services/billing: one commit there each, none in the root's", async () => {
    await workspace("writes");
    const root = await rootState("writes");
    let last = await remote.head(billingOf("writes"));
    /** The files of the one commit in the billing repository since the last call, by Ann. */
    const committed = async (what: string): Promise<string[]> => {
      const commits = await remote.since(billingOf("writes"), last);
      expect(commits.map((c) => c.author), what).toEqual([AUTHOR]);
      last = await remote.head(billingOf("writes"));
      return commits[0]!.files.sort();
    };

    const added = await ed({ method: "POST", url: "/api/workspaces/writes/guides", payload: { kind: "page", parent: BILLING, title: "Refunds" } });
    expect(added.statusCode, added.body).toBe(201);
    expect(added.json()).toMatchObject({ path: `${BILLING}/refunds`, git: { mount: BILLING, pushed: true } });
    expect(await committed("add")).toEqual(["docs/refunds.md"]);

    const image = await ed({ method: "POST", url: `/api/workspaces/writes/guide-assets?page=${BILLING}/refunds&name=flow.png`, headers: { "content-type": "image/png" }, payload: PNG });
    expect(image.statusCode, image.body).toBe(201);
    expect(image.json().path).toBe(`${BILLING}/assets/flow.png`);
    expect(await committed("image")).toEqual(["docs/assets/flow.png"]);

    const renamed = await ed({ method: "POST", url: "/api/workspaces/writes/guides/move", payload: { from: `${BILLING}/refunds`, to: `${BILLING}/money-back` } });
    expect(renamed.statusCode, renamed.body).toBe(200);
    expect(await committed("rename")).toEqual(["docs/money-back.md", "docs/refunds.md"]);

    const { etag, text } = await read("writes", `${BILLING}/money-back`);
    const deleted = await ed({ method: "DELETE", url: guideUrl("writes", `${BILLING}/money-back`), headers: { "if-match": etag } });
    expect(deleted.statusCode, deleted.body).toBe(204);
    expect(await committed("delete")).toEqual(["docs/money-back.md"]);

    const { items } = (await ed({ method: "GET", url: "/api/trash" })).json() as { items: { id: string; name: string; workspace: string }[] };
    const item = items.find((i) => i.workspace === "writes" && i.name === `${BILLING}/money-back`);
    expect(item, "the deleted page in the trash").toBeDefined();
    const restored = await ed({ method: "POST", url: `/api/trash/${item!.id}/restore`, payload: {} });
    expect(restored.statusCode, restored.body).toBe(200);
    expect(await committed("restore")).toEqual(["docs/money-back.md"]);
    expect(await remote.text(billingOf("writes"), "docs/money-back.md")).toBe(text);
    expect(await rootState("writes")).toEqual(root);
  });

  it("a page changed on the same lines in its repository: 409 with that repository's text under the page's path in the hub, and nothing pushed", async () => {
    await workspace("clash");
    const page = await read("clash", `${BILLING}/setup`);
    const theirs = SETUP.replace("Install it.", "Install it from the package.");
    const pushed = await remote.commit(billingOf("clash"), { "docs/setup.md": theirs });
    const mine = SETUP.replace("Install it.", "Install it by hand.");
    const res = await save("clash", `${BILLING}/setup`, mine, page.etag);
    expect(res.statusCode, res.body).toBe(409);
    expect(res.json().conflict).toEqual({ path: `${BILLING}/setup`, remote: theirs, mine, version: sha256(theirs) });
    expect(await remote.head(billingOf("clash"))).toBe(pushed);
    expect((await read("clash", `${BILLING}/setup`)).text).toBe(theirs);
  });
});

describe("H14.4 a folder where a repository is attached", () => {
  /** Every way to rename, move or delete `folder`. */
  const attempts = (ws: string, folder: string) => [
    { method: "POST" as const, url: `/api/workspaces/${ws}/guides/move`, payload: { from: folder, to: `${folder}-old`, kind: "folder" } },
    { method: "POST" as const, url: `/api/workspaces/${ws}/guides/move`, payload: { from: folder, to: "archive/moved", kind: "folder" } },
    { method: "DELETE" as const, url: `${guideUrl(ws, folder)}?kind=folder` },
  ];
  async function allRefused(ws: string): Promise<void> {
    const billing = await remote.head(billingOf(ws));
    const files = await filesUnder(join(hub.dataDir, ws));
    for (const folder of [BILLING, "services"]) {
      for (const req of attempts(ws, folder)) {
        const what = `${req.method} ${folder}`;
        const res = await ed(req);
        expect(res.statusCode, `${what} ${res.body}`).toBe(409);
        expect(res.json().error, what).toContain(BILLING);
        expect(await filesUnder(join(hub.dataDir, ws)), what).toEqual(files);
      }
    }
    expect(await remote.head(billingOf(ws))).toBe(billing);
  }

  it("UC-003/AC7 is not renamed, moved or deleted, nor is services, which holds it: the answer names the repository's folder", async () => {
    await workspace("fixed");
    const root = await rootState("fixed");
    await allRefused("fixed");
    expect(await rootState("fixed")).toEqual(root);
  });

  it("UC-003/AC7 the same when services is there only because of the repository", async () => {
    await workspace("made-up", false);
    await allRefused("made-up");
  });
});

describe("H14.6 API-GUIDE-MOVE moves a page to a folder of another repository", () => {
  const OVERVIEW = "services/overview";
  const move = (ws: string, from: string, to: string) =>
    ed({ method: "POST", url: `/api/workspaces/${ws}/guides/move`, payload: { from, to } });
  const gone = async (ws: string, path: string) => expect((await ed({ method: "GET", url: guideUrl(ws, path) })).statusCode, path).toBe(404);
  const share = async (ws: string, target: Record<string, string>, audience: string) => {
    const res = await admin({ method: "PUT", url: `/api/workspaces/${ws}/audience`, payload: { ...target, audience } });
    expect(res.statusCode, res.body).toBe(200);
  };
  /** The public page at `path`, as somebody who isn't signed in asks for it. */
  const visit = (ws: string, path: string) => hub.raw({ method: "GET", url: `/api/public/${ws}/page?path=${encodeURIComponent(path)}` });

  it("UC-003/AC4 from the root's repository to services/billing: one commit by the editor in each, and the page is only in billing's", async () => {
    await workspace("across");
    const billing = await remote.head(billingOf("across"));
    const team = await remote.head(teamOf("across"));
    const { text } = await read("across", OVERVIEW);
    const res = await move("across", OVERVIEW, `${BILLING}/overview`);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ kind: "page", from: OVERVIEW, to: `${BILLING}/overview`, git: { mount: BILLING, pushed: true } });
    expect(await remote.since(billingOf("across"), billing)).toEqual([{ author: AUTHOR, files: ["docs/overview.md"] }]);
    expect(await remote.text(billingOf("across"), "docs/overview.md")).toBe(text);
    expect(await remote.since(teamOf("across"), team)).toEqual([{ author: AUTHOR, files: ["services/overview.md"] }]);
    await expect(remote.text(teamOf("across"), "services/overview.md")).rejects.toThrow();
    const root = await rootState("across");
    expect(root).toEqual({ remote: root.remote, head: root.remote, dirty: "" });
    expect((await read("across", `${BILLING}/overview`)).text).toBe(text);
    await gone("across", OVERVIEW);
  });

  it("UC-003/AC4 the page's audience and comments go with it, and its old public address leads to the new one", async () => {
    await workspace("follows");
    await share("follows", { page: OVERVIEW }, "public");
    const comments = "/api/workspaces/follows/comments";
    const posted = await ed({ method: "POST", url: comments, payload: { target: { kind: "guide", path: OVERVIEW }, text: "Which ones?" } });
    expect(posted.statusCode, posted.body).toBe(201);
    expect((await visit("follows", OVERVIEW)).statusCode).toBe(200);

    const to = `${BILLING}/overview`;
    const res = await move("follows", OVERVIEW, to);
    expect(res.statusCode, res.body).toBe(200);
    const audience = await ed({ method: "GET", url: `/api/workspaces/follows/audience?page=${encodeURIComponent(to)}` });
    expect(audience.json().own).toMatchObject({ audience: "public" });
    const listed = await ed({ method: "GET", url: `${comments}?kind=guide&path=${encodeURIComponent(to)}` });
    expect(listed.json().threads.map((t: { id: string }) => t.id)).toEqual([posted.json().thread]);
    const old = await visit("follows", OVERVIEW);
    expect(old.statusCode, old.body).toBe(301);
    expect(old.headers.location).toBe(`/api/public/follows/page?path=${encodeURIComponent(to)}`);
    expect((await visit("follows", to)).statusCode).toBe(200);
  });

  it("UC-003/1b from services/billing to the root's repository: one commit in each too", async () => {
    await workspace("back");
    const billing = await remote.head(billingOf("back"));
    const team = await remote.head(teamOf("back"));
    const res = await move("back", `${BILLING}/setup`, "guides/setup");
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().git).toMatchObject({ mount: "", pushed: true });
    expect(await remote.since(teamOf("back"), team)).toEqual([{ author: AUTHOR, files: ["guides/setup.md"] }]);
    expect(await remote.text(teamOf("back"), "guides/setup.md")).toBe(SETUP);
    expect(await remote.since(billingOf("back"), billing)).toEqual([{ author: AUTHOR, files: ["docs/setup.md"] }]);
    await gone("back", `${BILLING}/setup`);
  });

  it("UC-003/1b with no repository at the root, the workspace's own page is added to billing's and gone from its old place", async () => {
    await workspace("own", false);
    const made = await ed({ method: "PUT", url: guideUrl("own", "refunds"), headers: { ...MD, "if-none-match": "*" }, payload: "# Refunds\n" });
    expect(made.statusCode, made.body).toBe(201);
    const before = await remote.head(billingOf("own"));
    const res = await move("own", "refunds", `${BILLING}/refunds`);
    expect(res.statusCode, res.body).toBe(200);
    expect(await remote.since(billingOf("own"), before)).toEqual([{ author: AUTHOR, files: ["docs/refunds.md"] }]);
    expect((await read("own", `${BILLING}/refunds`)).text).toBe("# Refunds\n");
    await gone("own", "refunds");
  });

  it("UC-003/1b a path that is taken in the other repository: 409 that says so, and no commit in either", async () => {
    await workspace("taken");
    const billing = await remote.head(billingOf("taken"));
    const root = await rootState("taken");
    const res = await move("taken", OVERVIEW, `${BILLING}/setup`);
    expect(res.statusCode, res.body).toBe(409);
    expect(res.json().error).toBe(`${BILLING}/setup already exists`);
    expect(await remote.head(billingOf("taken"))).toBe(billing);
    expect(await rootState("taken")).toEqual(root);
    expect((await read("taken", `${BILLING}/setup`)).text).toBe(SETUP);
  });

  it("UC-003/1b a folder stays in its repository: 409, and no commit in either", async () => {
    await workspace("folders");
    const index = await read("folders", "index");
    expect((await ed({ method: "PUT", url: guideUrl("folders", "ops/limits"), headers: { ...MD, "if-none-match": "*" }, payload: index.text })).statusCode).toBe(201);
    const billing = await remote.head(billingOf("folders"));
    const root = await rootState("folders");
    const res = await move("folders", "ops", `${BILLING}/ops`);
    expect(res.statusCode, res.body).toBe(409);
    expect(res.json().error).toContain("move its pages one by one");
    expect(await remote.head(billingOf("folders"))).toBe(billing);
    expect(await rootState("folders")).toEqual(root);
  });

  it("UC-003/1b the old repository can't be reached: the page moves, and the answer says its removal isn't pushed yet", async () => {
    await workspace("unpushed");
    remote.down(teamOf("unpushed"));
    const res = await move("unpushed", OVERVIEW, `${BILLING}/overview`);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ git: { mount: BILLING, pushed: true }, removed: { mount: "", pushed: false, error: expect.stringMatching(/503/) } });
    await gone("unpushed", OVERVIEW);
  });

  it("UC-003/1b a page the hub hasn't pulled yet is at that path in the other repository: 409, it is kept there and the page stays where it was", async () => {
    await workspace("unseen");
    const { text } = await read("unseen", OVERVIEW);
    const root = await rootState("unseen");
    const head = await remote.commit(billingOf("unseen"), { "docs/overview.md": "# Theirs\n" });
    const res = await move("unseen", OVERVIEW, `${BILLING}/overview`);
    expect(res.statusCode, res.body).toBe(409);
    expect(res.json().error).toBe(`${BILLING}/overview already exists`);
    expect(await remote.head(billingOf("unseen"))).toBe(head);
    expect(await rootState("unseen")).toEqual(root);
    expect((await read("unseen", OVERVIEW)).text).toBe(text);
    expect((await read("unseen", `${BILLING}/overview`)).text).toBe("# Theirs\n");
  });

  it("two moves in opposite directions at the same time both finish", async () => {
    await workspace("crossing");
    const all = await Promise.all([
      move("crossing", OVERVIEW, `${BILLING}/overview`),
      move("crossing", `${BILLING}/setup`, "setup"),
    ]);
    expect(all.map((r) => r.statusCode), all.map((r) => r.body).join()).toEqual([200, 200]);
    expect((await read("crossing", "setup")).text).toBe(SETUP);
    expect((await read("crossing", `${BILLING}/overview`)).text).toBe("# All services\n");
    await gone("crossing", OVERVIEW);
    await gone("crossing", `${BILLING}/setup`);
  });

  it("UC-003/AC8 when it can't be removed from its old place, the page is in both repositories, the editor is told where, and neither copy is opened to others", async () => {
    await workspace("halfway");
    // The folder is public, the page in it isn't.
    await share("halfway", { folder: "services" }, "public");
    await share("halfway", { page: OVERVIEW }, "members");
    expect((await visit("halfway", `${BILLING}/setup`)).statusCode).toBe(200);
    const billing = await remote.head(billingOf("halfway"));
    const { text } = await read("halfway", OVERVIEW);
    // The page changes in its old repository and the hub hasn't pulled that: its removal conflicts there.
    const theirs = "# All services\n\nBilling, orders.\n";
    const changed = await remote.commit(teamOf("halfway"), { "services/overview.md": theirs });

    const to = `${BILLING}/overview`;
    const res = await move("halfway", OVERVIEW, to);
    expect(res.statusCode, res.body).toBe(409);
    expect(res.json().error).toContain(to);
    expect(res.json().error).toContain(OVERVIEW);
    expect(await remote.since(billingOf("halfway"), billing)).toEqual([{ author: AUTHOR, files: ["docs/overview.md"] }]);
    expect((await read("halfway", to)).text).toBe(text);
    expect(await remote.head(teamOf("halfway"))).toBe(changed);
    expect((await read("halfway", OVERVIEW)).text).toBe(theirs);
    for (const path of [OVERVIEW, to]) expect((await visit("halfway", path)).statusCode, path).toBe(404);
  });
});

describe("UC-004 the editors of a folder where a repository is attached", () => {
  it("an owner limits them; an editor outside the group neither saves there nor moves a page in or out, and nothing is committed", async () => {
    await workspace("limited");
    const group = await admin({ method: "POST", url: "/api/groups", payload: { name: "Billing team" } });
    expect(group.statusCode, group.body).toBe(201);
    const limit = (folder: string, groups: string[] | null) =>
      admin({ method: "PUT", url: `/api/workspaces/limited/guide-editors?folder=${encodeURIComponent(folder)}`, payload: { groups } });
    // The folder of the repository, and the one that holds it.
    for (const [folder, groups] of [["services", [group.json().id]], ["services", null], [BILLING, [group.json().id]]] as const) {
      const res = await limit(folder, groups && [...groups]);
      expect(res.statusCode, `${folder} ${res.body}`).toBe(200);
    }

    const heads = async () => [await remote.head(teamOf("limited")), await remote.head(billingOf("limited"))];
    const before = { heads: await heads(), files: await filesUnder(join(hub.dataDir, "limited")) };
    const move = (from: string, to: string) => ({ method: "POST" as const, url: "/api/workspaces/limited/guides/move", payload: { from, to, kind: "page" } });
    const setup = await read("limited", `${BILLING}/setup`);
    const refused = [
      await save("limited", `${BILLING}/setup`, "# Setup\n\nNot allowed.\n", setup.etag),
      await ed(move("services/overview", `${BILLING}/overview`)),
      await ed(move(`${BILLING}/setup`, "setup")),
    ];
    for (const res of refused) {
      expect(res.statusCode, res.body).toBe(403);
      expect(res.json().error).toBe(`only Billing team and owners edit ${BILLING}`);
    }
    expect({ heads: await heads(), files: await filesUnder(join(hub.dataDir, "limited")) }).toEqual(before);

    // In the group, the same move goes through.
    expect((await admin({ method: "PUT", url: `/api/groups/${group.json().id}/members/${ANN.email}` })).statusCode).toBe(200);
    const moved = await ed(move("services/overview", `${BILLING}/overview`));
    expect(moved.statusCode, moved.body).toBe(200);
  });
});

describe("US-H12.4 one repository of several read only in the hub", () => {
  it("AC2 no page is saved there, moved into it or out of it, and none is left at two paths; the other repository stays editable", async () => {
    await workspace("frozen");
    const url = remote.url(billingOf("frozen"));
    const set = await admin({ method: "PUT", url: "/api/workspaces/frozen/sources", payload: { mount: BILLING, readOnly: true } });
    expect(set.statusCode, set.body).toBe(200);
    expect(set.json()).toMatchObject({ url, readOnly: true });
    const { sources } = (await admin({ method: "GET", url: "/api/workspaces/frozen/sources" })).json();
    expect(sources.map((s: { mount: string; readOnly: boolean }) => [s.mount, s.readOnly])).toEqual([["", false], [BILLING, true]]);

    const heads = async () => [await remote.head(teamOf("frozen")), await remote.head(billingOf("frozen"))];
    const before = { heads: await heads(), files: await filesUnder(join(hub.dataDir, "frozen")) };
    const move = (from: string, to: string) => ed({ method: "POST", url: "/api/workspaces/frozen/guides/move", payload: { from, to, kind: "page" } });
    const setup = await read("frozen", `${BILLING}/setup`);
    for (const res of [
      await save("frozen", `${BILLING}/setup`, "# Setup\n\nFrom the hub.\n", setup.etag),
      await move(`${BILLING}/setup`, "setup"),
      await move("services/overview", `${BILLING}/overview`),
    ]) {
      expect(res.statusCode, res.body).toBe(409);
      expect(res.json()).toMatchObject({ error: expect.stringContaining(BILLING), repository: url });
    }
    expect({ heads: await heads(), files: await filesUnder(join(hub.dataDir, "frozen")) }).toEqual(before);

    const overview = await read("frozen", "services/overview");
    const saved = await save("frozen", "services/overview", "# All services\n\nFrom the hub.\n", overview.etag);
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json().git).toMatchObject({ mount: "", pushed: true });
  });
});

describe("H14.4 a repository that can't be reached", () => {
  it("UC-003/AC6 keeps the change and tells the editor it isn't pushed yet; the root's goes on, and the next save pushes both", async () => {
    await workspace("offline");
    const before = await remote.head(billingOf("offline"));
    const team = await remote.head(teamOf("offline"));
    const page = await read("offline", `${BILLING}/setup`);
    const text = `${page.text}\nWritten offline.\n`;
    remote.down(billingOf("offline"));
    const res = await save("offline", `${BILLING}/setup`, text, page.etag);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().git).toMatchObject({ mount: BILLING, pushed: false, commit: expect.stringMatching(/^[0-9a-f]{40}$/), error: expect.stringMatching(/503/) });
    const kept = await read("offline", `${BILLING}/setup`);
    expect(kept.text).toBe(text);
    const top = await read("offline", "index");
    const other = await save("offline", "index", `${top.text}\nStill here.\n`, top.etag);
    expect(other.json().git).toMatchObject({ mount: "", pushed: true });
    expect(await remote.since(teamOf("offline"), team)).toHaveLength(1);

    remote.up();
    expect(await remote.head(billingOf("offline"))).toBe(before);
    const next = await save("offline", `${BILLING}/setup`, `${text}\nOnline again.\n`, kept.etag);
    expect(next.statusCode, next.body).toBe(200);
    expect(next.json().git).toMatchObject({ mount: BILLING, pushed: true });
    expect(await remote.since(billingOf("offline"), before)).toEqual([1, 2].map(() => ({ author: AUTHOR, files: ["docs/setup.md"] })));
  });

  it("UC-003/AC6 the kept change is pushed by the schedule once the repository is back, with no other save", async () => {
    await hub.close();
    await open(0.3);
    await workspace("later");
    const before = await remote.head(billingOf("later"));
    const page = await read("later", `${BILLING}/setup`);
    const text = `${page.text}\nWritten offline.\n`;
    remote.down(billingOf("later"));
    const res = await save("later", `${BILLING}/setup`, text, page.etag);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().git).toMatchObject({ mount: BILLING, pushed: false });
    remote.up();
    await vi.waitFor(async () => expect(await remote.head(billingOf("later"))).not.toBe(before), { timeout: 10_000, interval: 100 });
    expect(await remote.since(billingOf("later"), before)).toEqual([{ author: AUTHOR, files: ["docs/setup.md"] }]);
    expect(await remote.text(billingOf("later"), "docs/setup.md")).toBe(text);
  });
});
