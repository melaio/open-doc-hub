// US-H2.1/AC1, AC5, AC6 (and the server side of AC7) — guides as Markdown files under <w>/guides/, the tree of nested
// groups, saving with the version check of US-H1.2/AC5, and reads limited to the workspaces a user belongs to.
// US-H7.3: the folder read by the Open Docs Folder standard, against its conformance cases.
import { readdirSync, readFileSync } from "node:fs";
import { cp, mkdir, mkdtemp, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { addUser, collection, importBytes, login, sha256, startHub, withSession, type Hub, type Send, type Session } from "./hub";

let hub: Hub | undefined;
afterEach(async () => {
  await hub?.close();
  hub = undefined;
});

const page = (title: string, order?: number, body = "") => `---\ntitle: ${title}\n${order !== undefined ? `order: ${order}\n` : ""}---\n${body}`;
const MD = { "content-type": "text/markdown" };
const G = "/api/workspaces/w/guides";
const INSTALL = page("Install the SDK", 2, "Install it.\n\n## Install\n\n### With npm\n\n`npm i`\n");

/** A hub whose data folder holds `files` before it starts (the start-up scan sees them). */
async function withFiles(files: Record<string, string>): Promise<Hub> {
  const dir = await mkdtemp(join(tmpdir(), "beepost-hub-"));
  for (const [rel, text] of Object.entries(files)) {
    const abs = join(dir, ...rel.split("/"));
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, text);
  }
  return startHub(dir);
}

const as = (s: Session): Send => (o) => hub!.raw(withSession(s, o));
async function member(email: string, role: "viewer" | "editor" | "owner", ws = "w"): Promise<Send> {
  const u = await addUser(hub!, email, role, ws);
  return as(await login(hub!.raw, u.email, u.password));
}

const request = (name: string, method: string, url: string) => JSON.stringify({
  format: "melaio.notebook",
  version: 1,
  kind: "request",
  name,
  cells: [{ kind: "beepost", variant: "request", data: { method, url, params: [], headers: [], body: { mode: "none", text: "", form: [] }, auth: { type: "none" }, pre: "", post: "" } }],
});

describe("US-H2.1/AC1 guides on disk become a tree of nested groups", () => {
  it("folders are groups nested to any depth, sorted by order then title; _group.md names a group", async () => {
    hub = await withFiles({
      "w/guides/getting-started/_group.md": page("Getting started", 1),
      "w/guides/getting-started/overview.md": page("Overview", 1, "# Overview\n"),
      "w/guides/getting-started/install.md": INSTALL,
      "w/guides/getting-started/authentication.md": page("Authentication"),
      "w/guides/upgrade/_group.md": page("Upgrade", 2),
      "w/guides/upgrade/python.md": page("Python v4"),
      "w/guides/upgrade/go.md": page("Go v4"),
      "w/guides/upgrade/js.md": page("JavaScript v5"),
      "w/guides/upgrade/legacy/v1/notes.md": page("v1 notes"),
      "w/guides/changelog.md": page("Changelog", 9),
      "w/guides/webhooks.md": page("Webhooks"),
      "w/guides/notes.txt": "not a guide",
      "w/guides/.draft.md": page("Hidden"),
      "w/guides/empty/_group.md": page("Empty group"),
    });
    const res = await hub.app.inject({ method: "GET", url: G });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-GUIDE-TREE");
    expect(res.json().tree).toEqual([
      {
        kind: "group", path: "getting-started", slug: "getting-started", title: "Getting started", order: 1, children: [
          { kind: "page", path: "getting-started/overview", slug: "overview", title: "Overview", order: 1 },
          { kind: "page", path: "getting-started/install", slug: "install", title: "Install the SDK", order: 2 },
          { kind: "page", path: "getting-started/authentication", slug: "authentication", title: "Authentication" },
        ],
      },
      {
        kind: "group", path: "upgrade", slug: "upgrade", title: "Upgrade", order: 2, children: [
          { kind: "page", path: "upgrade/go", slug: "go", title: "Go v4" },
          { kind: "page", path: "upgrade/js", slug: "js", title: "JavaScript v5" },
          {
            kind: "group", path: "upgrade/legacy", slug: "legacy", title: "Legacy", children: [
              {
                kind: "group", path: "upgrade/legacy/v1", slug: "v1", title: "V1",
                children: [{ kind: "page", path: "upgrade/legacy/v1/notes", slug: "notes", title: "v1 notes" }],
              },
            ],
          },
          { kind: "page", path: "upgrade/python", slug: "python", title: "Python v4" },
        ],
      },
      { kind: "page", path: "changelog", slug: "changelog", title: "Changelog", order: 9 },
      { kind: "page", path: "webhooks", slug: "webhooks", title: "Webhooks" },
    ]);
    // The guides folder is not a collection, and the name is kept for it.
    expect((await hub.app.inject({ method: "GET", url: "/api/workspaces/w/collections" })).json().collections).toEqual([]);
    expect((await hub.app.inject({ method: "POST", url: "/api/workspaces/w/collections", payload: { name: "guides" } })).statusCode).toBe(409);
  });

  it("API-GUIDE-GET answers the page's title, order, Markdown, version and file", async () => {
    hub = await withFiles({ "w/guides/getting-started/install.md": INSTALL });
    const res = await hub.app.inject({ method: "GET", url: `${G}/getting-started/install` });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-GUIDE-GET");
    expect(res.headers.etag).toBe(`"${sha256(INSTALL)}"`);
    expect(res.json()).toMatchObject({
      path: "getting-started/install", title: "Install the SDK", order: 2, text: INSTALL, version: sha256(INSTALL), updatedBy: null,
      body: "Install it.\n\n## Install\n\n### With npm\n\n`npm i`\n",
    });
    expect(Date.parse(res.json().updatedAt)).not.toBeNaN();
    expect((await hub.app.inject({ method: "GET", url: `${G}/getting-started/missing` })).statusCode).toBe(404);
  });
});

