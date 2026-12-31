// US-H7.7/AC3 — the conflict view of SCR-MANAGE-CONTENT: a save the git repository refused shows the repository's text
// beside the user's, and the resolved text is saved on the repository's version (alone, and in the editor through the
// app's routes against a mocked hub). AC4: a save that was committed but not pushed says so on the page.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { EditorView } from "prosemirror-view";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { ConflictView } from "./ConflictView";
import { editorViews } from "./MarkdownEditor";

const G = "/api/workspaces/w/guides";
const BASE = "# Install\n\nLine one.\n";
const REMOTE = "# Install\n\nLine one, the laptop's.\n";
const MINE = `${BASE}Mine.\n`;
const RESOLVED = "# Install\n\nLine one, the laptop's.\n\nMine.\n";
const CONFLICT = { path: "install", remote: REMOTE, mine: MINE, version: "v-remote" };

interface Put { path: string; ifMatch?: string; body: string }
let puts: Put[];
/** What the next API-GUIDE-SAVEs answer, in turn; then 200. */
let answers: Response[];
let page: { text: string; version: string };

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function hub(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const { pathname } = new URL(String(input), "http://hub.test");
  const method = init?.method ?? "GET";
  const fixed: Record<string, unknown> = {
    "/api/auth/me": { user: { id: "u1", email: "me@hub.test", name: "Me", admin: false, disabled: false, createdAt: "" }, csrfToken: "csrf-1" },
    "/api/workspaces": { workspaces: [{ name: "w", createdAt: "", role: "editor" }] },
    "/api/workspaces/w/endpoints": { endpoints: [] },
    "/api/notifications": { unread: 0, notifications: [] },
  };
  if (pathname in fixed) return reply(200, fixed[pathname]);
  if (pathname === `${G}/links`) return reply(200, { links: {} });
  if (pathname === G) return reply(200, { tree: [{ kind: "page", path: "install", title: "Install" }], audiences: {} });
  if (pathname === `${G}/install`) {
    if (method === "PUT") {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      puts.push({ path: pathname, ifMatch: headers["if-match"], body: String(init?.body) });
      const next = answers.shift();
      if (next) return next;
      page = { text: String(init?.body), version: `${page.version}+` };
      return reply(200, { path: "install", title: "Install", version: page.version });
    }
    return reply(200, { path: "install", title: "Install", body: "", text: page.text, version: page.version, updatedAt: "2026-12-01T00:00:00Z", updatedBy: null });
  }
  return reply(404, { error: `no ${pathname}` });
}

const open = () => render(<MemoryRouter initialEntries={["/w/w/manage/content/install"]}><App /></MemoryRouter>);
async function editor(): Promise<EditorView> {
  await waitFor(() => expect(document.querySelector(".editor__doc")).not.toBeNull());
  return editorViews.get(document.querySelector(".editor__doc")!)!;
}
/** What the editor shows, as text. */
const shownText = async () => (await editor()).state.doc.textContent;
/** Types a paragraph in the empty line at the end. */
async function type(text: string): Promise<void> {
  const view = await editor();
  act(() => view.dispatch(view.state.tr.insertText(text, view.state.doc.content.size - 1)));
}

beforeEach(() => {
  puts = [];
  answers = [];
  page = { text: BASE, version: "v1" };
  vi.stubGlobal("fetch", vi.fn(hub));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("US-H7.7/AC3 ConflictView", () => {
  it("shows the repository's version beside mine, starts from mine, and Use theirs / Use mine fill the resolved text", async () => {
    render(<ConflictView ws="w" path="install" conflict={CONFLICT} onResolved={vi.fn()} onDiscard={vi.fn()} />);
    const view = within(screen.getByRole("region", { name: "Conflict" }));
    expect(view.getByRole("alert")).toHaveTextContent("Someone changed the same lines in the repository");
    expect(view.getByLabelText("Repository's version").textContent).toBe(REMOTE);
    expect(view.getByLabelText("Your version").textContent).toBe(MINE);
    const box = view.getByLabelText("Resolved text");
    expect(box).toHaveValue(MINE);
    await userEvent.click(view.getByRole("button", { name: "Use theirs" }));
    expect(box).toHaveValue(REMOTE);
    await userEvent.click(view.getByRole("button", { name: "Use mine" }));
    expect(box).toHaveValue(MINE);
  });

  it("saves the resolved text on the repository's version", async () => {
    const onResolved = vi.fn();
    render(<ConflictView ws="w" path="install" conflict={CONFLICT} onResolved={onResolved} onDiscard={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Resolved text"), { target: { value: RESOLVED } });
    await userEvent.click(screen.getByRole("button", { name: "Save resolved" }));
    await waitFor(() => expect(onResolved).toHaveBeenCalledTimes(1));
    expect(puts).toEqual([{ path: `${G}/install`, ifMatch: '"v-remote"', body: RESOLVED }]);
    expect(onResolved).toHaveBeenCalledWith(expect.objectContaining({ path: "install", version: "v1+" }), RESOLVED);
  });

  it("a resolved save that fails shows its error and keeps the view", async () => {
    answers = [reply(409, { error: "install has changed since version v-remote", version: "v9" })];
    const onResolved = vi.fn();
    render(<ConflictView ws="w" path="install" conflict={CONFLICT} onResolved={onResolved} onDiscard={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Save resolved" }));
    expect(await screen.findByText("install has changed since version v-remote")).toBeInTheDocument();
    expect(onResolved).not.toHaveBeenCalled();
    expect(screen.getByRole("region", { name: "Conflict" })).toBeInTheDocument();
  });
});

describe("US-H7.7 SCR-MANAGE-CONTENT on a workspace with a git repo", () => {
  it("AC3: a save the repository refused shows both versions in the editor; the resolved text saves on the repository's version", async () => {
    answers = [reply(409, { error: "install was changed in the repository on the same lines: nothing was pushed", conflict: CONFLICT })];
    open();
    await type("Mine.");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    const view = within(await screen.findByRole("region", { name: "Conflict" }));
    expect(view.getByLabelText("Repository's version").textContent).toBe(REMOTE);
    expect(view.getByLabelText("Your version").textContent).toBe(MINE);
    expect(await shownText()).toBe("InstallLine one.Mine.");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.change(view.getByLabelText("Resolved text"), { target: { value: RESOLVED } });
    await userEvent.click(view.getByRole("button", { name: "Save resolved" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Conflict" })).toBeNull());
    expect(puts.map((p) => p.ifMatch)).toEqual(['"v1"', '"v-remote"']);
    expect(puts[1]!.body).toBe(RESOLVED);
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    await waitFor(async () => expect(await shownText()).toBe("InstallLine one, the laptop's.Mine."));
  });

  it("AC3: Discard mine shows the repository's version and saves nothing", async () => {
    answers = [reply(409, { error: "conflict", conflict: CONFLICT })];
    open();
    await type("Mine.");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await userEvent.click(await screen.findByRole("button", { name: "Discard mine" }));
    await waitFor(async () => expect(await shownText()).toBe("InstallLine one, the laptop's."));
    expect(screen.queryByRole("region", { name: "Conflict" })).toBeNull();
    expect(puts).toHaveLength(1);
  });

  it("AC4: a save that was committed but not pushed says so on the page", async () => {
    answers = [reply(200, { path: "install", title: "Install", version: "v2", git: { commit: "abc", pushed: false, error: "git: fatal: unable to access: 503" } })];
    open();
    await type("More.\n");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/not pushed to the repository: git: fatal: unable to access: 503/)).toBeInTheDocument();
  });
});
