// US-H7.2 — SCR-MANAGE-CONTENT through the app's routes, against a mocked hub (fetch) that keeps the files: the tree, the
// editor and the preview (AC1), the frontmatter panel (AC2), stale saves and unsaved changes (AC3), create, rename, drag
// and delete (AC4, AC5), and a viewer's read-only screen (AC6). US-H12.4/AC3: an editor's screen on a git source that is
// read only in the hub.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EditorView } from "@codemirror/view";
import { BrowserRouter, MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "../api";
import { App } from "../App";

const G = "/api/workspaces/w/guides";
const INSTALL = "---\ntitle: Install\norder: 1\n---\n## Steps\n\nCall [the carts](api:GET /v1/carts).\n";

interface File { text: string; version: string; by: string }
interface Call { method: string; path: string; body?: string; ifMatch?: string }
let role: Role;
/** API-SOURCE-GET's source: null while no repository is attached. */
let source: { url: string; branch: string; readOnly: boolean } | null;
let files: Record<string, File>;
let calls: Call[];

const reply = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const titleOf = (text: string) => /title: (.*?)\r?\n/.exec(text)?.[1] ?? "";

function tree() {
  const page = (path: string) => ({ kind: "page", path, title: titleOf(files[path]!.text) });
  const paths = Object.keys(files);
  const start = paths.filter((p) => p.startsWith("start/")).map(page);
  return [
    { kind: "group", path: "start", title: "Start", children: start },
    { kind: "group", path: "more", title: "More", children: [{ kind: "page", path: "more/faq", title: "FAQ" }] },
    ...paths.filter((p) => !p.includes("/")).map(page),
  ];
}

async function hub(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const { pathname, search } = new URL(String(input), "http://hub.test");
  const method = init?.method ?? "GET";
  // US-H7.3: API-GUIDE-LINKS changes nothing, so it is not among the calls.
  if (pathname === `${G}/links`) return reply(200, { links: { "../setup.md#install": { kind: "page", path: "setup", anchor: "install" } } });
  const ifMatch = (init?.headers as Record<string, string> | undefined)?.["if-match"];
  if (method !== "GET") calls.push({ method, path: `${pathname}${search}`, body: init?.body as string | undefined, ifMatch });
  const fixed: Record<string, unknown> = {
    "/api/auth/me": { user: { id: "u1", email: "me@hub.test", name: "Me", admin: false, disabled: false, createdAt: "" }, csrfToken: "csrf-1" },
    "/api/workspaces": { workspaces: [{ name: "w", createdAt: "", role }] },
    "/api/workspaces/w/endpoints": { endpoints: [{ method: "GET", path: "/v1/carts", name: "Carts", collection: "c", file: "carts.json" }] },
    "/api/notifications": { unread: 0, notifications: [] },
    "/api/workspaces/w/source": { source, deployKey: null },
  };
  if (pathname in fixed) return reply(200, fixed[pathname]);
  // US-H7.4/AC5: API-GUIDE-ASSET-UPLOAD puts the file in the page's assets/ folder.
  if (pathname === "/api/workspaces/w/guide-assets" && method === "POST") {
    const name = new URLSearchParams(search).get("name")!;
    return reply(201, { path: `start/assets/${name}`, link: `assets/${encodeURIComponent(name)}` });
  }
  if (pathname === G && method === "GET") return reply(200, { tree: tree(), audiences: {} });
  if (pathname === G && method === "POST") {
    files["start/new-page"] = { text: "---\ntitle: New page\n---\n", version: "n1", by: "Me" };
    return reply(201, { path: "start/new-page", title: "New page", version: "n1", created: true });
  }
  if (pathname === `${G}/move`) {
    const { from, to, kind } = JSON.parse(String(init?.body)) as Record<string, string>;
    if (files[from!]) {
      files[to!] = files[from!]!;
      delete files[from!];
    }
    return reply(200, { kind, from, to });
  }
  const path = decodeURIComponent(pathname.slice(G.length + 1));
  const file = files[path];
  if (method === "DELETE") {
    delete files[path];
    return reply(204, undefined);
  }
  if (!file) return reply(404, { error: `no guide ${path}` });
  if (method === "PUT") {
    if (ifMatch !== `"${file.version}"`) return reply(409, { error: "changed", version: file.version });
    files[path] = { text: String(init?.body), version: `${file.version}+`, by: "Me" };
    return reply(200, { path, title: titleOf(files[path]!.text), version: files[path]!.version });
  }
  return reply(200, { path, title: titleOf(file.text), body: "", text: file.text, version: file.version, updatedAt: "2026-12-01T00:00:00Z", updatedBy: { email: "x@hub.test", name: file.by } });
}

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}
const open = (page = "start/install") => render(<MemoryRouter initialEntries={[`/w/w/manage/content${page && `/${page}`}`]}><App /><Where /></MemoryRouter>);
const where = () => screen.getByTestId("where").textContent;
const tree$ = () => screen.findByRole("navigation", { name: "Guides" });
const preview = () => screen.findByRole("article", { name: "Preview" });
async function editor(): Promise<EditorView> {
  const content = await screen.findByRole("textbox", { name: "Guide Markdown" });
  return EditorView.findFromDOM(content.closest<HTMLElement>(".cm-editor")!)!;
}
async function type(text: string): Promise<void> {
  const view = await editor();
  act(() => view.dispatch({ changes: { from: view.state.doc.length, insert: view.state.toText(text) } }));
}
const save = () => screen.getByRole("button", { name: "Save" });
const saves = () => calls.filter((c) => c.method === "PUT");
async function choose(of: string, item: string): Promise<void> {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: `More actions for ${of}` }));
  await user.click(screen.getByRole("menuitem", { name: item }));
}