describe("US-H2.1/AC5 saving a guide with the version check", () => {
  const onDisk = () => readFile(join(hub!.dataDir, "w", "guides", "install.md"), "utf8");
  const put = (send: Send, text: string, headers: Record<string, string> = {}) =>
    send({ method: "PUT", url: `${G}/install`, headers: { ...MD, ...headers }, payload: text });

  it("an editor saves with the current version; a stale one is 409 and the file stays; the editor is recorded", async () => {
    hub = await withFiles({ "w/guides/install.md": INSTALL });
    const editor = await member("editor@hub.test", "editor");
    const edited = INSTALL.replace("Install it.", "Install it today.");

    expect((await put(editor, edited)).statusCode).toBe(428);
    const ok = await put(editor, edited, { "if-match": `"${sha256(INSTALL)}"` });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.headers["x-api-id"]).toBe("API-GUIDE-SAVE");
    expect(ok.json()).toMatchObject({ path: "install", title: "Install the SDK", version: sha256(edited) });
    expect(ok.headers.etag).toBe(`"${sha256(edited)}"`);
    expect(await onDisk()).toBe(edited);

    const stale = await put(editor, INSTALL, { "if-match": `"${sha256(INSTALL)}"` });
    expect(stale.statusCode, stale.body).toBe(409);
    expect(stale.json().version).toBe(sha256(edited));
    expect(await onDisk()).toBe(edited);

    const read = (await hub.app.inject({ method: "GET", url: `${G}/install` })).json();
    expect(read.updatedBy).toEqual({ email: "editor@hub.test", name: "editor" });
    expect(Date.now() - Date.parse(read.updatedAt)).toBeLessThan(60_000);
  });

  it("one of two saves on the same version wins; the other gets 409", async () => {
    hub = await withFiles({ "w/guides/install.md": INSTALL });
    const editor = await member("editor@hub.test", "editor");
    const tag = { "if-match": sha256(INSTALL) };
    const answers = await Promise.all([put(editor, `${INSTALL}A\n`, tag), put(editor, `${INSTALL}B\n`, tag)]);
    expect(answers.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  });

  it("If-None-Match: * creates a guide in a new folder, once; a page without a title is 422", async () => {
    hub = await withFiles({ "w/guides/install.md": INSTALL });
    const editor = await member("editor@hub.test", "editor");
    const create = (text: string) => editor({ method: "PUT", url: `${G}/deep/er/new-page`, headers: { ...MD, "if-none-match": "*" }, payload: text });
    expect((await create("## No frontmatter\n")).statusCode).toBe(422);
    const made = await create(page("New page"));
    expect(made.statusCode, made.body).toBe(201);
    expect(await readFile(join(hub.dataDir, "w", "guides", "deep", "er", "new-page.md"), "utf8")).toBe(page("New page"));
    expect((await create(page("Again"))).statusCode).toBe(409);
  });

  it("a viewer reads a guide but API-GUIDE-SAVE answers 403 and the file stays", async () => {
    hub = await withFiles({ "w/guides/install.md": INSTALL });
    const viewer = await member("viewer@hub.test", "viewer");
    expect((await viewer({ method: "GET", url: `${G}/install` })).statusCode).toBe(200);
    const res = await put(viewer, `${INSTALL}x\n`, { "if-match": sha256(INSTALL) });
    expect(res.statusCode, res.body).toBe(403);
    expect(res.headers["x-api-id"]).toBe("API-GUIDE-SAVE");
    expect(await onDisk()).toBe(INSTALL);
  });
});

