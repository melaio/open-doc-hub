// US-H7.1 — SCR-MANAGE-SHELL through the app's routes, against a mocked hub (fetch): the sidebar and the section in the
// URL (AC1), the existing screens inside it (AC2), Users and Groups for an org admin (AC3), read-only sections and the
// not-found screen (AC4), icons below 900 px and the section after a reload (AC6).
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Access } from "../api";
import { App } from "../App";

let role: Access | undefined;
let admin: boolean;
let asked: string[];

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function hub(input: RequestInfo | URL): Promise<Response> {
  const { pathname } = new URL(String(input), "http://hub.test");
  asked.push(pathname);
  const answers: Record<string, unknown> = {
    "/api/auth/me": { user: { id: "u1", email: "me@hub.test", name: "Me", admin, disabled: false, createdAt: "" }, csrfToken: "csrf-1" },
    "/api/workspaces": { workspaces: role ? [{ name: "w", createdAt: "", role }] : [] },
    "/api/workspaces/w/collections": { collections: [{ workspace: "w", name: "billing", createdAt: "" }] },
    "/api/workspaces/w/members": { members: [{ id: "u1", email: "me@hub.test", name: "Me", role }] },
    "/api/workspaces/w/overview": { workspace: "w", guides: { pages: 0, folders: 0 }, collections: 1, apis: [], endpoints: 0, members: { total: 1, owner: 1, editor: 0, viewer: 0 }, trash: 0, feedback: { up: 0, down: 0, open: 0 } },
    "/api/workspaces/w/link-report": { checked: 0, pages: [] },
    "/api/workspaces/w/insights": { days: 30, views: 0, daily: [], pages: [], misses: [] },
    "/api/workspaces/w/env": { envs: [] },
    "/api/workspaces/w/env/shared": { variables: [] },
    "/api/workspaces/w/site": { slug: "w", own: false, url: "https://docs.test/w", publicDocs: true, canSet: true },
    "/api/workspaces/w/publish/history": { entries: [], page: 1, next: null },
    "/api/trash": { items: [] },
    "/api/users": { users: [] },
    "/api/groups": { groups: [] },
    "/api/notifications": { unread: 0, notifications: [] },
  };
  return pathname in answers ? reply(200, answers[pathname]) : reply(404, { error: `no mock for ${pathname}` });
}

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

const open = (path: string) => render(<MemoryRouter initialEntries={[path]}><App /><Where /></MemoryRouter>);
const where = () => screen.getByTestId("where").textContent;
const sidebar = () => screen.findByRole("navigation", { name: "Manage" });
const names = (nav: HTMLElement) => within(nav).getAllByRole("link").map((a) => a.getAttribute("aria-label"));
const at = (id: string) => document.querySelector(`[data-screen-id="${id}"]`);
const inShell = (id: string) => document.querySelector(`[data-screen-id="SCR-MANAGE-SHELL"] [data-screen-id="${id}"]`);

