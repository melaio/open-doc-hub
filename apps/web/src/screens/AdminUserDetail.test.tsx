// US-H3.3/AC6 — SCR-ADMIN-USER-DETAIL against a mocked hub (fetch): workspaces and roles, Edit email, the Org admin
// toggle, Offboard only after typing the email (a 409 lists the workspaces to transfer first), and SCR-ADMIN-USERS
// linking each row here.
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionProvider } from "../session";
import { AdminUserDetail } from "./AdminUserDetail";
import { AdminUsers } from "./AdminUsers";

const ME = { id: "u1", email: "admin@hub.test", name: "Admin", admin: true, disabled: false, createdAt: "" };

let bob: typeof ME;
let soleOwner: boolean;
let calls: { method: string; path: string; body?: unknown }[];

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function hub(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const { pathname } = new URL(String(input), "http://hub.test");
  const method = init.method ?? "GET";
  const body = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
  if (method !== "GET") calls.push({ method, path: pathname, body });
  if (pathname === "/api/auth/me") return reply(200, { user: ME, csrfToken: "csrf-1" });
  if (pathname === "/api/users") return reply(200, { users: [ME, bob] });
  if (pathname === "/api/users/u2/workspaces") {
    return reply(200, { workspaces: [{ name: "w", role: "owner" }, { name: "docs", role: "viewer" }], tokens: 2 });
  }
  if (method === "PATCH" && pathname === "/api/users/u2") {
    bob = { ...bob, ...body };
    return reply(200, bob);
  }
  if (method === "POST" && pathname === "/api/users/u2/offboard") {
    if (soleOwner) return reply(409, { error: "bob@hub.test is the only owner of w: transfer it first", workspaces: ["w"] });
    bob = { ...bob, disabled: true };
    return reply(200, bob);
  }
  return reply(404, { error: `no mock for ${method} ${pathname}` });
}

function open(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SessionProvider>
        <Routes>
          <Route path="/admin/users" element={<AdminUsers />} />
          <Route path="/admin/users/:id" element={<AdminUserDetail />} />
        </Routes>
      </SessionProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  bob = { id: "u2", email: "bob@hub.test", name: "Bob", admin: false, disabled: false, createdAt: "" };
  soleOwner = false;
  calls = [];
  vi.stubGlobal("fetch", vi.fn(hub));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("US-H3.3 SCR-ADMIN-USER-DETAIL", () => {
  it("AC6: shows the user's workspaces with their roles and the token count", async () => {
    open("/admin/users/u2");
    const table = await screen.findByRole("table", { name: "Workspaces" });
    expect(within(table).getByRole("link", { name: "w" })).toHaveAttribute("href", "/w/w/members");
    expect(within(table).getByText("owner")).toBeInTheDocument();
    expect(within(table).getByText("viewer")).toBeInTheDocument();
    expect(screen.getByText("2 API tokens")).toBeInTheDocument();
  });

  it("AC6: Edit email and the Org admin toggle call API-USER-UPDATE", async () => {
    const user = userEvent.setup();
    open("/admin/users/u2");
    const input = await screen.findByDisplayValue("bob@hub.test");
    await user.clear(input);
    await user.type(input, "robert@hub.test");
    await user.click(screen.getByRole("button", { name: "Save email" }));
    await vi.waitFor(() => expect(calls).toContainEqual({ method: "PATCH", path: "/api/users/u2", body: { email: "robert@hub.test" } }));
    await user.click(screen.getByLabelText("Org admin"));
    await vi.waitFor(() => expect(calls).toContainEqual({ method: "PATCH", path: "/api/users/u2", body: { admin: true } }));
  });

  it("AC6: Offboard waits for the email; a refusal links the workspaces to transfer first", async () => {
    const user = userEvent.setup();
    soleOwner = true;
    open("/admin/users/u2");
    const button = await screen.findByRole("button", { name: "Offboard" });
    expect(button).toBeDisabled();
    await user.type(screen.getByLabelText("Type the email to confirm"), "bob@hub.test");
    expect(button).toBeEnabled();
    await user.click(button);
    expect(await screen.findByRole("link", { name: "Transfer w" })).toHaveAttribute("href", "/w/w/settings");
    expect(bob.disabled).toBe(false);

    soleOwner = false;
    await user.click(button);
    expect(await screen.findByText("bob@hub.test is offboarded")).toBeInTheDocument();
    expect(calls.filter((c) => c.path === "/api/users/u2/offboard")).toHaveLength(2);
  });

  it("AC6: SCR-ADMIN-USERS links each row to the user's detail", async () => {
    open("/admin/users");
    expect(await screen.findByRole("link", { name: "Bob" })).toHaveAttribute("href", "/admin/users/u2");
  });
});