describe("US-H2.1/AC6 only guides of the user's workspaces", () => {
  it("a non-member gets 404 for another workspace's tree, guides and endpoints; a member reads them", async () => {
    hub = await withFiles({ "w/guides/a.md": page("A guide"), "w2/guides/b.md": page("Secret guide") });
    const viewer = await member("viewer@hub.test", "viewer", "w");
    const other = await member("other@hub.test", "viewer", "w2");
    expect((await viewer({ method: "GET", url: G })).json().tree).toEqual([{ kind: "page", path: "a", slug: "a", title: "A guide" }]);
    expect((await other({ method: "GET", url: "/api/workspaces/w2/guides" })).json().tree).toEqual([{ kind: "page", path: "b", slug: "b", title: "Secret guide" }]);
    for (const url of ["/api/workspaces/w2/guides", "/api/workspaces/w2/guides/b", "/api/workspaces/w2/endpoints"]) {
      const res = await viewer({ method: "GET", url });
      expect(res.statusCode, url).toBe(404);
      expect(res.body).not.toContain("Secret");
    }
    for (const url of [G, `${G}/a`, "/api/workspaces/w/endpoints"]) expect((await other({ method: "GET", url })).statusCode, url).toBe(404);
  });

  it("a guide path can't leave its workspace's guides folder", async () => {
    hub = await withFiles({ "w/guides/a.md": page("A"), "w2/guides/b.md": page("Secret guide") });
    for (const tail of ["..%2F..%2Fw2%2Fguides%2Fb", "a%2F..%2F..%2F..%2Fw2%2Fguides%2Fb", ".editors.json", "%2Fetc%2Fpasswd"]) {
      const res = await hub.app.inject({ method: "GET", url: `${G}/${tail}` });
      expect(res.statusCode, tail).toBe(400);
      expect(res.body).not.toContain("Secret");
    }
  });
});

const guideFile = (path: string) => readFile(join(hub!.dataDir, "w", "guides", ...path.split("/")), "utf8");
const create = (send: Send, payload: object) => send({ method: "POST", url: G, payload });

