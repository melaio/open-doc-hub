// SCR-WORKSPACE-ENV against a mocked hub (fetch): US-H3.5/AC3 (grouped variables, unset secrets marked, Set, Reveal and
// Delete for editors, names and status only for viewers), AC4 (stale secrets), US-H3.6/AC5 (workspace variables) and
// US-H3.8/AC4 (the History tab for owners, with its filters).
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionProvider } from "../session";
import { WorkspaceEnv } from "./WorkspaceEnv";

const ME = { id: "u1", email: "me@hub.test", name: "Me", admin: false, disabled: false, createdAt: "" };
const ENVS = [{
  collection: "c", file: "env.json", name: "Staging", profiles: [{ id: "admin", name: "Admin" }],
  vars: [
    { name: "baseUrl", secret: false, set: true },
    { name: "apiKey", secret: true, set: true },
    { name: "password", profile: "admin", secret: true, set: false },
  ],
  stale: [{ name: "oldToken", set: true }],
}];
const SHARED = [{ name: "host", secret: false, set: true, value: "https://x" }, { name: "token", secret: true, set: true }];
const HISTORY = [{ at: "2026-12-10T10:00:00.000Z", user: { email: "ed@hub.test", name: "Ed" }, collection: "c", env: "env.json", variable: "apiKey" }];

let role: "viewer" | "editor" | "owner";
let calls: { method: string; path: string; body?: unknown }[];
let historyUrls: string[];
let envSetupRole: "editor" | "owner";

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function hub(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const url = new URL(String(input), "http://hub.test");
  const { pathname } = url;
  const path = pathname + url.search;
  const method = init.method ?? "GET";
  const body = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
  if (method !== "GET") calls.push({ method, path, body });
  if (pathname === "/api/auth/me") return reply(200, { user: ME, csrfToken: "csrf-1" });
  if (pathname === "/api/workspaces") return reply(200, { workspaces: [{ name: "w", createdAt: "", role }] });
  if (pathname === "/api/workspaces/w/collections") return reply(200, { collections: [{ workspace: "w", name: "c", createdAt: "" }] });
  if (pathname === "/api/hub/config") return reply(200, { aiLinks: false, envSetupRole });
  if (pathname === "/api/workspaces/w/collections/c/notebooks" && method === "POST") return reply(201, { file: url.searchParams.get("file"), kind: "env", version: "v1" });
  if (pathname === "/api/workspaces/w/env") return reply(200, { envs: ENVS });
  if (pathname === "/api/workspaces/w/env/shared") return reply(200, { variables: SHARED });
  if (pathname.startsWith("/api/workspaces/w/env/shared/")) return method === "DELETE" ? new Response(null, { status: 204 }) : reply(200, {});
  if (pathname === "/api/workspaces/w/env/history") {
    historyUrls.push(path);
    return reply(200, { reveals: HISTORY });
  }
  if (pathname === "/api/workspaces/w/collections/c/reveal/env.json") return reply(200, { name: body?.name, value: "sk-1" });
  if (pathname === "/api/workspaces/w/collections/c/secrets/env.json") {
    return method === "DELETE" ? new Response(null, { status: 204 }) : reply(200, { name: body?.name, set: true, version: "v" });
  }
  return reply(404, { error: `no mock for ${method} ${pathname}` });
}

