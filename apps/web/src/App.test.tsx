// US-H7.1 — the app's routes against a mocked hub (fetch): the management screens' old URLs open the shell (AC2); the
// workspace list and the portal header link it for members, and the public portal stays as it was (AC5).
import { readFileSync } from "node:fs";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Access } from "./api";
import { App } from "./App";
import { PortalShell } from "./portal/PortalShell";
import { SessionProvider } from "./session";

let workspaces: { name: string; createdAt: string; role: Access }[];

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function hub(input: RequestInfo | URL): Promise<Response> {
  const { pathname } = new URL(String(input), "http://hub.test");
  const answers: Record<string, unknown> = {
    "/api/auth/me": { user: { id: "u1", email: "me@hub.test", name: "Me", admin: false, disabled: false, createdAt: "" }, csrfToken: "csrf-1" },
    "/api/workspaces": { workspaces },
    "/api/workspaces/w/collections": { collections: [] },
    "/api/workspaces/w/members": { members: [] },
    "/api/workspaces/w/env": { envs: [] },
    "/api/workspaces/w/env/shared": { variables: [] },
    "/api/workspaces/w/site": { slug: "w", own: false, url: "https://docs.test/w", publicDocs: true, canSet: true },
    "/api/workspaces/w/publish/history": { entries: [], page: 1, next: null },
    "/api/trash": { items: [] },
    "/api/notifications": { unread: 0, notifications: [] },
    "/api/public/acme": { site: "acme", guides: [{ kind: "page", path: "start", title: "Start" }], pages: { start: "/acme/start" }, apis: [] },
    "/api/public/acme/page": { kind: "guide", path: "start", title: "Start", description: "", body: "Hello", markdown: "# Start\n\nHello", url: "/acme/start" },
  };
  return pathname in answers ? reply(200, answers[pathname]) : reply(404, { error: `no mock for ${pathname}` });
}

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

const open = (path: string) => render(<MemoryRouter initialEntries={[path]}><App /><Where /></MemoryRouter>);
const where = () => screen.getByTestId("where").textContent;
const at = (selector: string) => document.querySelector(selector);

beforeEach(() => {
  workspaces = [{ name: "docs", createdAt: "", role: "reader" }, { name: "w", createdAt: "", role: "owner" }];
  vi.stubGlobal("fetch", vi.fn(hub));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("US-H7.1 routes", () => {
  it.each([
    ["/w/w/members", "members", "SCR-WORKSPACE-MEMBERS"],
    ["/w/w/env", "env", "SCR-WORKSPACE-ENV"],
    ["/w/w/settings", "settings", "SCR-WORKSPACE-SETTINGS"],
    // The first workspace the caller is a member of: `docs` is only shared with a group of theirs.
    ["/trash", "trash", "SCR-WORKSPACE-TRASH"],
  ])("AC2: %s redirects to the shell's %s", async (old, section, id) => {
    open(old);
    await waitFor(() => expect(where()).toBe(`/w/w/manage/${section}`));
    await waitFor(() => expect(at(`[data-screen-id="SCR-MANAGE-SHELL"] [data-screen-id="${id}"]`)).not.toBeNull());
  });

  it("AC2: with no workspace left, /trash opens on its own, so a deleted one can be restored", async () => {
    workspaces = [];
    open("/trash");
    expect(await screen.findByRole("heading", { name: "Trash" })).toBeInTheDocument();
    expect(at('[data-screen-id="SCR-WORKSPACE-TRASH"]')).not.toBeNull();
    expect(at('[data-screen-id="SCR-MANAGE-SHELL"]')).toBeNull();
    expect(where()).toBe("/trash");
  });

  it("AC5: SCR-WORKSPACE-LIST links the shell for members, not for a group reader", async () => {
    workspaces.push({ name: "v", createdAt: "", role: "viewer" });
    open("/");
    expect(await screen.findByRole("link", { name: "Manage w" })).toHaveAttribute("href", "/w/w/manage");
    expect(screen.getByRole("link", { name: "Manage v" })).toHaveAttribute("href", "/w/v/manage");
    expect(screen.queryByRole("link", { name: "Manage docs" })).toBeNull();
  });

  it("US-H7.8/AC4: a card of SCR-WORKSPACE-LIST links its Docs, Manage and Settings, and the whole card opens the docs", async () => {
    open("/");
    expect(await screen.findByRole("link", { name: "Docs of w" })).toHaveAttribute("href", "/w/w/guides");
    expect(screen.getByRole("link", { name: "Manage w" })).toHaveAttribute("href", "/w/w/manage");
    expect(screen.getByRole("link", { name: "Settings of w" })).toHaveAttribute("href", "/w/w/manage/settings");
    expect(screen.queryByRole("link", { name: "Settings of docs" })).toBeNull();
    // The name's link covers its card.
    const name = screen.getByRole("link", { name: "w" });
    expect(name).toHaveAttribute("href", "/w/w/guides");
    expect(name.closest("li")).toHaveClass("ws-card");
    expect(readFileSync("src/styles.css", "utf8")).toMatch(/\.ws-name::after\s*\{[^}]*inset: 0/);
  });

  it.each([["viewer", true], ["editor", true], ["owner", true], ["reader", false]] as const)("AC5: the portal header for a %s links the shell: %s", async (role, linked) => {
    render(
      <MemoryRouter>
        <SessionProvider><PortalShell ws="w" tab="guides" role={role} side={null}>page</PortalShell></SessionProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText("Me")).toBeInTheDocument();
    const link = screen.queryByRole("link", { name: "Manage" });
    if (linked) expect(link).toHaveAttribute("href", "/w/w/manage");
    else expect(link).toBeNull();
  });

  it("AC5: a public page keeps its URL and has no link to the shell", async () => {
    open("/acme/start");
    expect(await screen.findByRole("heading", { name: "Start" })).toBeInTheDocument();
    expect(at('[data-screen-id="SCR-PUBLIC-DOCS"]')).not.toBeNull();
    expect(where()).toBe("/acme/start");
    expect(screen.queryByRole("link", { name: /^Manage/ })).toBeNull();
  });
});