beforeAll(() => import("./MarkdownEditor")); // the lazy bundle, so the first test doesn't wait for it
beforeEach(() => {
  role = "editor";
  source = null;
  calls = [];
  files = {
    "start/install": { text: INSTALL, version: "v1", by: "Me" },
    "start/usage": { text: "---\ntitle: Usage\n---\nUse it.\n", version: "u1", by: "Me" },
    about: { text: "---\ntitle: About\n---\nAbout us.\n", version: "a1", by: "Me" },
  };
  vi.stubGlobal("fetch", vi.fn(hub));
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "prompt").mockReturnValue(null);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("US-H7.2 SCR-MANAGE-CONTENT", () => {
  it("AC1: shows the tree, the page's Markdown and its preview by the portal's renderer", async () => {
    open();
    const nav = await tree$();
    expect(await within(nav).findByRole("link", { name: "Install" })).toHaveAttribute("aria-current", "page");
    expect((await editor()).state.sliceDoc()).toBe(INSTALL);
    const shown = within(await preview());
    expect(shown.getByRole("heading", { name: "Install", level: 1 })).toBeInTheDocument();
    expect(await shown.findByRole("heading", { name: "Steps" })).toHaveAttribute("id", "steps");
    expect(shown.getByRole("link", { name: "the carts" })).toHaveAttribute("href", "/w/w/api/GET/v1/carts");
    await type("## Next\n");
    expect(await shown.findByRole("heading", { name: "Next" })).toBeInTheDocument();
  });

  it("US-H7.3/AC5: a link typed in the text opens its page from the preview; an unresolved one stays as written", async () => {
    open();
    await editor();
    await type("See [setup](../setup.md#install) and [old](usage).\n");
    const shown = within(await preview());
    await waitFor(() => expect(shown.getByRole("link", { name: "setup" })).toHaveAttribute("href", "/w/w/manage/content/setup#install"));
    expect(shown.getByRole("link", { name: "old" })).toHaveAttribute("href", "usage");
  });

  it("US-H7.4/AC2: an image next to the page shows in the preview through API-GUIDE-ASSET", async () => {
    open();
    await editor();
    await type("![Shot](./img/shot.png) ![Logo](../assets/x.svg)\n");
    const shown = within(await preview());
    expect(await shown.findByRole("img", { name: "Shot" })).toHaveAttribute("src", "/api/workspaces/w/guide-assets/start/img/shot.png");
    expect(shown.getByRole("img", { name: "Logo" })).toHaveAttribute("src", "/api/workspaces/w/guide-assets/assets/x.svg");
  });

  it("US-H7.4/AC5: an image pasted, or a PDF dropped, in the editor goes next to the page and its link is inserted", async () => {
    open();
    const view = await editor();
    act(() => view.dispatch({ selection: { anchor: view.state.doc.length } }));
    const shot = new File([new Uint8Array([137, 80, 78, 71])], "shot.png", { type: "image/png" });
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", { value: { files: [shot], types: ["Files"], getData: () => "" } });
    act(() => { view.contentDOM.dispatchEvent(paste); });
    await waitFor(() => expect(view.state.sliceDoc()).toBe(`${INSTALL}![shot](assets/shot.png)`));
    expect(paste.defaultPrevented).toBe(true);

    // jsdom has no layout: the drop falls at the end of the text.
    const fell = vi.spyOn(view, "posAtCoords").mockReturnValue(view.state.doc.length);
    const pdf = new File(["%PDF-1.7"], "spec.pdf", { type: "application/pdf" });
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", { value: { files: [pdf], types: ["Files"], getData: () => "" } });
    act(() => { view.contentDOM.dispatchEvent(drop); });
    await waitFor(() => expect(view.state.sliceDoc()).toBe(`${INSTALL}![shot](assets/shot.png)[spec](assets/spec.pdf)`));
    expect(fell).toHaveBeenCalled();

    const up = calls.filter((c) => c.path.startsWith("/api/workspaces/w/guide-assets"));
    expect(up.map((c) => c.path)).toEqual([
      "/api/workspaces/w/guide-assets?page=start%2Finstall&name=shot.png",
      "/api/workspaces/w/guide-assets?page=start%2Finstall&name=spec.pdf",
    ]);
    expect(up[0]!.body as unknown).toBe(shot);
    const shown = within(await preview());
    expect(await shown.findByRole("img", { name: "shot" })).toHaveAttribute("src", "/api/workspaces/w/guide-assets/start/assets/shot.png");
    // The image is there since the paste; the preview may still be rendering the dropped file's link.
    expect(await shown.findByRole("link", { name: "spec" })).toHaveAttribute("href", "/api/workspaces/w/guide-assets/start/assets/spec.pdf");
  });

  it("AC1: a page picked in the tree opens in the editor", async () => {
    open("");
    await userEvent.click(await within(await tree$()).findByRole("link", { name: "About" }));
    expect(where()).toBe("/w/w/manage/content/about");
    expect((await editor()).state.sliceDoc()).toBe(files.about!.text);
  });

  it("AC2: the panel sets title and order; other keys, comments, CRLF and the body stay byte for byte", async () => {
    const rest = "x-owner: ops # on call\r\ntags:\r\n  - a\r\n---\r\n# Hi  \r\n\r\n*  a\r\n\tb\r\n\r\n";
    files["start/install"]!.text = `---\r\ntitle: Install\r\norder: 2\r\n${rest}`;
    open();
    const title = await screen.findByLabelText("Title");
    expect(title).toHaveValue("Install");
    expect(screen.getByLabelText("Order")).toHaveValue(2);
    await editor();
    fireEvent.change(title, { target: { value: "Install it" } });
    fireEvent.change(screen.getByLabelText("Order"), { target: { value: "3" } });
    const next = `---\r\ntitle: Install it\r\norder: 3\r\n${rest}`;
    expect((await editor()).state.sliceDoc()).toBe(next);
    await userEvent.click(save());
    await waitFor(() => expect(saves()).toEqual([{ method: "PUT", path: `${G}/start/install`, body: next, ifMatch: '"v1"' }]));
  });

  it("AC3: a second save goes on the version of the first", async () => {
    open();
    await type("One.\n");
    await userEvent.click(save());
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    expect(save()).toBeDisabled();
    await type("Two.\n");
    await userEvent.click(save());
    await waitFor(() => expect(saves().map((c) => c.ifMatch)).toEqual(['"v1"', '"v1+"']));
    expect(files["start/install"]!.text).toBe(`${INSTALL}One.\nTwo.\n`);
  });

  it("AC3: a stale save names who changed the page; keep mine saves over it", async () => {
    open();
    await type("Mine.\n");
    files["start/install"] = { text: `${INSTALL}Theirs.\n`, version: "v2", by: "Ann" };
    await userEvent.click(save());
    expect(await screen.findByRole("alert")).toHaveTextContent("Changed by Ann");
    expect(files["start/install"]!.text).toBe(`${INSTALL}Theirs.\n`);
    expect((await editor()).state.sliceDoc()).toBe(`${INSTALL}Mine.\n`);
    await userEvent.click(screen.getByRole("button", { name: "Keep mine" }));
    await waitFor(() => expect(files["start/install"]!.text).toBe(`${INSTALL}Mine.\n`));
    expect(saves().at(-1)?.ifMatch).toBe('"v2"');
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("AC3: reload theirs shows the other version and saves nothing", async () => {
    open();
    await type("Mine.\n");
    files["start/install"] = { text: `${INSTALL}Theirs.\n`, version: "v2", by: "Ann" };
    await userEvent.click(save());
    await userEvent.click(await screen.findByRole("button", { name: "Reload theirs" }));
    await waitFor(async () => expect((await editor()).state.sliceDoc()).toBe(`${INSTALL}Theirs.\n`));
    expect(saves()).toHaveLength(1);
    expect(save()).toBeDisabled();
  });

  it("AC3: unsaved changes warn before another page opens and before the tab closes", async () => {
    const confirm = vi.mocked(window.confirm).mockReturnValue(false);
    const closes = () => {
      const e = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(e);
      return !e.defaultPrevented;
    };
    open();
    await editor();
    expect(closes()).toBe(true);
    await type("Mine.\n");
    expect(closes()).toBe(false);
    const link = within(await tree$()).getByRole("link", { name: "Usage" });
    await userEvent.click(link);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(where()).toBe("/w/w/manage/content/start/install");
    expect((await editor()).state.sliceDoc()).toBe(`${INSTALL}Mine.\n`);

    confirm.mockReturnValue(true);
    await userEvent.click(link);
    expect(where()).toBe("/w/w/manage/content/start/usage");
    await editor();
    expect(closes()).toBe(true);
  });

  it("AC3: Back warns too, and a refusal keeps the page and its changes", async () => {
    const confirm = vi.mocked(window.confirm).mockReturnValue(false);
    window.history.replaceState(null, "", "/w/w/manage/content/about");
    render(<BrowserRouter><App /><Where /></BrowserRouter>);
    const nav = within(await tree$());
    await userEvent.click(await nav.findByRole("button", { name: "Start" }));
    await userEvent.click(nav.getByRole("link", { name: "Install" }));
    await waitFor(async () => expect((await editor()).state.sliceDoc()).toBe(INSTALL));
    await type("Mine.\n");
    act(() => window.history.back());
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(window.location.pathname).toBe("/w/w/manage/content/start/install"));
    expect(where()).toBe("/w/w/manage/content/start/install");
    expect((await editor()).state.sliceDoc()).toBe(`${INSTALL}Mine.\n`);

    confirm.mockReturnValue(true);
    act(() => window.history.back());
    await waitFor(() => expect(where()).toBe("/w/w/manage/content/about"));
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("AC4: a new page in a folder is made by the hub and opens", async () => {
    vi.mocked(window.prompt).mockReturnValue(" New page ");
    open("");
    await choose("Start", "New page…");
    await waitFor(() => expect(where()).toBe("/w/w/manage/content/start/new-page"));
    expect(calls.map((c) => [c.method, c.path, JSON.parse(c.body!)])).toEqual([["POST", G, { kind: "page", parent: "start", title: "New page" }]]);
    expect(await within(await tree$()).findByRole("link", { name: "New page" })).toBeInTheDocument();
  });

  it("AC4: New folder asks the hub for a folder at the top", async () => {
    vi.mocked(window.prompt).mockReturnValue("Guides");
    open("");
    await userEvent.click(await screen.findByRole("button", { name: "New folder" }));
    await waitFor(() => expect(calls.map((c) => JSON.parse(c.body!))).toEqual([{ kind: "folder", parent: "", title: "Guides" }]));
  });

  it("AC4: rename and drag move the page, and the open page stays open", async () => {
    vi.mocked(window.prompt).mockReturnValue("setup");
    open();
    await editor();
    await choose("Install", "Rename…");
    await waitFor(() => expect(where()).toBe("/w/w/manage/content/start/setup"));
    const nav = within(await tree$());
    const dataTransfer = { setData: () => undefined };
    await waitFor(() => expect(nav.getByRole("link", { name: "Install" })).toHaveAttribute("href", "/w/w/manage/content/start/setup"));
    fireEvent.dragStart(nav.getByRole("link", { name: "About" }), { dataTransfer });
    fireEvent.dragOver(nav.getByRole("button", { name: "Start" }), { dataTransfer });
    fireEvent.drop(nav.getByRole("button", { name: "Start" }), { dataTransfer });
    await waitFor(() => expect(calls.map((c) => JSON.parse(c.body!))).toEqual([
      { from: "start/install", to: "start/setup", kind: "page" },
      { from: "about", to: "start/about", kind: "page" },
    ]));
    expect(where()).toBe("/w/w/manage/content/start/setup");
  });

  it("AC5: delete sends the page's version and closes it; a folder is named as one", async () => {
    open();
    await editor();
    await choose("Install", "Delete…");
    await waitFor(() => expect(where()).toBe("/w/w/manage/content"));
    expect(calls).toEqual([{ method: "DELETE", path: `${G}/start/install?kind=page`, body: undefined, ifMatch: '"v1"' }]);
    await choose("More", "Delete…");
    await waitFor(() => expect(calls.at(-1)?.path).toBe(`${G}/more?kind=folder`));
  });

  it("AC6: a viewer reads the page and its preview, with nothing to change it", async () => {
    role = "viewer";
    open();
    const view = await editor();
    expect(view.state.readOnly).toBe(true);
    expect(view.contentDOM).toHaveAttribute("contenteditable", "false");
    expect(await within(await preview()).findByRole("heading", { name: "Steps" })).toBeInTheDocument();
    expect(screen.getByLabelText("Title")).toBeDisabled();
    expect(screen.getByLabelText("Order")).toBeDisabled();
    for (const name of ["Save", "New page", "New folder", /^More actions/]) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(within(await tree$()).getByRole("link", { name: "Usage" }).closest("[draggable=true]")).toBeNull();
  });
});

describe("US-H12.4/AC3 SCR-MANAGE-CONTENT on a git source", () => {
  it.each(["https://git.example.com/acme/docs.git", "git@git.example.com:acme/docs.git"])(
    "read only (%s): an editor sees the pages without edit, new, move or delete, and why, with a link to the repository",
    async (url) => {
      source = { url, branch: "main", readOnly: true };
      open();
      const why = await screen.findByText(/read only in the hub/i);
      expect(within(why).getByRole("link")).toHaveAttribute("href", expect.stringMatching(/^https:\/\/git\.example\.com\/acme\/docs(\.git)?$/));

      expect(await within(await preview()).findByRole("heading", { name: "Steps" })).toBeInTheDocument();
      const view = await editor();
      expect(view.state.sliceDoc()).toBe(INSTALL);
      expect(view.state.readOnly).toBe(true);
      expect(screen.getByLabelText("Title")).toBeDisabled();
      expect(screen.getByLabelText("Order")).toBeDisabled();
      for (const name of ["Save", "New page", "New folder", /^More actions/]) expect(screen.queryByRole("button", { name })).toBeNull();
      expect(within(await tree$()).getByRole("link", { name: "Usage" }).closest("[draggable=true]")).toBeNull();
      // Audiences aren't in the repository: they are still set here (AC4).
      expect(screen.getByRole("button", { name: "Who can read…" })).toBeInTheDocument();
      expect(calls).toEqual([]);
    },
  );

  it("not read only: an editor edits as before and no reason shows", async () => {
    source = { url: "https://git.example.com/acme/docs.git", branch: "main", readOnly: false };
    open();
    await type("More.\n");
    await userEvent.click(save());
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New page" })).toBeInTheDocument();
    expect(screen.queryByText(/read only in the hub/i)).toBeNull();
  });
});
