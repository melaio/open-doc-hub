// US-H9.1 — SCR-MANAGE-FEEDBACK through the app's routes (AC3, AC4) and the page's feedback widget (AC1, AC2), against
// a mocked hub (fetch).
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Access } from "../api";
import { App } from "../App";
import { PageFeedback } from "../portal/PageFeedback";

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const AT = new Date().toISOString();

let role: Access;
let calls: { method: string; path: string; body?: unknown }[];

async function hub(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const { pathname } = new URL(String(input), "http://hub.test");
  const method = init?.method ?? "GET";
  calls.push({ method, path: pathname, ...(typeof init?.body === "string" ? { body: JSON.parse(init.body) } : {}) });
  if (method === "POST" && pathname === "/api/workspaces/w/feedback") return reply(201, { id: "new" });
  if (method === "PATCH" && pathname === "/api/workspaces/w/feedback/f1") return reply(200, { id: "f1", status: "done" });
  const answers: Record<string, unknown> = {
    "/api/auth/me": { user: { id: "u1", email: "me@hub.test", name: "Me", admin: false, disabled: false, createdAt: "" }, csrfToken: "csrf-1" },
    "/api/workspaces": { workspaces: [{ name: "w", createdAt: "", role }] },
    "/api/workspaces/w/feedback": {
      pages: [{ target: { kind: "guide", path: "start/install" }, up: 1, down: 3, comments: 1, last: AT }],
      entries: [{ id: "f1", target: { kind: "api", path: "billing GET /v1/carts" }, helpful: false, comment: "Wrong example", status: "open", at: AT, user: { email: "ana@hub.test", name: "Ana" } }],
    },
    "/api/notifications": { unread: 0, notifications: [] },
  };
  return pathname in answers ? reply(200, answers[pathname]) : reply(404, { error: `no mock for ${pathname}` });
}

beforeEach(() => {
  role = "editor";
  calls = [];
  vi.stubGlobal("fetch", vi.fn(hub));
});
afterEach(() => vi.unstubAllGlobals());

describe("US-H9.1 SCR-MANAGE-FEEDBACK", () => {
  it("AC3, AC4: lists the rated pages and the comments; an editor marks one done", async () => {
    const user = userEvent.setup();
    render(<MemoryRouter initialEntries={["/w/w/manage/feedback"]}><App /></MemoryRouter>);
    const pages = await screen.findByRole("table", { name: "Rated pages" });
    expect(within(pages).getByRole("link", { name: "start/install" })).toHaveAttribute("href", "/w/w/guides/start/install");
    const comments = screen.getByRole("list", { name: "Comments" });
    expect(within(comments).getByText("Wrong example")).toBeInTheDocument();
    expect(within(comments).getByRole("link", { name: "billing GET /v1/carts" })).toHaveAttribute("href", "/w/w/c/billing/api/GET/v1/carts");
    expect(document.querySelector('[data-screen-id="SCR-MANAGE-FEEDBACK"]')).not.toBeNull();

    await user.click(within(comments).getByRole("button", { name: "Mark done" }));
    await waitFor(() => expect(calls).toContainEqual({ method: "PATCH", path: "/api/workspaces/w/feedback/f1", body: { status: "done" } }));
  });

  it("AC3: a viewer is told feedback is for editors, and nothing is asked", async () => {
    role = "viewer";
    render(<MemoryRouter initialEntries={["/w/w/manage/feedback"]}><App /></MemoryRouter>);
    expect(await screen.findByText("Only editors and owners read page feedback.")).toBeInTheDocument();
    expect(calls.some((c) => c.path === "/api/workspaces/w/feedback")).toBe(false);
  });
});

describe("US-H9.1 the page's feedback widget", () => {
  it("AC1, AC2: a vote is sent at once, then a comment with the same vote", async () => {
    const user = userEvent.setup();
    const target = { kind: "guide", path: "start/install" } as const;
    render(<PageFeedback ws="w" target={target} />);
    await user.click(screen.getByRole("button", { name: "Not helpful" }));
    await waitFor(() => expect(calls).toContainEqual({ method: "POST", path: "/api/workspaces/w/feedback", body: { target, helpful: false } }));
    expect(screen.getByRole("button", { name: "Not helpful" })).toHaveAttribute("aria-pressed", "true");

    await user.type(screen.getByLabelText("Feedback comment"), "The token step is missing");
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Thanks for your feedback.");
    expect(calls.at(-1)).toEqual({ method: "POST", path: "/api/workspaces/w/feedback", body: { target, helpful: false, comment: "The token step is missing" } });
  });
});
