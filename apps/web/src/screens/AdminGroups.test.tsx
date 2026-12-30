// US-H5.1/AC6 — SCR-ADMIN-GROUPS against a mocked hub (fetch): groups with their member counts, create, rename, add
// and remove members by email, and Delete only after typing the group's name.
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionProvider } from "../session";
import { AdminGroups } from "./AdminGroups";

const ME = { id: "u1", email: "admin@hub.test", name: "Admin", admin: true, disabled: false, createdAt: "" };
const BOB = { id: "u2", email: "bob@hub.test", name: "Bob", disabled: false };

let calls: { method: string; path: string; body?: unknown }[];

const reply = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function hub(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const { pathname } = new URL(String(input), "http://hub.test");
  const method = init.method ?? "GET";
  const body = typeof init.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
  if (method !== "GET") calls.push({ method, path: pathname, body });
  if (pathname === "/api/auth/me") return reply(200, { user: ME, csrfToken: "csrf-1" });
  if (pathname === "/api/groups" && method === "GET") return reply(200, { groups: [{ id: "g1", name: "Partners", members: 1 }, { id: "g2", name: "Support", members: 0 }] });
  if (pathname === "/api/groups" && method === "POST") return reply(201, { id: "g3", name: "Beta", members: 0 });
  if (pathname === "/api/groups/g1" && method === "GET") return reply(200, { id: "g1", name: "Partners", members: [BOB] });
  if (pathname === "/api/groups/g1" && method === "PATCH") return reply(200, { id: "g1", name: "Resellers" });
  if (pathname === "/api/groups/g1" && method === "DELETE") return reply(204);
  if (pathname === "/api/groups/g1/members/carol%40hub.test" && method === "PUT") return reply(200, { id: "u3", email: "carol@hub.test", name: "Carol", disabled: false });
  if (pathname === "/api/groups/g1/members/bob%40hub.test" && method === "DELETE") return reply(204);
  return reply(404, { error: `no mock for ${method} ${pathname}` });
}

function open() {
  return render(
    <MemoryRouter initialEntries={["/admin/groups"]}>
      <SessionProvider>
        <Routes>
          <Route path="/admin/groups" element={<AdminGroups />} />
        </Routes>
      </SessionProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(hub));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("US-H5.1 SCR-ADMIN-GROUPS", () => {
  it("AC6: lists groups with their member counts and creates one", async () => {
    const user = userEvent.setup();
    const { container } = open();
    const table = await screen.findByRole("table", { name: "Groups" });
    expect(container.querySelector('[data-screen-id="SCR-ADMIN-GROUPS"]')).not.toBeNull();
    expect(within(table).getByText("1 member")).toBeInTheDocument();
    expect(within(table).getByText("0 members")).toBeInTheDocument();
    await user.type(screen.getByLabelText("New group name"), "Beta");
    await user.click(screen.getByRole("button", { name: "+ Create group" }));
    await vi.waitFor(() => expect(calls).toContainEqual({ method: "POST", path: "/api/groups", body: { name: "Beta" } }));
  });

  it("AC6: renames a group and adds or removes members by email", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("button", { name: "Partners" }));
    const members = await screen.findByRole("table", { name: "Members" });
    expect(within(members).getByText("bob@hub.test")).toBeInTheDocument();

    const name = screen.getByLabelText("Group name");
    await user.clear(name);
    await user.type(name, "Resellers");
    await user.click(screen.getByRole("button", { name: "Rename" }));
    await vi.waitFor(() => expect(calls).toContainEqual({ method: "PATCH", path: "/api/groups/g1", body: { name: "Resellers" } }));

    await user.type(screen.getByLabelText("Member email"), "Carol@hub.test");
    await user.click(screen.getByRole("button", { name: "+ Add member" }));
    await vi.waitFor(() => expect(calls).toContainEqual({ method: "PUT", path: "/api/groups/g1/members/carol%40hub.test", body: undefined }));

    await user.click(screen.getByRole("button", { name: "Remove bob@hub.test" }));
    await vi.waitFor(() => expect(calls).toContainEqual({ method: "DELETE", path: "/api/groups/g1/members/bob%40hub.test", body: undefined }));
  });

  it("AC6: Delete waits for the group's name", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("button", { name: "Partners" }));
    const button = await screen.findByRole("button", { name: "Delete group" });
    expect(button).toBeDisabled();
    await user.type(screen.getByLabelText("Type the group name to confirm"), "partners");
    expect(button).toBeDisabled();
    await user.clear(screen.getByLabelText("Type the group name to confirm"));
    await user.type(screen.getByLabelText("Type the group name to confirm"), "Partners");
    expect(button).toBeEnabled();
    await user.click(button);
    await vi.waitFor(() => expect(calls).toContainEqual({ method: "DELETE", path: "/api/groups/g1", body: undefined }));
    expect(await screen.findByText("Deleted group Partners")).toBeInTheDocument();
  });
});
