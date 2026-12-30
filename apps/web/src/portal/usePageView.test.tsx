// US-H9.3/AC1 — SCR-GUIDE-DETAIL and SCR-API-REF send API-INSIGHT-VIEW once each time another page is shown, through the
// app's routes against a mocked hub (fetch) whose count always fails: the reader is not told.
import { act, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useNavigate, type NavigateFunction } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../App";

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const guide = (path: string, title: string) => ({ path, title, body: "Hello", text: "Hello", version: "v1", updatedAt: "2026-06-15T12:00:00Z", updatedBy: null });
const INFO = { workspace: "w", collection: "billing", title: "Billing", version: "1", spec: "3.0.3", category: null, syncedAt: "2026-06-15T12:00:00Z", document: "openapi.yaml", source: null };
const API = {
  api: INFO, tree: [{ kind: "endpoint", id: "GET /carts", method: "GET", path: "/carts", name: "List carts" }], markdown: "",
  page: { kind: "overview", title: "Billing", version: "1", spec: "3.0.3", servers: [], auth: [], errors: [], endpoints: 1 },
};
const ENDPOINT = {
  ...API,
  page: {
    kind: "endpoint", notebook: null, id: "GET /carts", key: "get-carts", method: "GET", path: "/carts", name: "List carts", folder: [], servers: [], authorizations: [],
    parameters: { path: [], query: [], header: [], cookie: [] }, responses: [], samples: { curl: "", javascript: "", python: "", go: "" },
  },
};

let sent: unknown[];
let go: NavigateFunction;

async function hub(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const { pathname, searchParams } = new URL(String(input), "http://hub.test");
  if (pathname === "/api/workspaces/w/views") {
    sent.push((JSON.parse(String(init.body)) as { target: unknown }).target);
    return reply(500, { error: "the count failed" });
  }
  const answers: Record<string, unknown> = {
    "/api/auth/me": { user: { id: "u1", email: "me@hub.test", name: "Me", admin: false, disabled: false, createdAt: "" }, csrfToken: "csrf-1" },
    "/api/workspaces": { workspaces: [{ name: "w", createdAt: "", role: "viewer" }] },
    "/api/workspaces/w/guides": { tree: [{ kind: "page", path: "one", title: "Page one" }, { kind: "page", path: "two", title: "Page two" }] },
    "/api/workspaces/w/guides/one": guide("one", "Page one"),
    "/api/workspaces/w/guides/two": guide("two", "Page two"),
    "/api/workspaces/w/endpoints": { endpoints: [] },
    "/api/apiref": { apis: [INFO] },
    "/api/workspaces/w/collections/billing/apiref": searchParams.get("endpoint") ? ENDPOINT : API,
    "/api/notifications": { unread: 0, notifications: [] },
  };
  return pathname in answers ? reply(200, answers[pathname]) : reply(404, { error: `no mock for ${pathname}` });
}

function Nav() {
  go = useNavigate();
  return null;
}
const open = (url: string) => render(<MemoryRouter initialEntries={[url]}><Nav /><App /></MemoryRouter>);
const heading = (name: string) => screen.findByRole("heading", { level: 1, name });

beforeEach(() => {
  sent = [];
  vi.stubGlobal("fetch", vi.fn(hub));
  vi.stubGlobal("scrollTo", vi.fn());
});
afterEach(() => vi.unstubAllGlobals());

it("AC1: a guide page counts once each time another one is shown, and a failed count is not shown", async () => {
  open("/w/w/guides/one");
  await heading("Page one");
  await waitFor(() => expect(sent).toEqual([{ kind: "guide", path: "one" }]));
  act(() => void go("/w/w/guides/one#hello"));
  act(() => void go("/w/w/guides/two"));
  await heading("Page two");
  await waitFor(() => expect(sent).toHaveLength(2));
  act(() => void go("/w/w/guides/one"));
  await heading("Page one");
  await waitFor(() => expect(sent).toHaveLength(3));
  expect(sent).toEqual(["one", "two", "one"].map((path) => ({ kind: "guide", path })));
  expect(screen.queryByText(/the count failed/)).toBeNull();
});

it("AC1: an API's overview and its endpoint count as pages of their own, and a failed count is not shown", async () => {
  open("/w/w/c/billing/api");
  await heading("Billing");
  await waitFor(() => expect(sent).toEqual([{ kind: "api", path: "billing" }]));
  act(() => void go("/w/w/c/billing/api/get/carts"));
  await heading("List carts");
  await waitFor(() => expect(sent).toEqual([{ kind: "api", path: "billing" }, { kind: "api", path: "billing GET /carts" }]));
  expect(screen.queryByText(/the count failed/)).toBeNull();
});
