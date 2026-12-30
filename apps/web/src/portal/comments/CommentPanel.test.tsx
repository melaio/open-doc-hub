// US-H6.6/AC1–AC3, AC5 — SCR-COMMENT-PANEL against a mocked hub (fetch): the panel of a guide, an API's overview, an endpoint
// and a notebook; commenting on selected text, the highlights and their threads; what each caller is offered; and mentions.
// AC4: the tree's counts as the portal shows them (API-COMMENT-COUNTS itself: apps/server/test/comments.test.ts).
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BeepostTool } from "../../beepost/BeepostTool";
import { SessionProvider } from "../../session";
import { ApiRefPage } from "../apiref/ApiRefPage";
import { GuideDetail } from "../GuideDetail";

// Beepost's own pages and store don't matter here.
vi.mock("../../beepost/melaio/screens/beequest/Flow", () => ({ FlowPage: () => null }));
vi.mock("../../beepost/melaio/screens/beequest/Request", () => ({ RequestPage: () => null }));
vi.mock("../../beepost/melaio/host/Alerts", () => ({ Alerts: () => null }));
vi.mock("../../beepost/melaio/store/beequest", () => {
  const state = { envId: undefined, profileOf: {}, items: [], setCurrent: () => undefined, setEnv: () => undefined, setProfile: () => undefined, load: async () => undefined };
  return { connectHub: async () => undefined, useBee: Object.assign((pick: (s: typeof state) => unknown) => pick(state), { getState: () => state }) };
});

const ANA = "0a0a0a0a-1111-4111-8111-000000000001";
const ME = { id: "u1", name: "Me" };
const BEN = { id: "u2", name: "Ben" };
const SENTENCE = "It expires after a day.";
/** It holds the guide's title, "Keys", too. */
const BODY = `Use the **api key** here. Keys are secret.\n\n${SENTENCE}\n`;
const GUIDE = "/w/w/guides/start/keys";
const PAGES = [
  ["a guide", GUIDE],
  ["an API's overview", "/w/w/c/billing/api"],
  ["an endpoint", "/w/w/c/billing/api/GET/invoices"],
  ["a notebook", "/w/w/c/c/beepost/x.json"],
] as const;

type Author = typeof ME;
interface Comment { id: string; author: Author; text: string; createdAt: string; editedAt: string | null; deleted: boolean; mentions?: Author[] }
interface Thread { id: string; createdAt: string; state: string; visibility: string; anchor: Record<string, unknown> | null; resolvedBy: Author | null; resolvedAt: string | null; comments: Comment[] }
interface Call { method: string; path: string; body: Record<string, unknown> }

let role: "viewer" | "owner" | "reader";
let threads: Thread[];
/** Whether the caller reads the page's comments. */
let readable: boolean;
let calls: Call[];
let asked: Record<string, string>[];
let scrolled: (string | null)[];
const scrollIntoView = Element.prototype.scrollIntoView;
const scrollTo = window.scrollTo;

const at = new Date().toISOString();
const comment = (id: string, author: Author, text: string, extra: Partial<Comment> = {}): Comment => ({ id, author, text, createdAt: at, editedAt: null, deleted: false, ...extra });
const thread = (id: string, comments: Comment[], extra: Partial<Thread> = {}): Thread =>
  ({ id, createdAt: at, state: "open", visibility: "members", anchor: null, resolvedBy: null, resolvedAt: null, comments, ...extra });
const ANCHOR = { quote: "expires", prefix: "Keys are secret. It ", suffix: " after a day.", offset: 42 };

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function apiPage(endpoint: string | null) {
  const api = { workspace: "w", collection: "billing", title: "Billing", version: "1", spec: "OpenAPI 3.0.3", category: null, syncedAt: at, document: "openapi.yaml", source: null };
  const page = endpoint
    ? {
        kind: "endpoint", notebook: null, id: endpoint, key: "k", method: "GET", path: "/invoices", name: "List invoices", description: SENTENCE, folder: [], servers: [],
        authorizations: [], parameters: { path: [], query: [], header: [], cookie: [] }, responses: [], samples: { curl: "curl", javascript: "js", python: "py", go: "go" },
      }
    : { kind: "overview", title: "Billing", version: "1", spec: "OpenAPI 3.0.3", description: SENTENCE, servers: [], auth: [], errors: [], endpoints: 1 };
  return { api, tree: [{ kind: "endpoint", id: "GET /invoices", method: "GET", path: "/invoices", name: "List invoices" }], page, markdown: `# ${page.kind}\n\n${SENTENCE}\n` };
}

