// US-H6.7/AC2 — SCR-COMMENT-INBOX against a mocked hub (fetch): each thread's page title, its quote and its last comment,
// and a link that opens the page at the thread; an orphaned one, whose page is gone, has no link and opens read-only in the
// list instead. AC1 and AC3 (API-COMMENT-INBOX itself): apps/server/test/comments.test.ts.
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionProvider } from "../../session";
import { CommentInbox } from "./CommentInbox";

const AT = new Date().toISOString();
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

let calls: { path: string }[];

async function hub(input: RequestInfo | URL): Promise<Response> {
  const url = new URL(String(input), "http://hub.test");
  calls.push({ path: url.pathname + url.search });
  if (url.pathname === "/api/auth/me") return reply(200, { user: { id: "u1", email: "me@hub.test", name: "Me", admin: false, disabled: false, createdAt: "" }, csrfToken: "csrf-1" });
  if (url.pathname === "/api/workspaces") return reply(200, { workspaces: [{ name: "w", createdAt: "", role: "viewer" }] });
  if (url.pathname === "/api/workspaces/w/comments/inbox") {
    const live = {
      id: "t-1", createdAt: AT, state: "open", visibility: "members", resolvedBy: null, resolvedAt: null,
      anchor: { quote: "expires soon", prefix: "", suffix: "", offset: 0 }, target: { kind: "guide", path: "start/keys" }, title: "Key rotation",
      last: { id: "c-1", author: { id: "u2", name: "Ana" }, text: "a reply", createdAt: AT, editedAt: null, deleted: false },
    };
    const said = (id: string, text: string) => ({ id, author: { id: "u2", name: "Ana" }, text, createdAt: AT, editedAt: null, deleted: false });
    const last = said("c-3", "the last word");
    const gone = {
      id: "t-2", createdAt: AT, state: "orphaned", visibility: "members", resolvedBy: null, resolvedAt: null, anchor: null, target: null,
      title: "old/page", last, comments: [said("c-2", "the first word"), last],
    };
    return reply(200, { threads: [live, gone], more: false });
  }
  return reply(404, { error: `no mock for ${url.pathname}` });
}

function Where() {
  const { pathname, search } = useLocation();
  return <p data-testid="where">{pathname + search}</p>;
}

function open() {
  return render(
    <MemoryRouter initialEntries={["/w/w/comments"]}>
      <SessionProvider>
        <Where />
        <Routes>
          <Route path="/w/:ws/comments" element={<CommentInbox />} />
        </Routes>
      </SessionProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(hub));
});
afterEach(() => vi.unstubAllGlobals());

describe("US-H6.7/AC2 SCR-COMMENT-INBOX", () => {
  it("shows each thread's page title, quote and last comment, and opens a live one at its thread", async () => {
    const user = userEvent.setup();
    const { container } = open();
    await screen.findByText("Key rotation");
    expect(container.querySelector('[data-screen-id="SCR-COMMENT-INBOX"]')).not.toBeNull();
    expect(screen.getByText("expires soon")).toBeInTheDocument();
    expect(screen.getByText("a reply")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Key rotation" });
    await user.click(link);
    expect(screen.getByTestId("where").textContent).toBe("/w/w/guides/start/keys?thread=t-1");
  });

  it("an orphaned thread opens read-only in the list, with all its comments", async () => {
    const user = userEvent.setup();
    open();
    const toggle = await screen.findByRole("button", { name: "old/page" });
    const row = within(toggle.closest("li")!);
    expect(row.getByText("the last word")).toBeInTheDocument();
    expect(row.queryByText("the first word")).toBeNull();
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(row.getByText("the first word")).toBeInTheDocument();
    expect(row.getByText("the last word")).toBeInTheDocument();
    // Nothing to write with, and no page to go to.
    expect(row.getAllByRole("button")).toEqual([toggle]);
    expect(row.queryByRole("textbox")).toBeNull();
    expect(row.queryByRole("link")).toBeNull();
    expect(screen.getByTestId("where").textContent).toBe("/w/w/comments");
  });

  it("asks the hub again when the state filter or mine changes", async () => {
    const user = userEvent.setup();
    open();
    await screen.findByText("Key rotation");
    calls = [];
    await user.selectOptions(screen.getByLabelText("State"), "resolved");
    await waitFor(() => expect(calls.some((c) => c.path === "/api/workspaces/w/comments/inbox?state=resolved")).toBe(true));
    calls = [];
    await user.click(screen.getByRole("checkbox"));
    await waitFor(() => expect(calls.some((c) => c.path.includes("mine=1"))).toBe(true));
  });
});
