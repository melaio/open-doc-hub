// US-H11.6 — SCR-SPEC-PULL through the app's routes, against a mocked hub (fetch): the changed specs with their stories and
// criteria marked (AC1, AC2), the Diff tab (AC3), the commit, the approvals and the link to the forge (AC4), and a new commit
// that arrives while the page is open (AC5). API-SPECPULL-GET, with ?head=1 for the last commit alone.
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";

const BASE = "/api/workspaces/w/spec-repos";
const AT = "2026-12-28T10:00:00.000Z";
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const NEWER = "fedcba9876543210fedcba9876543210fedcba98";
const REPO = "https://github.com/acme/specs";
const PULL = `${REPO}/pull/12`;
const NEW_COMMITS = /new commits/i;
/** Longer than the page waits between two looks at the last commit. */
const A_WHILE = 120_000;

const ac = (id: string, text: string, change: string | null, patch: Record<string, unknown> = {}) => ({ id, text, done: false, change, before: null, ...patch });
const story = (id: string, title: string, change: string | null, criteria: ReturnType<typeof ac>[]) => ({
  id, title, path: `specs/A1-alpha/${id}.md`, status: "todo", change, body: `The words of ${id}.`, ac: criteria,
});
const spec = (path: string, id: string, title: string, change: string, body: string, stories: ReturnType<typeof story>[] = []) =>
  ({ path: `specs/${path}`, id, title, status: "draft", change, body, stories });

const ALPHA = () => spec("A1-alpha", "A1", "Alpha", "changed", "# A1 — Alpha\n\nPeople pay in **two** steps.\n", [
  story("US-A1.1", "One card", "changed", [
    ac("AC1", "It stays.", null),
    ac("AC2", "It has the new words.", "changed", { before: "It has the old words." }),
    ac("AC3", "It gets its tick.", "ticked", { done: true }),
    ac("AC4", "It loses its tick.", "unticked"),
    ac("AC5", "It goes.", "removed"),
    ac("AC6", "It is new.", "added"),
  ]),
  story("US-A1.2", "Two cards", "removed", [ac("AC1", "It goes with its story.", "removed")]),
  story("US-A1.3", "Three cards", "added", [ac("AC1", "It comes with its story.", "added")]),
  story("US-A1.4", "No card", null, [ac("AC1", "It is the same.", null)]),
]);

const viewOf = (patch: Record<string, unknown> = {}) => ({
  forge: "github", url: PULL, number: 12, title: "Approve <b>refunds</b>", author: "bao", source: "spec/a", target: "feature/b",
  commit: COMMIT, approvers: ["bo", "cy"],
  specs: [
    ALPHA(),
    spec("C3-gamma", "C3", "Gamma", "removed", "# C3 — Gamma\n\nGone.\n"),
    spec("E5-epsilon", "E5", "Epsilon", "added", "# E5 — Epsilon\n\nBrand new.\n"),
  ],
  files: [
    { path: "specs/A1-alpha/US-A1.1.md", diff: "@@ -1,2 +1,2 @@\n-the old line\n+the <i>new</i> line\n" },
    { path: "specs/README.md", diff: "@@ -1 +1 @@\n-Old rules.\n+New rules.\n" },
  ],
  outside: 3,
  ...patch,
});

/** What the hub answers now. */
let view: ReturnType<typeof viewOf>;
/** The forge fails: the hub's 502. */
let failing: string | undefined;
let asked: string[];

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function hub(input: RequestInfo | URL): Promise<Response> {
  const { pathname, searchParams } = new URL(String(input), "http://hub.test");
  asked.push(pathname);
  if (pathname === `${BASE}/r1/pulls/12`) {
    if (failing) return reply(502, { error: failing });
    return reply(200, searchParams.get("head") === "1" ? { commit: view.commit } : view);
  }
  const answers: Record<string, unknown> = {
    "/api/auth/me": { user: { id: "u1", email: "me@hub.test", name: "Me", admin: false, disabled: false, createdAt: "" }, csrfToken: "csrf-1" },
    "/api/workspaces": { workspaces: [{ name: "w", createdAt: "", role: "viewer" }] },
    "/api/notifications": { unread: 0, notifications: [] },
    [BASE]: {
      repos: [{
        id: "r1", url: `${REPO}.git`, credential: "none", publicKey: null, defaultBranch: "main", head: COMMIT, lastFetchAt: AT, lastError: null, addedAt: AT, addedBy: "u1",
      }],
      deployKey: null,
    },
    [`${BASE}/r1/pulls`]: {
      forge: "github", unavailable: null, rules: [],
      pulls: [{ number: 12, title: view.title, author: "bao", source: "spec/a", target: "feature/b", specs: ["specs/A1-alpha"], approval: "approved" }],
    },
  };
  return pathname in answers ? reply(200, answers[pathname]) : reply(404, { error: `no mock for ${pathname}` });
}