function comments(method: string, path: string, body: Record<string, unknown>): Response {
  if (!readable) return reply(404, { error: "no guide start/keys" });
  if (method === "GET" && path === "/counts") {
    const open = threads.filter((t) => t.state === "open").length;
    return reply(200, { counts: open ? { "start/keys": open } : {} });
  }
  if (method === "GET") return reply(200, { threads });
  calls.push({ method, path, body });
  if (method === "POST") {
    const made = comment(`c-new${calls.length}`, ME, String(body.text));
    if (body.thread) threads = threads.map((t) => (t.id === body.thread ? { ...t, comments: [...t.comments, made] } : t));
    else threads = [...threads, thread("t-new", [made], { anchor: (body.anchor as Thread["anchor"]) ?? null, visibility: String(body.visibility ?? "shared") })];
    return reply(201, { ...made, thread: body.thread ?? "t-new" });
  }
  const id = path.split("/").at(-1);
  if (path.startsWith("/threads/")) {
    threads = threads.map((t) => (t.id === id ? { ...t, state: body.resolved ? "resolved" : "open", resolvedBy: body.resolved ? ME : null, resolvedAt: body.resolved ? at : null } : t));
    return reply(200, {});
  }
  if (method === "PATCH") threads = threads.map((t) => ({ ...t, comments: t.comments.map((c) => (c.id === id ? { ...c, text: String(body.text), editedAt: at } : c)) }));
  else threads = threads.map((t) => ({ ...t, comments: t.comments.filter((c) => c.id !== id) })).filter((t) => t.comments.length);
  return method === "DELETE" ? new Response(null, { status: 204 }) : reply(200, {});
}

async function hub(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const { pathname, searchParams } = new URL(String(input), "http://hub.test");
  const method = init.method ?? "GET";
  const w = "/api/workspaces/w";
  if (pathname === "/api/auth/me") return reply(200, { user: { ...ME, email: "me@hub.test", admin: false, disabled: false, createdAt: "" }, csrfToken: "csrf-1" });
  if (pathname === "/api/workspaces") return reply(200, { workspaces: [{ name: "w", createdAt: "", role }] });
  if (pathname === "/api/hub/config") return reply(200, { aiLinks: false });
  if (pathname === `${w}/guides`) return reply(200, { tree: [{ kind: "page", path: "start/keys", title: "Keys" }, { kind: "page", path: "start/other", title: "Other" }] });
  if (pathname === `${w}/endpoints`) return reply(200, { endpoints: [] });
  if (pathname === `${w}/guides/start/keys`) return reply(200, { path: "start/keys", title: "Keys", body: BODY, text: BODY, version: "v1", updatedAt: at, updatedBy: null });
  if (pathname === `${w}/collections/billing/apiref`) return reply(200, apiPage(searchParams.get("endpoint")));
  if (pathname === `${w}/collections/c/notebooks`) return reply(200, { notebooks: [{ id: "n", file: "x.json", kind: "request", name: "X", version: "v1", updatedAt: at, updatedBy: null }] });
  if (pathname === `${w}/collections/c/notebooks/x.json`) {
    const notebook = { format: "melaio-notebook", version: 1, kind: "request", name: "X", cells: [{ kind: "markdown", text: "# About" }, { kind: "beepost", data: {} }, { kind: "markdown", text: BODY }] };
    return reply(200, { file: "x.json", kind: "request", name: "X", version: "v1", notebook });
  }
  if (pathname === `${w}/mentions`) {
    asked.push(Object.fromEntries(searchParams));
    const people = [{ id: ANA, name: "Ana Ng", email: "ana@hub.test" }, { ...BEN, email: "ben@hub.test" }];
    return reply(200, { users: people.filter((p) => p.name.toLowerCase().startsWith((searchParams.get("q") ?? "").toLowerCase())) });
  }
  if (pathname.startsWith(`${w}/comments`)) return comments(method, pathname.slice(`${w}/comments`.length), init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {});
  return reply(404, { error: `no mock for ${method} ${pathname}` });
}

