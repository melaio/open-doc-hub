// US-H3.2/AC6 — SCR-WORKSPACE-TRASH against a mocked hub (fetch): it lists trashed items, Restore asks for another name
// when the old one is taken, and Delete forever needs the item's name typed.
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionProvider } from "../session";
import { WorkspaceTrash } from "./WorkspaceTrash";

const ME = { id: "u1", email: "me@hub.test", name: "Me", admin: false, disabled: false, createdAt: "" };

interface Item {
  id: string; kind: string; name: string; workspace: string; deletedAt: string; purgeAt: string;
  path?: string; collection?: string; deletedBy?: { email: string; name: string } | null; canPurge?: boolean;
}
let items: Item[];
let taken: boolean;
let calls: { method: string; path: string; body?: unknown }[];

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function hub(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const { pathname } = new URL(String(input), "http://hub.test");
  const method = init.method ?? "GET";
  const body = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, string>) : undefined;
  if (method !== "GET") calls.push({ method, path: pathname, body });
  if (pathname === "/api/auth/me") return reply(200, { user: ME, csrfToken: "csrf-1" });
  if (pathname === "/api/trash") return reply(200, { items });
  const restore = /^\/api\/trash\/([^/]+)\/restore$/.exec(pathname);
  if (restore && method === "POST") {
    const item = items.find((i) => i.id === restore[1])!;
    if (taken && !body?.name) return reply(409, { error: `workspace ${item.name} already exists: restore it under another name`, name: item.name });
    items = items.filter((i) => i !== item);
    return reply(200, { ...item, name: body?.name ?? item.name });
  }
  const purge = /^\/api\/trash\/([^/]+)$/.exec(pathname);
  if (purge && method === "DELETE") {
    items = items.filter((i) => i.id !== purge[1]);
    return new Response(null, { status: 204 });
  }
  return reply(404, { error: `no mock for ${method} ${pathname}` });
}

function open() {
  return render(
    <MemoryRouter initialEntries={["/trash"]}>
      <SessionProvider>
        <Routes>
          <Route path="/trash" element={<WorkspaceTrash />} />
        </Routes>
      </SessionProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  items = [
    { id: "t1", kind: "workspace", name: "w", workspace: "w", deletedAt: "2026-12-01T00:00:00.000Z", purgeAt: "2026-12-31T00:00:00.000Z" },
    { id: "t2", kind: "collection", name: "old", workspace: "docs", deletedAt: "2026-12-02T00:00:00.000Z", purgeAt: "2027-01-01T00:00:00.000Z" },
  ];
  taken = false;
  calls = [];
  vi.stubGlobal("fetch", vi.fn(hub));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("US-H4.6/AC5 SCR-WORKSPACE-TRASH", () => {
  beforeEach(() => {
    const file = { workspace: "docs", deletedBy: { email: "ed@hub.test", name: "Ed" }, deletedAt: "2026-12-03T00:00:00.000Z", purgeAt: "2027-01-02T00:00:00.000Z" };
    items = [
      { ...file, id: "n1", kind: "notebook", name: "auth/login.json", path: "auth/login.json", collection: "api", canPurge: false },
      { ...file, id: "g1", kind: "guide", name: "start/install", path: "start/install", canPurge: true },
    ];
  });

  it("lists notebooks and guides with their path, who deleted them and Restore; Delete forever only when allowed", async () => {
    open();
    const row = async (name: string) => within((await screen.findByText(name)).closest("tr")!);
    const notebook = await row("docs / api / auth/login.json");
    expect(notebook.getByText("notebook")).toBeInTheDocument();
    expect(notebook.getByText("Ed")).toBeInTheDocument();
    expect(notebook.getByRole("button", { name: "Restore docs / api / auth/login.json" })).toBeInTheDocument();
    expect(notebook.queryByRole("button", { name: /forever/ })).toBeNull();
    const guide = await row("docs / guides / start/install");
    expect(guide.getByText("guide")).toBeInTheDocument();
    expect(guide.getByRole("button", { name: "Restore docs / guides / start/install" })).toBeInTheDocument();
    expect(guide.getByRole("button", { name: "Delete docs / guides / start/install forever" })).toBeInTheDocument();
  });

  it("Restore puts a guide back, and offers another .json path for a notebook whose path is taken", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("button", { name: "Restore docs / guides / start/install" }));
    expect(await screen.findByText("Restored docs / guides / start/install")).toBeInTheDocument();
    taken = true;
    const prompt = vi.spyOn(window, "prompt").mockImplementation((_text, offered) => offered ?? null);
    await user.click(await screen.findByRole("button", { name: "Restore docs / api / auth/login.json" }));
    expect(await screen.findByText("Restored docs / api / auth/login-restored.json")).toBeInTheDocument();
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(calls.map((c) => [c.path, c.body])).toEqual([
      ["/api/trash/g1/restore", {}], ["/api/trash/n1/restore", {}], ["/api/trash/n1/restore", { name: "auth/login-restored.json" }],
    ]);
  });
});

describe("US-H3.2 SCR-WORKSPACE-TRASH", () => {
  it("AC6: lists trashed workspaces and API sources with Restore and Delete forever", async () => {
    open();
    const table = await screen.findByRole("table", { name: "Trash" });
    expect(within(table).getByText("w")).toBeInTheDocument();
    expect(within(table).getByText("docs / old")).toBeInTheDocument();
    expect(within(table).getByRole("button", { name: "Restore docs / old" })).toBeInTheDocument();
    expect(within(table).getByRole("button", { name: "Delete w forever" })).toBeInTheDocument();
  });

  it("AC6: Restore asks for another name when the old one is taken", async () => {
    const user = userEvent.setup();
    taken = true;
    vi.spyOn(window, "prompt").mockReturnValue("w-old");
    open();
    await user.click(await screen.findByRole("button", { name: "Restore w" }));
    expect(await screen.findByText("Restored w-old")).toBeInTheDocument();
    expect(calls.filter((c) => c.path === "/api/trash/t1/restore").map((c) => c.body)).toEqual([{}, { name: "w-old" }]);
    expect(screen.queryByRole("button", { name: "Restore w" })).toBeNull();
  });

  it("AC6: Delete forever needs the item's name typed", async () => {
    const user = userEvent.setup();
    vi.spyOn(window, "prompt").mockReturnValueOnce("nope").mockReturnValueOnce("old");
    open();
    const button = await screen.findByRole("button", { name: "Delete docs / old forever" });
    await user.click(button);
    expect(calls).toEqual([]);
    await user.click(button);
    await vi.waitFor(() => expect(calls).toContainEqual({ method: "DELETE", path: "/api/trash/t2", body: undefined }));
    await vi.waitFor(() => expect(screen.queryByText("docs / old")).toBeNull());
  });
});
