// US-H6.5/AC5 — SCR-NOTIFY-BELL against a mocked hub (fetch): the unread count, the list, opening a notification's page at
// its thread's passage, and marking read. It runs in a guide page's header (SCR-GUIDE-DETAIL) and in Layout's.
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Layout } from "./Layout";
import { GuideDetail } from "./portal/GuideDetail";
import { SessionProvider } from "./session";

const BODY = "Use the key.\n\n## Limits\n\nThe **api key** expires after a day.\n\nUse the key again.\n";
const GUIDE = { kind: "guide", path: "start/keys" };
const from = { id: "u2", name: "Ana" };
const ANCHOR = { quote: "api key expires", prefix: "Limits The ", suffix: " after a day.", offset: 27 };
const note = (id: string, extra: Record<string, unknown>) => ({
  id, kind: "mention", workspace: "w", target: GUIDE, thread: `t-${id}`, comment: `c-${id}`, from, createdAt: new Date().toISOString(), read: false, ...extra,
});

let notes: ReturnType<typeof note>[];
let marks: unknown[];
let scrolled: (string | null)[];
const scrollIntoView = Element.prototype.scrollIntoView;
const scrollTo = window.scrollTo;

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function hub(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const { pathname } = new URL(String(input), "http://hub.test");
  if (pathname === "/api/auth/me") return reply(200, { user: { id: "u1", email: "me@hub.test", name: "Me", admin: false, disabled: false, createdAt: "" }, csrfToken: "csrf-1" });
  if (pathname === "/api/notifications") return reply(200, { unread: notes.filter((n) => !n.read).length, notifications: notes });
  if (pathname === "/api/notifications/read") {
    const body = JSON.parse(String(init.body)) as { id?: string; all?: boolean };
    marks.push(body);
    notes = notes.map((n) => (body.all || n.id === body.id ? { ...n, read: true } : n));
    return reply(200, { unread: notes.filter((n) => !n.read).length });
  }
  if (pathname === "/api/workspaces") return reply(200, { workspaces: [{ name: "w", createdAt: "", role: "viewer" }] });
  if (pathname === "/api/workspaces/w/guides") return reply(200, { tree: [{ kind: "page", path: "start/keys", title: "Keys" }] });
  if (pathname === "/api/workspaces/w/endpoints") return reply(200, { endpoints: [] });
  if (pathname === "/api/workspaces/w/guides/start/keys") return reply(200, { path: "start/keys", title: "Keys", body: BODY, text: BODY, version: "v1", updatedAt: new Date().toISOString(), updatedBy: null });
  if (pathname === "/api/workspaces/w/comments") {
    const thread = { createdAt: "", state: "open", resolvedBy: null, resolvedAt: null, comments: [] };
    return reply(200, { threads: [{ ...thread, id: "t-a", anchor: ANCHOR }, { ...thread, id: "t-b", anchor: null }] });
  }
  return reply(404, { error: `no mock for ${pathname}` });
}

function Where() {
  const { pathname, search } = useLocation();
  return <p data-testid="where">{pathname + search}</p>;
}

function open(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <SessionProvider>
        <Where />
        <Routes>
          <Route path="/w/:ws/guides/*" element={<GuideDetail />} />
          <Route path="*" element={<Layout crumbs={[]}><p>home</p></Layout>} />
        </Routes>
      </SessionProvider>
    </MemoryRouter>,
  );
}
const bell = (name: string) => screen.findByRole("button", { name });
const panel = () => within(screen.getByRole("region", { name: "Notifications" }));
const where = () => screen.getByTestId("where").textContent;

beforeEach(() => {
  notes = [note("a", {}), note("b", { kind: "reply" }), note("c", { read: true, target: { kind: "apiref", api: "billing", endpoint: "GET /v1/{id}" } }), note("d", { read: true, target: { kind: "notebook", collection: "c", file: "x/get.json" } })];
  marks = [];
  scrolled = [];
  vi.stubGlobal("fetch", vi.fn(hub));
  Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this.textContent); };
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
});
afterEach(() => {
  vi.unstubAllGlobals();
  Element.prototype.scrollIntoView = scrollIntoView;
  window.scrollTo = scrollTo;
});

describe("US-H6.5/AC5 SCR-NOTIFY-BELL", () => {
  it("shows the unread count in the header and lists the notifications with links to their threads", async () => {
    const user = userEvent.setup();
    const { container } = open("/");
    const button = await bell("Notifications, 2 unread");
    expect(button).toHaveTextContent("2");
    await user.click(button);
    expect(container.querySelector('[data-screen-id="SCR-NOTIFY-BELL"]')).not.toBeNull();
    const links = panel().getAllByRole("link");
    expect(links.map((l) => l.querySelector("span")!.textContent)).toEqual([
      "Ana mentioned you on start/keys", "Ana replied on start/keys", "Ana mentioned you on GET /v1/{id}", "Ana mentioned you on x/get.json",
    ]);
    expect(links.map((l) => l.getAttribute("href"))).toEqual([
      "/w/w/guides/start/keys?thread=t-a", "/w/w/guides/start/keys?thread=t-b", "/w/w/c/billing/api/GET/v1/%7Bid%7D?thread=t-c", "/w/w/c/c/beepost/x/get.json?thread=t-d",
    ]);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("region", { name: "Notifications" })).toBeNull();
  });

  it("opens the page scrolled to the thread's passage, and the notification is read", async () => {
    const user = userEvent.setup();
    open("/");
    await user.click(await bell("Notifications, 2 unread"));
    await user.click(panel().getByRole("link", { name: /mentioned you on start\/keys/ }));
    expect(where()).toBe("/w/w/guides/start/keys?thread=t-a");
    // The passage starts in the bold words.
    await waitFor(() => expect(scrolled).toEqual(["api key"]));
    expect(marks).toEqual([{ id: "a" }]);
    expect(await bell("Notifications, 1 unread")).toBeInTheDocument();
  });

  it("from the page itself, scrolls again; a thread on the whole page opens it at its top", async () => {
    const user = userEvent.setup();
    open("/w/w/guides/start/keys");
    await screen.findByText("Use the key.");
    for (const [times, unread] of [[1, 2], [2, 1]]) {
      await user.click(await bell(`Notifications, ${unread} unread`));
      await user.click(panel().getByRole("link", { name: /mentioned you on start\/keys/ }));
      await waitFor(() => expect(scrolled).toHaveLength(times));
    }
    vi.mocked(window.scrollTo).mockClear();
    await user.click(await bell("Notifications, 1 unread"));
    await user.click(panel().getByRole("link", { name: /replied on start\/keys/ }));
    await waitFor(() => expect(window.scrollTo).toHaveBeenCalledWith({ top: 0 }));
    expect(scrolled).toHaveLength(2);
  });

  it("marks all read", async () => {
    const user = userEvent.setup();
    open("/");
    await user.click(await bell("Notifications, 2 unread"));
    await user.click(panel().getByRole("button", { name: "Mark all read" }));
    expect(await bell("Notifications")).toBeInTheDocument();
    expect(marks).toEqual([{ all: true }]);
    expect(panel().queryByRole("button", { name: "Mark all read" })).toBeNull();
  });
});
