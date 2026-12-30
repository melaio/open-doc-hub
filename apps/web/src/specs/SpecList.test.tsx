// US-H11.3 — SCR-SPEC-LIST through the app's routes, against a mocked hub (fetch): the default branch's specs (AC1;
// API-SPEC-LIST), another branch in the URL and one that is gone (AC2), search and status (AC3), archived specs (AC4), the
// label of a spec approved on this branch only (AC5), problems and a repository without specs/ (AC6), and the portal's Specs
// tab with the choice of repository (AC7; API-SPECREPO-LIST).
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Access } from "../api";
import { App } from "../App";

const BASE = "/api/workspaces/w/spec-repos";
const AT = "2026-12-28T10:00:00.000Z";
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const URL_A = "https://github.com/acme/specs.git";
const URL_B = "https://gitlab.com/acme/product.git";

const repoOf = (id: string, url: string) => ({
  id, url, credential: "none", publicKey: null, defaultBranch: "main", head: COMMIT, lastFetchAt: AT, lastError: null, addedAt: AT, addedBy: "u1",
});
const specOf = (id: string, title: string, status: "draft" | "approved", patch: Record<string, unknown> = {}) => ({
  path: `specs/${id}-x`, id, title, status, archived: false, done: 0, total: 0, onlyHere: false, ...patch,
});
const listOf = (ref: string, specs: ReturnType<typeof specOf>[], patch: Record<string, unknown> = {}) => ({
  ref, defaultBranch: "main", branches: ["main", "spec/a"], commit: COMMIT, folder: true, specs, problems: [] as { file: string; reason: string }[], ...patch,
});

let role: Access;
let repos: ReturnType<typeof repoOf>[];
/** API-SPEC-LIST's answers by `<repository> <branch>`; a branch that isn't here is gone. */
let lists: Record<string, ReturnType<typeof listOf>>;
let asked: string[];

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function hub(input: RequestInfo | URL): Promise<Response> {
  const { pathname, searchParams } = new URL(String(input), "http://hub.test");
  const repo = /^\/api\/workspaces\/w\/spec-repos\/([^/]+)\/specs$/.exec(pathname)?.[1];
  if (repo) {
    const ref = searchParams.get("ref") || "main";
    asked.push(`${repo} ${ref}`);
    const list = lists[`${repo} ${ref}`];
    return list ? reply(200, list) : reply(404, { error: `no branch ${ref} in this repository` });
  }
  asked.push(pathname);
  const answers: Record<string, unknown> = {
    "/api/auth/me": { user: { id: "u1", email: "me@hub.test", name: "Me", admin: false, disabled: false, createdAt: "" }, csrfToken: "csrf-1" },
    "/api/workspaces": { workspaces: [{ name: "w", createdAt: "", role }] },
    "/api/workspaces/w/comments/inbox": { threads: [], more: false },
    "/api/notifications": { unread: 0, notifications: [] },
    ...(role === "reader" ? {} : { [BASE]: { repos, deployKey: null } }),
  };
  return pathname in answers ? reply(200, answers[pathname]) : reply(404, { error: `no mock for ${pathname}` });
}

function Where() {
  const { pathname, search } = useLocation();
  return <p data-testid="where">{pathname + search}</p>;
}
const where = () => new URL(screen.getByTestId("where").textContent ?? "", "http://hub.test");

const open = (url = "/w/w/specs") => render(<MemoryRouter initialEntries={[url]}><App /><Where /></MemoryRouter>);
const row = (id: string) => screen.findByRole("row", { name: new RegExp(`^${id}\\b`) });
/** The ids listed, in order. */
const ids = () => screen.queryAllByRole("row").map((r) => within(r).queryAllByRole("cell")[0]?.textContent).filter((t) => t !== undefined);
const tabs = () => within(screen.getByRole("navigation", { name: "Docs" })).getAllByRole("link").map((t) => t.textContent);