describe("US-H7.2/AC4 new pages and folders, named by ODF", () => {
  it("a new page is <folder>/<slug>.md with its title; a taken name gets a number", async () => {
    hub = await withFiles({ "w/guides/start/install.md": INSTALL });
    const editor = await member("editor@hub.test", "editor");
    const made = await create(editor, { kind: "page", parent: "start", title: "Install" });
    expect(made.statusCode, made.body).toBe(201);
    expect(made.headers["x-api-id"]).toBe("API-GUIDE-CREATE");
    expect(made.json()).toMatchObject({ path: "start/install-2", title: "Install", created: true });
    expect(await guideFile("start/install-2.md")).toBe("---\ntitle: Install\n---\n");
    expect(await guideFile("start/install.md")).toBe(INSTALL);

    const top = await create(editor, { kind: "page", parent: "", title: "Đăng nhập: bước 1" });
    expect(top.json()).toMatchObject({ path: "dang-nhap-buoc-1", title: "Đăng nhập: bước 1" });
    expect((await editor({ method: "GET", url: `${G}/dang-nhap-buoc-1` })).json()).toMatchObject({ title: "Đăng nhập: bước 1", updatedBy: { email: "editor@hub.test" } });
  });

  it("a new folder gets an index.md, never a _group.md; the first one may start an empty workspace", async () => {
    hub = await startHub();
    await collection(hub.app);
    const editor = await member("editor@hub.test", "editor");
    const made = await create(editor, { kind: "folder", parent: "", title: "Next steps" });
    expect(made.statusCode, made.body).toBe(201);
    expect(made.json().path).toBe("next-steps/index");
    expect(await readdir(join(hub.dataDir, "w", "guides", "next-steps"))).toEqual(["index.md"]);
    expect(await guideFile("next-steps/index.md")).toBe("---\ntitle: Next steps\n---\n");
    expect((await create(editor, { kind: "folder", parent: "next-steps", title: "Next steps" })).json().path).toBe("next-steps/next-steps/index");
  });

  it("a long title still gives a page the tree lists; what can't be named or placed is refused", async () => {
    hub = await withFiles({ "w/guides/a.md": page("A") });
    const editor = await member("editor@hub.test", "editor");
    const long = await create(editor, { kind: "page", parent: "", title: "word ".repeat(40) });
    expect(long.statusCode, long.body).toBe(201);
    const tree = (await editor({ method: "GET", url: G })).json().tree as { path: string }[];
    expect(tree.map((n) => n.path)).toContain(long.json().path);
    for (const [body, status] of [
      [{ kind: "page", parent: "", title: " " }, 400],
      [{ kind: "asset", parent: "", title: "A" }, 400],
      [{ kind: "page", parent: "../w2", title: "A" }, 400],
      [{ kind: "page", parent: "missing", title: "A" }, 404],
      [{ kind: "page", parent: "", title: "日本語" }, 422],
    ] as const) expect((await create(editor, body)).statusCode, JSON.stringify(body)).toBe(status);
  });

  it("API-GUIDE-MOVE moves the folder when a page has the same name and kind says folder", async () => {
    hub = await withFiles({ "w/guides/setup.md": page("Setup page"), "w/guides/setup/a.md": page("A") });
    const editor = await member("editor@hub.test", "editor");
    const res = await editor({ method: "POST", url: `${G}/move`, payload: { from: "setup", to: "moved", kind: "folder" } });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({ kind: "folder", from: "setup", to: "moved" });
    expect(await guideFile("moved/a.md")).toBe(page("A"));
    expect(await guideFile("setup.md")).toBe(page("Setup page"));
  });
});

describe("US-H7.2/AC5 API-GUIDE-DELETE removes a page or an empty folder", () => {
  const remove = (send: Send, path: string, headers: Record<string, string> = {}) => send({ method: "DELETE", url: `${G}/${path}`, headers });
  const trashed = async (send: Send): Promise<string[]> => (await send({ method: "GET", url: "/api/trash" })).json().items.map((i: { path: string }) => i.path);

  it("a page goes; a missing page or folder is 404", async () => {
    hub = await withFiles({ "w/guides/install.md": INSTALL });
    const editor = await member("editor@hub.test", "editor");
    const tag = { "if-match": `"${sha256(INSTALL)}"` };
    const res = await remove(editor, "install", tag);
    expect(res.statusCode, res.body).toBe(204);
    expect(res.headers["x-api-id"]).toBe("API-GUIDE-DELETE");
    expect((await editor({ method: "GET", url: `${G}/install` })).statusCode).toBe(404);
    expect((await remove(editor, "install", tag)).statusCode).toBe(404);
    expect((await remove(editor, "install?kind=folder")).statusCode).toBe(404);
  });

  it("a folder with a page in it is 409 and stays; with only its own page it goes, the page to the trash", async () => {
    hub = await withFiles({ "w/guides/start/index.md": page("Start"), "w/guides/start/_group.md": page("Old", 1), "w/guides/start/a.md": page("A") });
    const editor = await member("editor@hub.test", "editor");
    const full = await remove(editor, "start?kind=folder");
    expect(full.statusCode, full.body).toBe(409);
    expect(full.json().error).toContain("a.md");
    expect(await guideFile("start/index.md")).toBe(page("Start"));
    expect(await trashed(editor)).toEqual([]);

    expect((await remove(editor, "start/a", { "if-match": sha256(page("A")) })).statusCode).toBe(204);
    const res = await remove(editor, "start");
    expect(res.statusCode, res.body).toBe(204);
    expect(await readdir(join(hub.dataDir, "w", "guides"))).not.toContain("start");
    expect((await trashed(editor)).sort()).toEqual(["start/a", "start/index"]);
  });
});

