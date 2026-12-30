// US-H7.8 — SCR-MANAGE-OVERVIEW through the app's routes, against a mocked hub (fetch): the numbers, the checklist, the
// APIs and the public site (AC2, AC3).
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const OVERVIEW = {
  workspace: "w",
  guides: { pages: 0, folders: 0 },
  collections: 2,
  apis: [{ collection: "billing", title: "Billing API", version: "1.2.0", syncedAt: new Date().toISOString() }],
  endpoints: 12,
  members: { total: 1, owner: 1, editor: 0, viewer: 0 },
  trash: 3,
  feedback: { up: 4, down: 2, open: 1 },
};

const INSIGHTS = {
  days: 30,
  views: 42,
  daily: [],
  pages: [{ target: { kind: "guide", path: "start/install" }, views: 30 }, { target: { kind: "api", path: "billing GET /v1/carts" }, views: 12 }, { target: { kind: "api", path: "billing" }, views: 5 }],
  misses: [{ query: "webhook retry", count: 3 }],
};

async function hub(input: RequestInfo | URL): Promise<Response> {
  const { pathname } = new URL(String(input), "http://hub.test");
  const answers: Record<string, unknown> = {
    "/api/auth/me": { user: { id: "u1", email: "me@hub.test", name: "Me", admin: false, disabled: false, createdAt: "" }, csrfToken: "csrf-1" },
    "/api/workspaces": { workspaces: [{ name: "w", createdAt: "", role: "owner" }] },
    "/api/workspaces/w/overview": OVERVIEW,
    "/api/workspaces/w/site": { slug: "w", own: false, url: "https://docs.test/w", publicDocs: true, canSet: true },
    "/api/workspaces/w/link-report": { checked: 3, pages: [{ path: "start/install", title: "Install", links: ["missing.md"] }] },
    "/api/workspaces/w/insights": INSIGHTS,
    "/api/notifications": { unread: 0, notifications: [] },
  };
  return pathname in answers ? reply(200, answers[pathname]) : reply(404, { error: `no mock for ${pathname}` });
}

beforeEach(() => vi.stubGlobal("fetch", vi.fn(hub)));
afterEach(() => vi.unstubAllGlobals());

describe("US-H7.8 SCR-MANAGE-OVERVIEW", () => {
  it("AC2: shows the workspace's numbers, each linking its section", async () => {
    render(<MemoryRouter initialEntries={["/w/w/manage/overview"]}><App /></MemoryRouter>);
    const stats = await screen.findByRole("list", { name: "Workspace at a glance" });
    expect(within(stats).getByRole("link", { name: "Endpoints: 12" })).toHaveAttribute("href", "/w/w/api");
    expect(within(stats).getByRole("link", { name: "In trash: 3" })).toHaveAttribute("href", "/w/w/manage/trash");
    expect(within(stats).getByRole("link", { name: "Open feedback: 1" })).toHaveAttribute("href", "/w/w/manage/feedback");
    expect(within(stats).getByRole("link", { name: "API sources: 2" })).toHaveTextContent("1 with an OpenAPI document");
    expect(document.querySelector('[data-screen-id="SCR-MANAGE-OVERVIEW"]')).not.toBeNull();
  });

  it("AC3: the checklist marks what is done; the APIs and the public site are listed", async () => {
    render(<MemoryRouter initialEntries={["/w/w/manage/overview"]}><App /></MemoryRouter>);
    expect(await screen.findByText("1 of 3 done")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Import an OpenAPI document/ }).closest("li")).toHaveClass("done");
    expect(screen.getByRole("link", { name: /Write the first guide page/ }).closest("li")).not.toHaveClass("done");
    expect(screen.getByRole("link", { name: /Billing API/ })).toHaveAttribute("href", "/w/w/c/billing/api");
    expect(await screen.findByRole("link", { name: /https:\/\/docs\.test\/w/ })).toHaveAttribute("href", "https://docs.test/w");
  });

  // US-H9.2
  it("AC3: the broken links are counted and each page links its guide", async () => {
    render(<MemoryRouter initialEntries={["/w/w/manage/overview"]}><App /></MemoryRouter>);
    expect(await screen.findByText("1 broken link in 1 page of 3.")).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Pages with broken links" });
    expect(within(list).getByRole("link", { name: /Install/ })).toHaveAttribute("href", "/w/w/guides/start/install");
    expect(within(list).getByText("missing.md")).toBeInTheDocument();
  });

  /** The mocked hub with another link report. */
  const reportOf = (report: unknown) => vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) =>
    String(input).includes("/link-report") ? Promise.resolve(reply(200, report)) : hub(input)));

  it("AC3: says when no link is broken", async () => {
    reportOf({ checked: 3, pages: [] });
    render(<MemoryRouter initialEntries={["/w/w/manage/overview"]}><App /></MemoryRouter>);
    expect(await screen.findByText("No broken link in 3 pages.")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Pages with broken links" })).toBeNull();
  });

  it("AC3: counts every page but lists 10", async () => {
    reportOf({ checked: 20, pages: Array.from({ length: 12 }, (_, i) => ({ path: `p${i}`, title: `Page ${i}`, links: ["gone.md"] })) });
    render(<MemoryRouter initialEntries={["/w/w/manage/overview"]}><App /></MemoryRouter>);
    expect(await screen.findByText("12 broken links in 12 pages of 20.")).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Pages with broken links" })).getAllByRole("listitem")).toHaveLength(10);
  });

  // US-H9.3
  it("AC4: editors see the page views, the most read pages and the searches with no result", async () => {
    render(<MemoryRouter initialEntries={["/w/w/manage/overview"]}><App /></MemoryRouter>);
    expect(await screen.findByText("42 page views in the last 30 days.")).toBeInTheDocument();
    const read = screen.getByRole("list", { name: "Most read pages" });
    expect(within(read).getByRole("link", { name: /start\/install/ })).toHaveAttribute("href", "/w/w/guides/start/install");
    expect(within(read).getByRole("link", { name: /billing GET \/v1\/carts/ })).toHaveAttribute("href", "/w/w/c/billing/api/GET/v1/carts");
    expect(within(read).getByRole("link", { name: /^billing\s*API Reference/ })).toHaveAttribute("href", "/w/w/c/billing/api");
    expect(within(screen.getByRole("list", { name: "Searches with no result" })).getByText("webhook retry")).toBeInTheDocument();
  });

  it("AC4: a viewer gets no Insights card, and the report is not asked for", async () => {
    const fetched = vi.fn((input: RequestInfo | URL) =>
      String(input).endsWith("/api/workspaces") ? Promise.resolve(reply(200, { workspaces: [{ name: "w", createdAt: "", role: "viewer" }] })) : hub(input));
    vi.stubGlobal("fetch", fetched);
    render(<MemoryRouter initialEntries={["/w/w/manage/overview"]}><App /></MemoryRouter>);
    expect(await screen.findByText("1 broken link in 1 page of 3.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Insights" })).toBeNull();
    expect(fetched.mock.calls.some(([url]) => String(url).includes("/insights"))).toBe(false);
  });
});