function open() {
  return render(
    <MemoryRouter initialEntries={["/w/w/env"]}>
      <SessionProvider>
        <Routes>
          <Route path="/w/:ws/env" element={<WorkspaceEnv />} />
          <Route path="/w/:ws/c/:col/beepost/env/san-xuat.json" element={<p>the new environment</p>} />
        </Routes>
      </SessionProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  role = "editor";
  calls = [];
  historyUrls = [];
  envSetupRole = "editor";
  vi.stubGlobal("fetch", vi.fn(hub));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("SCR-WORKSPACE-ENV", () => {
  it("US-H3.5/AC3: an editor sees variables grouped by env and profile, unset secrets marked, and sets, reveals and deletes", async () => {
    const user = userEvent.setup();
    vi.spyOn(window, "prompt").mockReturnValue("pw");
    vi.spyOn(window, "confirm").mockReturnValue(true);
    open();
    const admin = await screen.findByRole("table", { name: "c/env.json Profile Admin" });
    expect(within(admin).getByText("password")).toBeInTheDocument();
    expect(within(admin).getByText("not set")).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "History" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Set c/env.json admin/password" }));
    await vi.waitFor(() => expect(calls).toContainEqual({ method: "PUT", path: "/api/workspaces/w/collections/c/secrets/env.json", body: { name: "password", profile: "admin", value: "pw" } }));
    await user.click(screen.getByRole("button", { name: "Reveal c/env.json apiKey" }));
    expect(await screen.findByText("sk-1")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Delete c/env.json apiKey" }));
    await vi.waitFor(() => expect(calls).toContainEqual({ method: "DELETE", path: "/api/workspaces/w/collections/c/secrets/env.json?name=apiKey", body: undefined }));
  });

  it("US-H3.5/AC3: a viewer sees names and status only", async () => {
    role = "viewer";
    open();
    expect(await screen.findByText("apiKey")).toBeInTheDocument();
    expect(screen.getAllByText("not set").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /^(Set|Reveal|Delete) / })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add variable" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "History" })).toBeNull();
  });

  it("US-H3.5/AC4: a stale secret is listed and can be deleted", async () => {
    const user = userEvent.setup();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    open();
    expect(await screen.findByRole("table", { name: "Stale secrets of c/env.json" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Delete c/env.json oldToken" }));
    await vi.waitFor(() => expect(calls).toContainEqual({ method: "DELETE", path: "/api/workspaces/w/collections/c/secrets/env.json?name=oldToken", body: undefined }));
  });

  it("US-H3.6/AC5: the Workspace section adds, shows and deletes shared variables", async () => {
    const user = userEvent.setup();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    open();
    const table = await screen.findByRole("table", { name: "Workspace variables" });
    expect(within(table).getByText("https://x")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Variable name"), "apiKey");
    await user.type(screen.getByLabelText("Variable value"), "s3");
    await user.click(screen.getByLabelText("Secret"));
    await user.click(screen.getByRole("button", { name: "Add variable" }));
    await vi.waitFor(() => expect(calls).toContainEqual({ method: "PUT", path: "/api/workspaces/w/env/shared/apiKey", body: { value: "s3", secret: true } }));
    await user.click(screen.getByRole("button", { name: "Delete workspace variable token" }));
    await vi.waitFor(() => expect(calls).toContainEqual({ method: "DELETE", path: "/api/workspaces/w/env/shared/token", body: undefined }));
  });

  it("adds an environment and opens it for its variables", async () => {
    const user = userEvent.setup();
    open();
    expect(await screen.findByRole("link", { name: "Edit variables of c/env.json" })).toHaveAttribute("href", "/w/w/c/c/beepost/env.json");
    await user.type(await screen.findByLabelText("New environment name"), "Sản xuất");
    await user.click(screen.getByRole("button", { name: "Add environment" }));
    expect(await screen.findByText("the new environment")).toBeInTheDocument();
    expect(calls).toContainEqual({
      method: "POST",
      path: "/api/workspaces/w/collections/c/notebooks?file=env%2Fsan-xuat.json",
      body: expect.objectContaining({ format: "melaio.notebook", kind: "env", name: "Sản xuất" }),
    });
  });

  it("HUB_ENV_SETUP_ROLE=owner: an editor can't add an environment", async () => {
    envSetupRole = "owner";
    open();
    expect(await screen.findByText("apiKey")).toBeInTheDocument();
    await vi.waitFor(() => expect(screen.queryByLabelText("New environment name")).toBeNull());
    expect(screen.queryByRole("link", { name: /^Edit variables/ })).toBeNull();
  });

  it("US-H3.8/AC4: owners get a History tab with the reveals and filters", async () => {
    role = "owner";
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("tab", { name: "History" }));
    const table = await screen.findByRole("table", { name: "Reveal history" });
    expect(within(table).getByText("ed@hub.test")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Filter by variable"), "apiKey");
    await user.click(screen.getByRole("button", { name: "Filter" }));
    await vi.waitFor(() => expect(historyUrls).toContain("/api/workspaces/w/env/history?variable=apiKey"));
  });
});