describe("US-H7.2/AC6 a viewer changes nothing", () => {
  it("create, save, move and delete answer 403 and the files stay", async () => {
    hub = await withFiles({ "w/guides/install.md": INSTALL, "w/guides/start/index.md": page("Start") });
    const viewer = await member("viewer@hub.test", "viewer");
    const tag = { "if-match": `"${sha256(INSTALL)}"` };
    for (const call of [
      { method: "POST", url: G, payload: { kind: "page", parent: "", title: "New" } },
      { method: "POST", url: G, payload: { kind: "folder", parent: "", title: "New" } },
      { method: "PUT", url: `${G}/install`, headers: { ...MD, ...tag }, payload: page("Mine") },
      { method: "POST", url: `${G}/move`, payload: { from: "install", to: "moved" } },
      { method: "DELETE", url: `${G}/install`, headers: tag },
      { method: "DELETE", url: `${G}/start?kind=folder` },
    ] as const) expect((await viewer(call)).statusCode, `${call.method} ${call.url}`).toBe(403);
    expect((await readdir(join(hub.dataDir, "w", "guides"))).sort()).toEqual(["install.md", "start"]);
    expect(await guideFile("install.md")).toBe(INSTALL);
  });
});

// US-H7.3

const CASES = fileURLToPath(new URL("../../../standard/odf/conformance/", import.meta.url));
interface OdfNode { kind: string; path: string; slug: string; title: string; order: number | null; page?: string; children?: OdfNode[] }
interface OdfTarget { kind: string; path: string; heading?: string }
interface OdfCase {
  title?: string;
  page?: string;
  children: OdfNode[];
  links?: Record<string, { href: string; target: OdfTarget | null }[]>;
  symlinks?: { path: string; to: string }[];
}
interface Shown { kind: string; path: string; slug: string; title: string; order?: number; page?: string; children?: Shown[] }