function open(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <SessionProvider>
        <Routes>
          <Route path="/w/:ws/guides/*" element={<GuideDetail />} />
          <Route path="/w/:ws/c/:col/api/*" element={<ApiRefPage />} />
          <Route path="/w/:ws/c/:col/beepost/*" element={<BeepostTool />} />
        </Routes>
      </SessionProvider>
    </MemoryRouter>,
  );
}

const panel = () => within(screen.getByRole("region", { name: "Comments" }));
/** Opens the panel with the page's comment button. */
async function openPanel(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: /^Comments/ }));
  return panel();
}
const items = () => panel().queryAllByRole("listitem").filter((li) => li.classList.contains("cm-thread"));
const itemOf = (text: string) => {
  const li = items().find((i) => i.textContent?.includes(text));
  if (!li) throw new Error(`no thread with ${text}`);
  return li;
};

/** Selects characters of the page's SENTENCE, as a reader does with the mouse. */
async function select(start: number, end: number) {
  const node = (await screen.findByText(SENTENCE)).firstChild!;
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  fireEvent(document, new Event("selectionchange"));
}
const layer = () => within(document.querySelector<HTMLElement>(".cm-marks")!);
const commentOnSelection = () => layer().findByRole("button", { name: "Comment" });

beforeEach(() => {
  role = "viewer";
  readable = true;
  threads = [thread("t-open", [comment("c1", BEN, "still true?")])];
  calls = [];
  asked = [];
  scrolled = [];
  vi.stubGlobal("fetch", vi.fn(hub));
  vi.spyOn(Range.prototype, "getClientRects").mockImplementation(() => [{ top: 100, left: 50, width: 80, height: 20 }] as unknown as DOMRectList);
  Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this.textContent); };
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
});
afterEach(() => {
  window.getSelection()?.removeAllRanges();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Element.prototype.scrollIntoView = scrollIntoView;
  window.scrollTo = scrollTo;
});

describe("US-H6.6/AC1 the panel", () => {
  it.each(PAGES)("opens from the comment button of %s and lists open threads, the others behind filters", async (_, url) => {
    threads.push(
      thread("t-old", [comment("c2", BEN, "old words")], { state: "outdated", anchor: { ...ANCHOR, quote: "never expires" } }),
      thread("t-done", [comment("c3", BEN, "all done")], { state: "resolved", resolvedBy: BEN, resolvedAt: at }),
    );
    const user = userEvent.setup();
    open(url);
    await user.click(await screen.findByRole("button", { name: "Comments, 1 open" }));
    expect(document.querySelector('[data-screen-id="SCR-COMMENT-PANEL"]')).not.toBeNull();
    expect(items()).toHaveLength(1);
    expect(items()[0]).toHaveTextContent("still true?");

    await user.click(panel().getByRole("checkbox", { name: "Outdated (1)" }));
    expect(items()).toHaveLength(2);
    expect(itemOf("old words")).toHaveTextContent("never expires");
    await user.click(panel().getByRole("checkbox", { name: "Resolved (1)" }));
    expect(items()).toHaveLength(3);
    expect(itemOf("all done")).toHaveTextContent("by Ben");
    await user.click(panel().getByRole("checkbox", { name: "Outdated (1)" }));
    expect(items()).toHaveLength(2);

    await user.click(panel().getByRole("button", { name: "Close comments" }));
    expect(screen.queryByRole("region", { name: "Comments" })).toBeNull();
  });

  it("isn't offered on a page whose comments the caller doesn't read", async () => {
    role = "reader";
    readable = false;
    open(GUIDE);
    await screen.findByText(SENTENCE);
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([u]) => String(u).includes("/comments?"))).toBe(true));
    expect(screen.queryByRole("button", { name: /^Comments/ })).toBeNull();
  });

  it("opens on the thread a link names, a resolved one too", async () => {
    threads.push(thread("t-done", [comment("c3", BEN, "all done")], { state: "resolved", resolvedBy: BEN, resolvedAt: at }));
    open(`${GUIDE}?thread=t-done`);
    await screen.findByRole("region", { name: "Comments" });
    expect(itemOf("all done")).toHaveAttribute("aria-current", "true");
  });
});

