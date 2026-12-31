// US-H3.4 — SCR-ACCOUNT-TOKENS against a mocked hub (fetch): the list never shows a secret (AC1), a new token is shown
// once with Copy (AC2), Revoke asks first (AC3), and the top bar links the screen (AC4). H13.3: shared-only tokens for a
// group reader (UC-001/AC10) and for a member (UC-001/AC11).
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionProvider } from "../session";
import { AccountTokens } from "./AccountTokens";

const ME = { id: "u1", email: "me@hub.test", name: "Me", admin: false, disabled: false, createdAt: "" };
const SECRET = `bph_00000000000000aa_${"x".repeat(43)}`;

interface Tok { id: string; name: string; workspace: string; role: string; createdAt: string; lastUsedAt: string | null }
let tokens: Tok[];
let calls: { method: string; path: string; body?: unknown }[];

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function hub(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const { pathname } = new URL(String(input), "http://hub.test");
  const method = init.method ?? "GET";
  const body = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, string>) : undefined;
  if (method !== "GET") calls.push({ method, path: pathname, body });
  if (pathname === "/api/auth/me") return reply(200, { user: ME, csrfToken: "csrf-1" });
  if (pathname === "/api/workspaces") {
    return reply(200, {
      workspaces: [
        { name: "w", createdAt: "", role: "editor" },
        { name: "docs", createdAt: "", role: "viewer" },
        { name: "partners", createdAt: "", role: "reader" },
      ],
    });
  }
  if (pathname === "/api/tokens" && method === "GET") return reply(200, { tokens });
  if (pathname === "/api/tokens" && method === "POST") {
    const t: Tok = { id: "t2", name: body!.name ?? "token", workspace: body!.workspace!, role: body!.role!, createdAt: new Date().toISOString(), lastUsedAt: null };
    tokens = [...tokens, t];
    return reply(201, { ...t, token: SECRET });
  }
  const del = /^\/api\/tokens\/(.+)$/.exec(pathname);
  if (del && method === "DELETE") {
    tokens = tokens.filter((t) => t.id !== del[1]);
    return new Response(null, { status: 204 });
  }
  return reply(404, { error: `no mock for ${method} ${pathname}` });
}

function open() {
  return render(
    <MemoryRouter initialEntries={["/account/tokens"]}>
      <SessionProvider>
        <Routes>
          <Route path="/account/tokens" element={<AccountTokens />} />
        </Routes>
      </SessionProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  tokens = [{ id: "t1", name: "ci", workspace: "w", role: "viewer", createdAt: "2026-12-01T00:00:00.000Z", lastUsedAt: null }];
  calls = [];
  vi.stubGlobal("fetch", vi.fn(hub));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("US-H3.4 SCR-ACCOUNT-TOKENS", () => {
  it("AC1: lists the caller's tokens with name, workspace and last use, never a secret", async () => {
    open();
    const table = await screen.findByRole("table", { name: "API tokens" });
    expect(within(table).getByText("ci")).toBeInTheDocument();
    expect(within(table).getByText("never")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("bph_");
  });

  it("AC2: a new token is shown once, with Copy and a warning; a reload no longer shows it", async () => {
    const user = userEvent.setup();
    const view = open();
    await user.type(await screen.findByLabelText("Token name"), "deploy");
    await screen.findByRole("option", { name: "w (editor)" });
    await user.selectOptions(screen.getByLabelText("Workspace"), "w");
    // An editor of w can't mint an owner token.
    expect(screen.queryByRole("option", { name: "owner" })).toBeNull();
    await user.selectOptions(screen.getByLabelText("Role"), "editor");
    await user.click(screen.getByRole("button", { name: "Create token" }));
    expect(await screen.findByText(SECRET)).toBeInTheDocument();
    expect(screen.getByText(/will not be shown again/)).toBeInTheDocument();
    expect(calls).toContainEqual({ method: "POST", path: "/api/tokens", body: { name: "deploy", workspace: "w", role: "editor" } });
    await user.click(screen.getByRole("button", { name: "Copy token" }));
    expect(await navigator.clipboard.readText()).toBe(SECRET);
    expect(await screen.findByText("Copied")).toBeInTheDocument();

    view.unmount();
    open();
    expect(await screen.findByText("deploy")).toBeInTheDocument();
    expect(screen.queryByText(SECRET)).toBeNull();
  });

  it("AC3: Revoke asks first, then deletes the token and drops it from the list", async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    open();
    const revoke = await screen.findByRole("button", { name: "Revoke ci" });
    await user.click(revoke);
    expect(calls.filter((c) => c.method === "DELETE")).toEqual([]);
    await user.click(revoke);
    await vi.waitFor(() => expect(calls).toContainEqual({ method: "DELETE", path: "/api/tokens/t1", body: undefined }));
    await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Revoke ci" })).toBeNull());
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("AC4: the top bar links the screen for a signed-in user", async () => {
    open();
    expect(await screen.findByRole("link", { name: "API tokens" })).toHaveAttribute("href", "/account/tokens");
  });
});

describe("H13.3 SCR-ACCOUNT-TOKENS: shared-only tokens", () => {
  const kinds = () => within(screen.getByLabelText("Role")).getAllByRole("option").map((o) => o.textContent);

  it("UC-001/AC10: a group reader is offered only 'Shared docs only'; the token is shown once with the MCP address and a setup to copy", async () => {
    const user = userEvent.setup();
    const address = `${window.location.origin}/mcp`;
    const view = open();
    await screen.findByRole("option", { name: /^partners/ });
    await user.selectOptions(screen.getByLabelText("Workspace"), "partners");
    expect(kinds()).toEqual(["Shared docs only"]);

    await user.type(screen.getByLabelText("Token name"), "my-ai");
    await user.click(screen.getByRole("button", { name: "Create token" }));
    expect(await screen.findByText(SECRET)).toBeInTheDocument();
    expect(calls).toContainEqual({ method: "POST", path: "/api/tokens", body: { name: "my-ai", workspace: "partners", role: "reader" } });
    expect(document.body.textContent).toContain(address);

    await user.click(screen.getByRole("button", { name: "Copy setup" }));
    const setup = await navigator.clipboard.readText();
    expect(setup).toContain(address);
    expect(setup).toContain(`Bearer ${SECRET}`);

    view.unmount();
    open();
    expect(await screen.findByText("my-ai")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(SECRET);
    expect(screen.queryByRole("button", { name: "Copy setup" })).toBeNull();
  });

  it("UC-001/AC11: a member can choose 'Shared docs only' beside the roles they may give; the list shows each token's kind", async () => {
    const user = userEvent.setup();
    open();
    await screen.findByRole("option", { name: "w (editor)" });
    await user.selectOptions(screen.getByLabelText("Workspace"), "w");
    expect(kinds().sort()).toEqual(["Shared docs only", "editor", "viewer"]);

    await user.type(screen.getByLabelText("Token name"), "shared");
    await user.selectOptions(screen.getByLabelText("Role"), "Shared docs only");
    await user.click(screen.getByRole("button", { name: "Create token" }));
    await vi.waitFor(() =>
      expect(calls).toContainEqual({ method: "POST", path: "/api/tokens", body: { name: "shared", workspace: "w", role: "reader" } }));

    const table = screen.getByRole("table", { name: "API tokens" });
    const made = (await within(table).findByText("shared")).closest("tr")!;
    expect(within(made).getByText("Shared docs only")).toBeInTheDocument();
    const ci = within(table).getByText("ci").closest("tr")!;
    expect(within(ci).getByText("viewer")).toBeInTheDocument();
    expect(within(ci).queryByText("Shared docs only")).toBeNull();
  });
});