const caseNames = readdirSync(CASES, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
const expectedOf = (name: string) => JSON.parse(readFileSync(join(CASES, name, "expected.json"), "utf8")) as OdfCase;
const bare = (file: string) => file.replace(/\.md$/i, "");

/** A case's items as API-GUIDE-TREE shows them: pages and groups, by guide path. */
const shown = (nodes: OdfNode[]): Shown[] => nodes.flatMap((n): Shown[] => {
  if (n.kind !== "page" && n.kind !== "folder") return [];
  const rest = { slug: n.slug, title: n.title, ...(n.order === null ? {} : { order: n.order }) };
  return n.kind === "page"
    ? [{ kind: "page", path: bare(n.path), ...rest }]
    : [{ kind: "group", path: n.path, ...rest, ...(n.page ? { page: bare(n.page) } : {}), children: shown(n.children ?? []) }];
});

async function withCase(name: string): Promise<OdfCase> {
  const dir = await mkdtemp(join(tmpdir(), "beepost-hub-"));
  const guides = join(dir, "w", "guides");
  await cp(join(CASES, name, "input"), guides, { recursive: true });
  const expected = expectedOf(name);
  for (const s of expected.symlinks ?? []) await symlink(s.to, join(guides, ...s.path.split("/")));
  hub = await startHub(dir);
  return expected;
}

const urlOf = (path: string) => `${G}/${path.split("/").map(encodeURIComponent).join("/")}`;
const treeOf = async (): Promise<Shown[]> => {
  const res = await hub!.app.inject({ method: "GET", url: G });
  expect(res.statusCode, res.body).toBe(200);
  return res.json().tree;
};
const linksIn = async (page: string, hrefs: string[]) => {
  const res = await hub!.app.inject({ method: "POST", url: `${G}/links`, payload: { page, hrefs } });
  expect(res.statusCode, res.body).toBe(200);
  expect(res.headers["x-api-id"]).toBe("API-GUIDE-LINKS");
  return res.json().links as Record<string, { kind: string; path: string; anchor?: string }>;
};

describe("US-H7.3/AC1 the ODF conformance cases", () => {
  it.each(caseNames)("%s: the tree is the case's, and every page opens with its title", async (name) => {
    const expected = await withCase(name);
    const root: Shown[] = expected.page
      ? [{ kind: "page", path: bare(expected.page), slug: bare(expected.page).toLowerCase(), title: expected.title! }]
      : [];
    const tree = await treeOf();
    expect(tree).toEqual([...root, ...shown(expected.children)]);

    const open = async (path: string, title: string) => {
      const res = await hub!.app.inject({ method: "GET", url: urlOf(path) });
      expect(res.statusCode, `${path} ${res.body}`).toBe(200);
      expect(res.json()).toMatchObject({ path, title });
    };
    const walk = async (nodes: Shown[]): Promise<void> => {
      for (const n of nodes) {
        const page = n.kind === "page" ? n.path : n.page;
        if (page) await open(page, n.title);
        await walk(n.children ?? []);
      }
    };
    await walk(tree);
  });

  it("an odf.json the standard refuses answers 422 with the reason", async () => {
    hub = await withFiles({ "w/guides/odf.json": '{ "odf": 2 }', "w/guides/a.md": "# A\n" });
    const res = await hub.app.inject({ method: "GET", url: G });
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toContain("odf.json");
  });
});

describe("US-H7.3/AC2 titles, number prefixes and URL slugs", () => {
  it("a title is the frontmatter's, the first # heading's or the file name's; a prefix orders, and order wins", async () => {
    hub = await withFiles({
      "w/guides/01-intro.md": "Text.\n",
      "w/guides/2_setup.md": "# Set it up\n",
      "w/guides/10 Advanced/tips.md": "## Not a title\n",
      "w/guides/last.md": "---\ntitle: Really first\norder: 1\n---\n# Other\n",
    });
    expect((await treeOf()).map((n) => [n.path, n.title, n.slug])).toEqual([
      ["last", "Really first", "last"], ["01-intro", "Intro", "intro"], ["2_setup", "Set it up", "setup"], ["10 Advanced", "Advanced", "advanced"],
    ]);
  });

  it("public URLs are the slugs; a slug set on the hub overrides them and URLs from before ODF redirect", async () => {
    const dir = await mkdtemp(join(tmpdir(), "beepost-hub-"));
    const start = join(dir, "docs", "guides", "start");
    await mkdir(start, { recursive: true });
    await writeFile(join(start, "index.md"), "# Start here\n");
    await writeFile(join(start, "01-intro.md"), "# Intro\n");
    await writeFile(join(start, "日本語.md"), "# Japanese\n");
    hub = await startHub(dir, { publicDocs: true });
    const { app } = hub;
    const set = await app.inject({ method: "PUT", url: "/api/workspaces/docs/audience", payload: { folder: "start", audience: "public" } });
    expect(set.statusCode, set.body).toBe(200);
    const pages = async () => (await app.inject({ method: "GET", url: "/api/public/docs" })).json().pages;
    const open = (path: string) => app.inject({ method: "GET", url: `/api/public/docs/page?path=${encodeURIComponent(path)}` });
    const japanese = `/docs/start/${encodeURIComponent("日本語")}`;
    expect(await pages()).toEqual({ "start/index": "/docs/start", "start/01-intro": "/docs/start/intro", "start/日本語": japanese });
    expect((await open("start")).json()).toMatchObject({ path: "start/index", title: "Start here", url: "/docs/start" });
    expect((await open("start/日本語")).json()).toMatchObject({ path: "start/日本語", url: japanese });
    for (const [old, now] of [["start/01-intro", "start%2Fintro"], ["start/index", "start"]] as const) {
      const res = await open(old);
      expect(res.statusCode, old).toBe(301);
      expect(res.headers.location).toBe(`/api/public/docs/page?path=${now}`);
    }

    const slug = await app.inject({ method: "PUT", url: "/api/workspaces/docs/slug", payload: { page: "start/01-intro", slug: "begin" } });
    expect(slug.statusCode, slug.body).toBe(200);
    expect((await pages())["start/01-intro"]).toBe("/docs/start/begin");
    expect((await open("start/intro")).headers.location).toBe("/api/public/docs/page?path=start%2Fbegin");
    expect(await readdir(start)).toContain("01-intro.md");
  });
});

describe("US-H7.3/AC3 folder pages", () => {
  it("index.md, else README.md, is the group's page, title and order; the root's is the first page", async () => {
    hub = await withFiles({
      "w/guides/README.md": "# Welcome\n",
      "w/guides/a.md": "---\norder: -5\n---\n# A\n",
      "w/guides/zoo/index.md": "---\norder: -9\n---\n# The zoo\n",
      "w/guides/zoo/README.md": "# Read me\n",
      "w/guides/02-setup/readme.md": "No title.\n",
    });
    expect(await treeOf()).toEqual([
      { kind: "page", path: "README", slug: "readme", title: "Welcome" },
      {
        kind: "group", path: "zoo", slug: "zoo", title: "The zoo", order: -9, page: "zoo/index",
        children: [{ kind: "page", path: "zoo/README", slug: "readme", title: "Read me" }],
      },
      { kind: "page", path: "a", slug: "a", title: "A", order: -5 },
      { kind: "group", path: "02-setup", slug: "setup", title: "Setup", page: "02-setup/readme", children: [] },
    ]);
    // Never "Readme": the folder names it.
    expect((await hub.app.inject({ method: "GET", url: urlOf("02-setup/readme") })).json().title).toBe("Setup");
  });

  it("a folder's page is found by search, named once in its breadcrumb", async () => {
    hub = await withFiles({ "w/guides/zoo/index.md": "# The zoo\n\nGiraffes live here.\n" });
    const res = await hub.app.inject({ method: "GET", url: "/api/search?q=giraffes" });
    const hits = res.json().groups.flatMap((g: { hits: { breadcrumb: string }[] }) => g.hits) as { breadcrumb: string }[];
    expect(hits.map((h) => h.breadcrumb)).toEqual(["w › Guides › The zoo"]);
  });
});

describe("US-H7.3/AC4 names", () => {
  it("spaces, capitals and other letters are listed and opened; hidden names, node_modules and other files are not", async () => {
    const folder = "Hướng dẫn";
    hub = await withFiles({
      "w/guides/Getting Started.md": "Hello.\n",
      [`w/guides/${folder.normalize("NFD")}/${"Cài đặt".normalize("NFD")}.md`]: "# Cài đặt\n",
      "w/guides/.hidden.md": "# Hidden\n",
      "w/guides/.git/notes.md": "# Git\n",
      "w/guides/node_modules/pkg/README.md": "# Package\n",
      "w/guides/notes.markdown": "# Not ODF\n",
      "w/guides/notes.txt": "text",
    });
    expect((await treeOf()).flatMap((n) => [n.path, ...(n.children ?? []).map((c) => c.path)])).toEqual(["Getting Started", folder, `${folder}/Cài đặt`]);
    const inner = await hub.app.inject({ method: "GET", url: urlOf(`${folder}/Cài đặt`) });
    expect(inner.json()).toMatchObject({ path: `${folder}/Cài đặt`, title: "Cài đặt" });
    for (const path of [".hidden", ".git/notes", "node_modules/pkg/README", "a/../b", "a\0b"]) {
      expect((await hub.app.inject({ method: "GET", url: `${G}/${encodeURIComponent(path)}` })).statusCode, path).toBe(400);
    }

    // A page without frontmatter, or any title, is edited as it is.
    const saved = await hub.app.inject({
      method: "PUT", url: urlOf("Getting Started"), headers: { ...MD, "if-match": sha256("Hello.\n") }, payload: "Hello again.\n",
    });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json().title).toBe("Getting Started");
    expect(await guideFile("Getting Started.md")).toBe("Hello again.\n");
  });

  it("a symbolic link out of the guides folder is not listed and not opened", async () => {
    const dir = await mkdtemp(join(tmpdir(), "beepost-hub-"));
    await mkdir(join(dir, "w", "guides"), { recursive: true });
    await writeFile(join(dir, "secret.md"), "# Secret\n");
    await symlink(join(dir, "secret.md"), join(dir, "w", "guides", "out.md"));
    hub = await startHub(dir);
    expect(await treeOf()).toEqual([]);
    const res = await hub.app.inject({ method: "GET", url: `${G}/out` });
    expect(res.statusCode).toBe(404);
    expect(res.body).not.toContain("Secret");
  });
});