describe("US-H6.6/AC2 selected text", () => {
  it("shows a Comment button; posting makes an anchored thread and highlights the passage", async () => {
    threads = [];
    const user = userEvent.setup();
    open(GUIDE);
    await screen.findByRole("button", { name: "Comments" });
    await select(3, 10);
    await user.click(await commentOnSelection());
    expect(panel().getByText("expires")).toBeInTheDocument();
    await user.type(panel().getByRole("textbox", { name: "Comment on the selected text" }), "Is it?");
    await user.click(panel().getByRole("button", { name: "Comment" }));
    await waitFor(() => expect(items()).toHaveLength(1));
    expect(calls).toEqual([{
      method: "POST", path: "", body: {
        target: { kind: "guide", path: "start/keys" }, text: "Is it?", visibility: "members",
        anchor: expect.objectContaining({ quote: "expires", suffix: " after a day." }),
      },
    }]);
    expect(await layer().findByRole("button", { name: "Thread on “expires”" })).toBeInTheDocument();
  });

  it("comments on one doc cell of a notebook", async () => {
    threads = [];
    const user = userEvent.setup();
    open("/w/w/c/c/beepost/x.json");
    await screen.findByRole("button", { name: "Comments" });
    await select(3, 10);
    await user.click(await commentOnSelection());
    await user.type(panel().getByRole("textbox", { name: "Comment on the selected text" }), "Here");
    await user.click(panel().getByRole("button", { name: "Comment" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    // The third cell.
    expect(calls[0].body).toMatchObject({ target: { kind: "notebook", collection: "c", file: "x.json" }, anchor: { quote: "expires", cell: 2 } });
  });

  it("shows no Comment button for a selection that isn't the page's text", async () => {
    open(GUIDE);
    await screen.findByRole("button", { name: /^Comments/ });
    await select(3, 10);
    await commentOnSelection();
    const title = screen.getByRole("heading", { name: "Keys" }).firstChild!;
    window.getSelection()!.selectAllChildren(title.parentElement!);
    fireEvent(document, new Event("selectionchange"));
    await waitFor(() => expect(layer().queryByRole("button", { name: "Comment" })).toBeNull());
  });

  it("a click on a highlight focuses its thread, and one on the thread its highlight", async () => {
    threads.push(thread("t-here", [comment("c2", BEN, "about this")], { anchor: ANCHOR }));
    const user = userEvent.setup();
    open(GUIDE);
    const mark = await waitFor(() => layer().getByRole("button", { name: "Thread on “expires”" }));
    const sentence = screen.getByText(SENTENCE);
    // Beside the highlight, then on it: its box is at 50, 100 and 80 by 20.
    fireEvent.click(sentence, { clientX: 10, clientY: 110 });
    expect(screen.queryByRole("region", { name: "Comments" })).toBeNull();
    fireEvent.click(sentence, { clientX: 60, clientY: 110 });
    const item = await waitFor(() => itemOf("about this"));
    expect(item).toHaveAttribute("aria-current", "true");
    expect(item).toHaveFocus();
    expect(mark).toHaveClass("on");

    await user.click(within(itemOf("still true?")).getByText("still true?"));
    expect(itemOf("still true?")).toHaveAttribute("aria-current", "true");
    expect(mark).not.toHaveClass("on");
    scrolled = [];
    await user.click(within(itemOf("about this")).getByText("about this"));
    expect(mark).toHaveClass("on");
    expect(scrolled).toEqual([SENTENCE]);
  });
});

describe("US-H6.6/AC3 what each caller may do", () => {
  const names = (li: HTMLElement) => within(li).getAllByRole("button").map((b) => b.textContent);
  beforeEach(() => {
    threads = [thread("t-1", [comment("c1", BEN, "from ben"), comment("c2", ME, "from me")])];
  });

  it("a member edits and deletes their own comments only, and chooses who sees a new thread", async () => {
    const user = userEvent.setup();
    open(GUIDE);
    await openPanel(user);
    const ben = within(panel().getByRole("article", { name: "Comment by Ben" }));
    expect(ben.queryByRole("button")).toBeNull();
    expect(names(panel().getByRole("article", { name: "Comment by Me" }))).toEqual(["Edit", "Delete"]);
    await user.selectOptions(panel().getByRole("combobox", { name: "Seen by" }), "shared");
    await user.type(panel().getByRole("textbox", { name: "Comment on this page" }), "for all");
    await user.click(panel().getByRole("button", { name: "Comment" }));
    await waitFor(() => expect(items()).toHaveLength(2));
    expect(calls[0].body).toEqual({ target: { kind: "guide", path: "start/keys" }, text: "for all", visibility: "shared" });
  });

  it("an owner deletes others' comments but doesn't edit them", async () => {
    role = "owner";
    const user = userEvent.setup();
    open(GUIDE);
    await openPanel(user);
    await waitFor(() => expect(names(panel().getByRole("article", { name: "Comment by Ben" }))).toEqual(["Delete"]));
    expect(names(panel().getByRole("article", { name: "Comment by Me" }))).toEqual(["Edit", "Delete"]);
  });

  it("a group reader isn't asked who sees their thread", async () => {
    role = "reader";
    const user = userEvent.setup();
    open(GUIDE);
    await openPanel(user);
    expect(panel().queryByRole("combobox", { name: "Seen by" })).toBeNull();
    expect(names(itemOf("from ben"))).toEqual(["Edit", "Delete", "Reply", "Resolve"]);
    await user.type(panel().getByRole("textbox", { name: "Comment on this page" }), "hi");
    await user.click(panel().getByRole("button", { name: "Comment" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body).toEqual({ target: { kind: "guide", path: "start/keys" }, text: "hi" });
  });

  it("replies, edits, deletes, resolves and reopens", async () => {
    /** The comments shown; one being edited isn't. */
    const said = () => panel().getAllByRole("article").map((a) => a.querySelector(".markdown")?.textContent?.trim());
    const confirm = vi.fn(() => true);
    vi.stubGlobal("confirm", confirm);
    const user = userEvent.setup();
    open(GUIDE);
    await openPanel(user);
    await user.click(panel().getByRole("button", { name: "Reply" }));
    await user.type(panel().getByRole("textbox", { name: "Reply" }), "agreed");
    await user.click(panel().getByRole("button", { name: "Reply" }));
    await waitFor(() => expect(said()).toEqual(["from ben", "from me", "agreed"]));
    expect(calls.at(-1)).toEqual({ method: "POST", path: "", body: { thread: "t-1", text: "agreed" } });

    await user.click(panel().getAllByRole("button", { name: "Edit" })[0]);
    const edited = panel().getByRole("textbox", { name: "Edit your comment" });
    expect(edited).toHaveValue("from me");
    await user.clear(edited);
    await user.type(edited, "changed");
    await user.click(panel().getByRole("button", { name: "Save" }));
    await waitFor(() => expect(said()).toEqual(["from ben", "changed", "agreed"]));
    expect(calls.at(-1)).toEqual({ method: "PATCH", path: "/c2", body: { text: "changed" } });

    await user.click(panel().getAllByRole("button", { name: "Delete" })[0]);
    await waitFor(() => expect(said()).toEqual(["from ben", "agreed"]));
    expect(confirm).toHaveBeenCalledOnce();
    expect(calls.at(-1)).toMatchObject({ method: "DELETE", path: "/c2" });

    await user.click(panel().getByRole("button", { name: "Resolve" }));
    await waitFor(() => expect(items()).toHaveLength(0));
    expect(calls.at(-1)).toEqual({ method: "PATCH", path: "/threads/t-1", body: { resolved: true } });
    await user.click(panel().getByRole("checkbox", { name: "Resolved (1)" }));
    await user.click(panel().getByRole("button", { name: "Reopen" }));
    await panel().findByRole("button", { name: "Resolve" });
    expect(calls.at(-1)).toEqual({ method: "PATCH", path: "/threads/t-1", body: { resolved: false } });
  });
});

describe("US-H6.6/AC4 the tree's counts", () => {
  it("shows a page's open threads, and again after one is resolved", async () => {
    const user = userEvent.setup();
    open(GUIDE);
    const tree = within(await screen.findByRole("navigation", { name: "Guides" }));
    const count = await tree.findByTitle("1 open comment thread");
    expect(count.closest("a")).toHaveTextContent("Keys");
    expect(tree.getByRole("link", { name: "Other" })).toBeInTheDocument();
    await openPanel(user);
    await user.click(panel().getByRole("button", { name: "Resolve" }));
    await waitFor(() => expect(tree.queryByTitle(/open comment thread/)).toBeNull());
  });
});

describe("US-H6.6/AC5 mentions", () => {
  it("typing @ lists suggestions, and a picked one is sent as the user's id", async () => {
    const user = userEvent.setup();
    open(GUIDE);
    await openPanel(user);
    const editor = panel().getByRole("textbox", { name: "Comment on this page" });
    await user.type(editor, "hey @");
    const list = await panel().findByRole("listbox", { name: "People to mention" });
    expect(within(list).getAllByRole("option").map((o) => o.textContent)).toEqual(["Ana Ng ana@hub.test", "Ben ben@hub.test"]);
    expect(asked.at(-1)).toEqual({ kind: "guide", path: "start/keys", visibility: "members", q: "" });

    await user.type(editor, "a");
    await waitFor(() => expect(within(list).getAllByRole("option")).toHaveLength(1));
    await user.keyboard("{Enter}");
    expect(editor).toHaveValue("hey @Ana Ng ");
    expect(panel().queryByRole("listbox")).toBeNull();
    await user.type(editor, "still true?");
    await user.click(panel().getByRole("button", { name: "Comment" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body.text).toBe(`hey @[${ANA}] still true?`);
  });

  it("asks about the thread in a reply, picks with a click, and Escape closes the list", async () => {
    const user = userEvent.setup();
    open(GUIDE);
    await openPanel(user);
    await user.click(panel().getByRole("button", { name: "Reply" }));
    const editor = panel().getByRole("textbox", { name: "Reply" });
    await user.type(editor, "@b");
    await user.click(await panel().findByRole("option", { name: /^Ben/ }));
    expect(asked.at(-1)).toEqual({ thread: "t-open", q: "b" });
    expect(editor).toHaveValue("@Ben ");
    await user.type(editor, "and @");
    await panel().findByRole("listbox");
    await user.keyboard("{Escape}");
    expect(panel().queryByRole("listbox")).toBeNull();
    expect(editor).toHaveValue("@Ben and @");
  });

  it("an edit shows a stored mention by name and keeps its id", async () => {
    threads = [thread("t-1", [comment("c1", ME, `@[${ANA}] look`, { mentions: [{ id: ANA, name: "Ana Ng" }] })])];
    const user = userEvent.setup();
    open(GUIDE);
    await openPanel(user);
    await user.click(panel().getByRole("button", { name: "Edit" }));
    const editor = panel().getByRole("textbox", { name: "Edit your comment" });
    expect(editor).toHaveValue("@Ana Ng look");
    await user.type(editor, " again");
    await user.click(panel().getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body).toEqual({ text: `@[${ANA}] look again` });
  });
});