beforeEach(() => {
  role = "viewer";
  repos = [repoOf("r1", URL_A)];
  lists = {
    "r1 main": listOf("main", [
      specOf("A1", "Alpha", "draft", { done: 1, total: 3 }),
      specOf("A2", "Refunds", "approved", { done: 2, total: 2 }),
      specOf("B1", "Alphabet", "approved"),
      specOf("A0", "Old alpha", "approved", { path: "specs/_archive/A0-x", archived: true }),
    ]),
    "r1 spec/a": listOf("spec/a", [specOf("C1", "Gamma", "approved", { onlyHere: true }), specOf("A2", "Refunds", "approved")]),
  };
  asked = [];
  vi.stubGlobal("fetch", vi.fn(hub));
});
afterEach(() => vi.unstubAllGlobals());

describe("US-H11.3/AC1 SCR-SPEC-LIST", () => {
  it("shows the default branch's specs: id, title, draft or approved, and stories done out of the total", async () => {
    open();
    const cells = async (id: string) => within(await row(id)).getAllByRole("cell").map((c) => c.textContent);
    expect(await cells("A1")).toEqual(["A1", "Alpha", "draft", "1/3"]);
    expect(await cells("A2")).toEqual(["A2", "Refunds", "approved", "2/2"]);
    expect(document.querySelector('[data-screen-id="SCR-SPEC-LIST"]')).not.toBeNull();
    expect(screen.getByRole("combobox", { name: "Branch" })).toHaveValue("main");
  });
});

describe("US-H11.3/AC2 SCR-SPEC-LIST: branches", () => {
  it("choosing a branch changes the list and the URL, and that URL opens the same branch for another member", async () => {
    const user = userEvent.setup();
    const first = open();
    await row("A1");
    await user.selectOptions(screen.getByRole("combobox", { name: "Branch" }), "spec/a");
    await row("C1");
    expect(ids()).toEqual(["C1", "A2"]);
    const url = where();
    expect(url.pathname).toBe("/w/w/specs/r1");
    expect(url.searchParams.get("branch")).toBe("spec/a");
    first.unmount();

    role = "editor";
    asked = [];
    open(url.pathname + url.search);
    await row("C1");
    expect(screen.getByRole("combobox", { name: "Branch" })).toHaveValue("spec/a");
    expect(asked).toContain("r1 spec/a");
    expect(asked).not.toContain("r1 main");
  });

  it("reports a branch that no longer exists, with a link to the default one", async () => {
    const user = userEvent.setup();
    open("/w/w/specs/r1?branch=spec%2Fgone");
    expect(await screen.findByRole("alert")).toHaveTextContent("spec/gone");
    expect(ids()).toEqual([]);
    await user.click(screen.getByRole("link", { name: /default branch/i }));
    await row("A1");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(where().searchParams.get("branch")).toBeNull();
  });
});

describe("US-H11.3/AC3 SCR-SPEC-LIST: search and status", () => {
  it("matches id and title whatever the case, together with the status filter", async () => {
    const user = userEvent.setup();
    open();
    await row("A1");
    const search = screen.getByRole("searchbox", { name: "Search specs" });
    const status = screen.getByRole("combobox", { name: "Status" });
    await user.type(search, "ALPHA");
    expect(ids()).toEqual(["A1", "B1"]);
    await user.selectOptions(status, "approved");
    expect(ids()).toEqual(["B1"]);
    await user.clear(search);
    expect(ids()).toEqual(["A2", "B1"]);
    await user.type(search, "a2");
    expect(ids()).toEqual(["A2"]);
    await user.selectOptions(status, "draft");
    expect(ids()).toEqual([]);
  });
});

describe("US-H11.3/AC4 SCR-SPEC-LIST: archived specs", () => {
  it("stay hidden, from a search too, until Show archived is on", async () => {
    const user = userEvent.setup();
    open();
    await row("A1");
    expect(ids()).toEqual(["A1", "A2", "B1"]);
    await user.type(screen.getByRole("searchbox", { name: "Search specs" }), "old");
    expect(ids()).toEqual([]);
    const show = screen.getByRole("checkbox", { name: /^Show archived/ });
    expect(show).not.toBeChecked();
    await user.click(show);
    expect(ids()).toEqual(["A0"]);
    await user.click(show);
    expect(ids()).toEqual([]);
  });
});