describe("US-H7.3/AC5 links", () => {
  it.each(caseNames.filter((n) => expectedOf(n).links))("%s: each link leads where the case says", async (name) => {
    const { links } = await withCase(name);
    for (const [page, list] of Object.entries(links!)) {
      const found = await linksIn(bare(page), list.map((l) => l.href));
      for (const { href, target } of list) {
        const to = found[href];
        if (target?.kind === "page") expect(to, href).toMatchObject({ kind: "page", path: bare(target.path) });
        else if (target?.kind === "operation") expect(to, href).toEqual({ kind: "operation", path: target.path });
        else if (target?.kind === "folder") {
          expect(to?.kind, href).toBe("page");
          if (target.path) expect(to!.path.startsWith(`${target.path}/`), href).toBe(true);
        } else expect(to, href).toBeUndefined();
      }
    }
  });

  it("an anchor is the portal's id of the heading; a folder opens its page, else the first page in it", async () => {
    hub = await withFiles({
      "w/guides/setup.md": "# Setup\n\n## Install\n\n### With npm\n",
      "w/guides/start/use.md": "# Use\n",
      "w/guides/start/index.md": "# Start\n",
      "w/guides/more/b.md": "# B\n",
    });
    expect(await linksIn("start/use", ["../setup.md#install", "../setup.md#with-npm", "../setup.md#install-with-npm", "./", "../more", "../setup", "https://x.test"])).toEqual({
      "../setup.md#install": { kind: "page", path: "setup", anchor: "install" },
      "../setup.md#with-npm": { kind: "page", path: "setup", anchor: "install-with-npm" },
      "../setup.md#install-with-npm": { kind: "page", path: "setup", anchor: "install-with-npm" },
      "./": { kind: "page", path: "start/index" },
      "../more": { kind: "page", path: "more/b" },
    });
    expect((await hub.app.inject({ method: "POST", url: `${G}/links`, payload: { page: "nope", hrefs: [] } })).statusCode).toBe(404);
    expect((await hub.app.inject({ method: "POST", url: `${G}/links`, payload: { page: "setup", hrefs: "a" } })).statusCode).toBe(400);
  });
});