const open = (url = "/w/w/specs/r1/pulls/12") => render(<MemoryRouter initialEntries={[url]}><App /></MemoryRouter>);
const heading = (name: string) => screen.findByRole("heading", { name });
/** The criterion `id` of a story: its list item. */
async function criterion(storyId: string, id: string): Promise<HTMLElement> {
  const items = within(await screen.findByRole("region", { name: storyId })).getAllByRole("listitem").filter((li) => li.textContent?.includes(id));
  expect(items, `${storyId}/${id}`).toHaveLength(1);
  return items[0]!;
}
const wait = () => act(async () => { await vi.advanceTimersByTimeAsync(A_WHILE); });

beforeEach(() => {
  view = viewOf();
  failing = undefined;
  asked = [];
  vi.stubGlobal("fetch", vi.fn(hub));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("US-H11.6/AC1 SCR-SPEC-PULL: the changed specs", () => {
  it("shows each with its text rendered, and its stories marked Added, Changed or Removed", async () => {
    open();
    await heading("A1 — Alpha Changed");
    expect(document.querySelector('[data-screen-id="SCR-SPEC-PULL"]')).not.toBeNull();
    await heading("C3 — Gamma Removed");
    await heading("E5 — Epsilon Added");
    expect(screen.getByText("two").tagName).toBe("STRONG");
    expect(screen.getByText("Brand new.")).toBeInTheDocument();
    await heading("US-A1.1 — One card Changed");
    await heading("US-A1.2 — Two cards Removed");
    await heading("US-A1.3 — Three cards Added");
    // The same as at the merge base: no mark.
    await heading("US-A1.4 — No card");
  });

  it("marks the criteria, and leaves the unchanged ones without a mark", async () => {
    open();
    expect(await criterion("US-A1.1", "AC5")).toHaveTextContent("Removed");
    expect(await criterion("US-A1.1", "AC6")).toHaveTextContent("Added");
    expect(await criterion("US-A1.2", "AC1")).toHaveTextContent("Removed");
    expect(await criterion("US-A1.3", "AC1")).toHaveTextContent("Added");
    const same = await criterion("US-A1.1", "AC1");
    expect(same).toHaveTextContent("It stays.");
    expect(same.textContent).not.toMatch(/added|changed|removed|ticked/i);
  });

  it("opens from its title in SCR-SPEC-PULLS", async () => {
    const user = userEvent.setup();
    open("/w/w/specs/r1/pulls");
    await user.click(await screen.findByRole("link", { name: "Approve <b>refunds</b>" }));
    await heading("A1 — Alpha Changed");
    expect(document.querySelector('[data-screen-id="SCR-SPEC-PULL"]')).not.toBeNull();
  });

  it("reports a forge that fails", async () => {
    failing = "GitHub can't be reached";
    open();
    expect(await screen.findByText(failing)).toHaveAttribute("role", "alert");
    expect(asked).toContain(`${BASE}/r1/pulls/12`);
  });
});

describe("US-H11.6/AC2 SCR-SPEC-PULL: a criterion", () => {
  it("reworded shows the old and the new text", async () => {
    open();
    const item = await criterion("US-A1.1", "AC2");
    expect(item).toHaveTextContent("Changed");
    expect(item.querySelector("del")).toHaveTextContent("It has the old words.");
    expect(item.querySelector("ins")).toHaveTextContent("It has the new words.");
  });

  it("whose box alone changed is marked Ticked or Unticked, with its text once", async () => {
    open();
    const ticked = await criterion("US-A1.1", "AC3");
    expect(within(ticked).getByText("Ticked")).toBeInTheDocument();
    expect(within(ticked).getByText(/It gets its tick\./)).toBeInTheDocument();
    const unticked = await criterion("US-A1.1", "AC4");
    expect(within(unticked).getByText("Unticked")).toBeInTheDocument();
    for (const item of [ticked, unticked]) {
      expect(item.querySelector("del, ins")).toBeNull();
      expect(item).not.toHaveTextContent("Changed");
    }
  });
});

describe("US-H11.6/AC3 SCR-SPEC-PULL: the Diff tab", () => {
  it("shows the raw diff of each file under specs/, and counts the others with a link to the forge", async () => {
    const user = userEvent.setup();
    open();
    const tab = await screen.findByRole("tab", { name: "Diff" });
    expect(screen.queryByText(/the old line/)).toBeNull();
    await user.click(tab);
    const file = await screen.findByRole("region", { name: "specs/A1-alpha/US-A1.1.md" });
    for (const line of ["@@ -1,2 +1,2 @@", "-the old line", "+the <i>new</i> line"]) expect(file.textContent, line).toContain(line);
    expect((await screen.findByRole("region", { name: "specs/README.md" })).textContent).toContain("+New rules.");
    const others = screen.getByRole("link", { name: /3 files outside specs\// });
    expect(others.getAttribute("href")?.startsWith(PULL)).toBe(true);
  });
});

describe("US-H11.6/AC4 SCR-SPEC-PULL: where it stands", () => {
  it("shows the commit being read, who approved on the forge, and Open on GitHub", async () => {
    open();
    await heading("A1 — Alpha Changed");
    expect(screen.getByText(COMMIT.slice(0, 7))).toBeInTheDocument();
    expect(screen.getByText(/approved by/i)).toHaveTextContent(/bo.*cy/);
    expect(screen.getByRole("link", { name: "Open on GitHub" })).toHaveAttribute("href", PULL);
    expect(screen.queryByRole("link", { name: "Open on GitLab" })).toBeNull();
  });

  it("says that nobody approved yet, and Open on GitLab for a merge request", async () => {
    const url = "https://gitlab.com/acme/specs/-/merge_requests/12";
    view = viewOf({ forge: "gitlab", url, approvers: [] });
    open();
    expect(await screen.findByRole("link", { name: "Open on GitLab" })).toHaveAttribute("href", url);
    expect(screen.getByText(/not approved/i)).toBeInTheDocument();
    expect(screen.queryByText(/approved by/i)).toBeNull();
  });
});

describe("US-H11.6/AC5 SCR-SPEC-PULL: a new commit while the page is open", () => {
  const NEW_TEXT = "People pay in one step.";
  const moved = () => viewOf({ commit: NEWER, specs: [spec("A1-alpha", "A1", "Alpha", "changed", `# A1 — Alpha\n\n${NEW_TEXT}\n`)] });
  // Only the page's own interval: Testing Library and user-event wait on real timeouts.
  beforeEach(() => { vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] }); });

  it("says New commits and offers Reload; the text changes only with Reload", async () => {
    const user = userEvent.setup();
    open();
    await heading("A1 — Alpha Changed");
    await wait();
    expect(screen.queryByText(NEW_COMMITS)).toBeNull();

    view = moved();
    await wait();
    expect(await screen.findByText(NEW_COMMITS)).toBeInTheDocument();
    await wait();
    expect(screen.getByText("two")).toBeInTheDocument();
    expect(screen.getByText(COMMIT.slice(0, 7))).toBeInTheDocument();
    expect(screen.queryByText(NEW_TEXT)).toBeNull();

    await user.click(screen.getByRole("button", { name: "Reload" }));
    expect(await screen.findByText(NEW_TEXT)).toBeInTheDocument();
    expect(screen.getByText(NEWER.slice(0, 7))).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(NEW_COMMITS)).toBeNull());
  });

  it("keeps the text when the forge can't be asked for a moment, and still tells of the next commit", async () => {
    open();
    await heading("A1 — Alpha Changed");
    failing = "GitHub can't be reached";
    await wait();
    expect(screen.getByText("two")).toBeInTheDocument();
    failing = undefined;
    view = moved();
    await wait();
    expect(await screen.findByText(NEW_COMMITS)).toBeInTheDocument();
  });
});