describe("US-H11.3/AC5 SCR-SPEC-LIST: approved on this branch only", () => {
  it("labels the spec with both branches' names, and no other spec", async () => {
    open("/w/w/specs/r1?branch=spec%2Fa");
    expect(within(await row("C1")).getByText("Approved on spec/a, not in main yet")).toBeInTheDocument();
    expect(await row("A2")).not.toHaveTextContent("Approved on");
  });
});

describe("US-H11.3/AC6 SCR-SPEC-LIST: problems and empty states", () => {
  it("lists the malformed files under Problems with path and reason, beside the specs", async () => {
    const problems = [
      { file: "specs/A1-x/US-A1.2-two.md", reason: "no frontmatter (--- id: … ---)" },
      { file: "", reason: "dependency cycle through US-A1.1" },
    ];
    lists["r1 main"] = { ...lists["r1 main"]!, problems };
    open();
    await row("A1");
    const shown = screen.getByRole("region", { name: /^Problems/ });
    const items = within(shown).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent(problems[0]!.file);
    expect(items[0]).toHaveTextContent(problems[0]!.reason);
    expect(items[1]).toHaveTextContent(problems[1]!.reason);
  });

  it("says that a repository has no specs/ folder, and shows no Problems", async () => {
    lists["r1 main"] = listOf("main", [], { folder: false });
    const { container } = open();
    await waitFor(() => expect(container).toHaveTextContent(/has no specs\/ folder/));
    expect(screen.queryByRole("region", { name: /^Problems/ })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("US-H11.3/AC7 the portal's Specs tab", () => {
  it("every member of a workspace with a spec repository gets it; without one, or as a group reader, nobody does", async () => {
    const user = userEvent.setup();
    for (const as of ["viewer", "editor", "owner"] as const) {
      role = as;
      const shown = open("/w/w/comments");
      await waitFor(() => expect(tabs(), as).toEqual(["Guides", "API Reference", "Specs"]));
      shown.unmount();
    }
    const member = open("/w/w/comments");
    await user.click(await screen.findByRole("link", { name: "Specs" }));
    await row("A1");
    expect(screen.getByRole("link", { name: "Specs" })).toHaveAttribute("aria-current", "page");
    member.unmount();

    repos = [];
    asked = [];
    const none = open("/w/w/comments");
    await waitFor(() => expect(asked).toContain(BASE));
    await screen.findByTitle("Your role in w");
    expect(tabs()).toEqual(["Guides", "API Reference"]);
    none.unmount();

    repos = [repoOf("r1", URL_A)];
    role = "reader";
    open("/w/w/comments");
    await screen.findByTitle("Your role in w");
    expect(tabs()).toEqual(["Guides", "API Reference"]);
  });

  it("with several repositories the member chooses one, which the URL keeps; with one there is nothing to choose", async () => {
    const user = userEvent.setup();
    const one = open();
    await row("A1");
    expect(screen.queryByRole("combobox", { name: "Repository" })).toBeNull();
    one.unmount();

    repos = [repoOf("r1", URL_A), repoOf("r2", URL_B)];
    lists["r2 main"] = listOf("main", [specOf("P1", "Product", "draft")]);
    open("/w/w/specs/r1?branch=spec%2Fa");
    await row("C1");
    const choice = screen.getByRole("combobox", { name: "Repository" });
    expect(within(choice).getAllByRole("option")).toHaveLength(2);
    await user.selectOptions(choice, within(choice).getByRole("option", { name: /acme\/product/ }));
    await row("P1");
    expect(ids()).toEqual(["P1"]);
    expect(where().pathname).toBe("/w/w/specs/r2");
    // A branch of the first repository means nothing in the second.
    expect(where().searchParams.get("branch")).toBeNull();
    expect(asked).not.toContain("r2 spec/a");
  });
});