describe("US-H7.3/AC6 a guides folder of H2", () => {
  it("_group.md still names and orders its group, and a page's body and title are as before", async () => {
    hub = await withFiles({
      "w/guides/setup/_group.md": page("Set up", 1),
      "w/guides/setup/install.md": INSTALL,
      "w/guides/about.md": page('"About: us"', 2, "Us.\n"),
    });
    expect(await treeOf()).toEqual([
      { kind: "group", path: "setup", slug: "setup", title: "Set up", order: 1, children: [{ kind: "page", path: "setup/install", slug: "install", title: "Install the SDK", order: 2 }] },
      { kind: "page", path: "about", slug: "about", title: "About: us", order: 2 },
    ]);
    expect((await hub.app.inject({ method: "GET", url: `${G}/about` })).json()).toMatchObject({ title: "About: us", order: 2, body: "Us.\n" });
  });
});

describe("US-H2.1/AC7 the endpoints an api: link may name", () => {
  it("API-GUIDE-ENDPOINTS lists the method and path of the workspace's request notebooks", async () => {
    hub = await startHub();
    await collection(hub.app);
    for (const [file, text] of [
      ["cart.json", request("Create cart", "post", "{{baseUrl}}/v1/carts/")],
      ["nested/get.json", request("Get cart", "GET", "https://api.test/v1/carts/{id}?expand=items")],
      ["bare.json", request("No path", "GET", "{{baseUrl}}")],
    ] as const) expect((await importBytes(hub.app, file, text)).statusCode).toBe(201);
    const res = await hub.app.inject({ method: "GET", url: "/api/workspaces/w/endpoints" });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-GUIDE-ENDPOINTS");
    expect(res.json().endpoints).toEqual([
      { method: "POST", path: "/v1/carts", name: "Create cart", collection: "c", file: "cart.json" },
      { method: "GET", path: "/v1/carts/{id}", name: "Get cart", collection: "c", file: "nested/get.json" },
    ]);
  });
});