beforeEach(() => {
  role = "owner";
  admin = false;
  asked = [];
  vi.stubGlobal("fetch", vi.fn(hub));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("US-H7.1 SCR-MANAGE-SHELL", () => {
  // US-H7.8: the shell opens on SCR-MANAGE-OVERVIEW, not Content.
  it("AC1: lists the sections and opens on Overview", async () => {
    open("/w/w/manage");
    const nav = await sidebar();
    expect(names(nav)).toEqual(["Overview", "Content", "Feedback", "Sources", "Spec repositories", "Members", "Env", "Trash", "Settings"]);
    await waitFor(() => expect(where()).toBe("/w/w/manage/overview"));
    expect(await screen.findByRole("heading", { name: "Overview", level: 1 })).toBeInTheDocument();
    expect(inShell("SCR-MANAGE-OVERVIEW")).not.toBeNull();
    expect(within(nav).getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
  });

  it("AC1: the centre shows the section in the URL", async () => {
    const user = userEvent.setup();
    open("/w/w/manage/content");
    await user.click(within(await sidebar()).getByRole("link", { name: "Sources" }));
    expect(where()).toBe("/w/w/manage/sources");
    await waitFor(() => expect(inShell("SCR-MANAGE-SOURCES")).not.toBeNull());
    expect(inShell("SCR-MANAGE-CONTENT")).toBeNull();
    expect(await screen.findByRole("link", { name: "billing" })).toHaveAttribute("href", "/w/w/c/billing/openapi");
  });

  it.each([
    ["members", "SCR-WORKSPACE-MEMBERS", "Members"],
    ["env", "SCR-WORKSPACE-ENV", "Environments"],
    ["trash", "SCR-WORKSPACE-TRASH", "Trash"],
    ["settings", "SCR-WORKSPACE-SETTINGS", "Settings"],
  ])("AC2: %s renders %s inside the shell, under one top bar", async (section, id, title) => {
    open(`/w/w/manage/${section}`);
    expect(await screen.findByRole("heading", { name: title, level: 1 })).toBeInTheDocument();
    expect(inShell(id)).not.toBeNull();
    expect(document.querySelectorAll(".topbar")).toHaveLength(1);
    expect(document.querySelectorAll(".side")).toHaveLength(1);
  });

  it("AC3: an org admin gets Users, Groups and Branding", async () => {
    admin = true;
    const view = open("/w/w/manage/users");
    expect(names(await sidebar()).slice(-3)).toEqual(["Users", "Groups", "Branding"]);
    await waitFor(() => expect(inShell("SCR-ADMIN-USERS")).not.toBeNull());
    view.unmount();
    open("/w/w/manage/groups");
    await waitFor(() => expect(inShell("SCR-ADMIN-GROUPS")).not.toBeNull());
  });

  it.each(["users", "groups"])("AC3: /manage/%s is not found for another user", async (section) => {
    open(`/w/w/manage/${section}`);
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeInTheDocument();
    expect(at("SCR-NOT-FOUND")).not.toBeNull();
    expect(at("SCR-MANAGE-SHELL")).toBeNull();
    expect(asked).not.toContain(`/api/${section}`);
  });

  it("AC4: an editor sees Sources, Members and Settings read-only, and still adds API sources", async () => {
    role = "editor";
    open("/w/w/manage/sources");
    expect(names(await sidebar())).toEqual(["Overview", "Content", "Feedback", "Sources (read-only)", "Spec repositories (read-only)", "Members (read-only)", "Env", "Trash", "Settings (read-only)"]);
    expect(await screen.findByText(/only owners of this workspace manage its git repository/)).toBeInTheDocument();
    expect(screen.getByLabelText("New API source name")).toBeInTheDocument();
  });

  it("AC4: a viewer sees every section read-only, without forms", async () => {
    role = "viewer";
    const view = open("/w/w/manage/members");
    expect(names(await sidebar()).filter((n) => n !== "Overview").every((n) => n?.endsWith("(read-only)"))).toBe(true);
    expect(await screen.findByRole("cell", { name: "viewer" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Member email")).toBeNull();
    view.unmount();
    open("/w/w/manage/sources");
    expect(await screen.findByText("billing")).toBeInTheDocument();
    expect(await screen.findByText(/only owners of this workspace manage its git repository/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "billing" })).toBeNull();
    expect(screen.queryByLabelText("New API source name")).toBeNull();
  });

  it.each([["a group reader", "reader"], ["a non-member", undefined]] as const)("AC4: %s gets 404", async (_who, as) => {
    role = as;
    open("/w/w/manage/content");
    expect(await screen.findByText(/^404/)).toBeInTheDocument();
    expect(at("SCR-NOT-FOUND")).not.toBeNull();
    expect(at("SCR-MANAGE-SHELL")).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Manage" })).toBeNull();
  });

  it("AC6: below 900 px the sidebar shows icons only, each link still named", async () => {
    let width = 899;
    const listeners = new Set<() => void>();
    vi.stubGlobal("matchMedia", (query: string) => ({
      get matches() { return width <= Number(/max-width: ([\d.]+)px/.exec(query)?.[1]); },
      addEventListener: (_type: string, f: () => void) => listeners.add(f),
      removeEventListener: (_type: string, f: () => void) => listeners.delete(f),
    }));
    open("/w/w/manage/content");
    const nav = await sidebar();
    expect(nav).toHaveClass("collapsed");
    const members = within(nav).getByRole("link", { name: "Members" });
    expect(members).toHaveTextContent(/^$/);
    expect(members.querySelector("svg")).not.toBeNull();
    act(() => {
      width = 900;
      listeners.forEach((f) => f());
    });
    expect(nav).not.toHaveClass("collapsed");
    expect(members).toHaveTextContent("Members");
  });

  it("AC6: the selected section survives a reload", async () => {
    const user = userEvent.setup();
    const view = open("/w/w/manage");
    await user.click(within(await sidebar()).getByRole("link", { name: "Env" }));
    const url = where()!;
    view.unmount();
    open(url);
    expect(within(await sidebar()).getByRole("link", { name: "Env" })).toHaveAttribute("aria-current", "page");
    await waitFor(() => expect(inShell("SCR-WORKSPACE-ENV")).not.toBeNull());
  });
});
