// US-H3.1/AC5 — SCR-WORKSPACE-SETTINGS against a mocked hub (fetch): an owner renames the workspace (and lands on its
// new URL) and a collection, and transfers ownership only after typing the workspace's name; a non-owner gets no
// forms; SCR-WORKSPACE-LIST links the settings for owners only. US-H5.6/AC3: SCR-PUBLISH-HISTORY inside it.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionProvider } from "../session";
import { WorkspaceList } from "./WorkspaceList";
import { WorkspaceSettings } from "./WorkspaceSettings";

const ME = { id: "u1", email: "me@hub.test", name: "Me", admin: false, disabled: false, createdAt: "" };

let role: "viewer" | "editor" | "owner";
let wsName: string;
let calls: { method: string; path: string; body?: unknown }[];

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** US-H5.6: page 1 of the publish history: a groups audience naming a deleted group, by a user since offboarded. */
const HISTORY_PAGE_1 = {
  page: 1,
  next: 2,
  entries: [
    {
      at: "2026-12-14T10:00:00.000Z", user: { email: "ann@hub.test", name: "Ann", disabled: true }, kind: "audience",
      target: { type: "folder", path: "start" }, old: null, new: { audience: "groups", groups: [{ id: "g1", name: null }, { id: "g2", name: "Support" }] },
    },
    {
      at: "2026-12-14T09:00:00.000Z", user: { email: "me@hub.test", name: "Me", disabled: false }, kind: "slug",
      target: { type: "page", path: "start/quick" }, old: { slug: "quick", own: false }, new: { slug: "quickstart", own: true },
    },
  ],
};
const HISTORY_PAGE_2 = {
  page: 2,
  next: null,
  entries: [{ at: "2026-12-13T09:00:00.000Z", user: null, kind: "site", target: { type: "site" }, old: { slug: null, own: false }, new: { slug: "w-docs", own: true } }],
};

let historyPages: string[];
/** US-H12.5: whether ME is an org admin, and the site's domain. */
let orgAdmin: boolean;
let domain: string | null;

async function hub(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const { pathname, searchParams } = new URL(String(input), "http://hub.test");
  const method = init.method ?? "GET";
  const body = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, string>) : undefined;
  if (method !== "GET") calls.push({ method, path: pathname, body });
  const at = `/api/workspaces/${wsName}`;
  if (pathname === "/api/auth/me") return reply(200, { user: { ...ME, admin: orgAdmin }, csrfToken: "csrf-1" });
  if (pathname === "/api/workspaces") {
    return reply(200, { workspaces: [{ name: wsName, createdAt: "", role }, { name: "other", createdAt: "", role: "editor" }] });
  }
  if (pathname === `${at}/collections` && method === "GET") return reply(200, { collections: [{ workspace: wsName, name: "c", createdAt: "" }] });
  if (pathname === `${at}/members`) {
    return reply(200, { members: [{ id: "u1", email: "me@hub.test", name: "Me", role }, { id: "u2", email: "ann@hub.test", name: "Ann", role: "editor" }] });
  }
  if (method === "PATCH" && pathname === at) {
    wsName = body!.name!;
    return reply(200, { name: wsName, createdAt: "", role });
  }
  if (method === "PATCH" && pathname === `${at}/collections/c`) return reply(200, { workspace: wsName, name: body!.name, createdAt: "" });
  // US-H5.5: the public site's slug.
  const site = () => ({ slug: wsName, own: false, domain, url: domain ? `https://${domain}` : `https://docs.test/${wsName}`, publicDocs: true, canSet: true });
  if (pathname === `${at}/site` && method === "GET") return reply(200, site());
  // US-H12.5: and its domain.
  if (pathname === `${at}/site/domain` && method === "PUT") {
    domain = body!.domain ?? null;
    return reply(200, site());
  }
  if (pathname === `${at}/site` && method === "PUT") return reply(200, { slug: body!.slug, own: true, url: `https://docs.test/${body!.slug}`, publicDocs: true, canSet: true });
  // US-H5.6: the publish history.
  if (pathname === `${at}/publish/history`) {
    const page = searchParams.get("page") ?? "1";
    historyPages.push(page);
    return reply(200, page === "2" ? HISTORY_PAGE_2 : HISTORY_PAGE_1);
  }
  if (method === "POST" && pathname === `${at}/transfer`) return reply(200, { members: [] });
  if (method === "DELETE" && pathname === at) return reply(200, { id: "t1", kind: "workspace", name: wsName, workspace: wsName, deletedAt: "", purgeAt: "" });
  if (method === "DELETE" && pathname === `${at}/collections/c`) return reply(200, { id: "t2", kind: "collection", name: "c", workspace: wsName, deletedAt: "", purgeAt: "" });
  return reply(404, { error: `no mock for ${method} ${pathname}` });
}

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function open(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SessionProvider>
        <Routes>
          <Route path="/" element={<WorkspaceList />} />
          <Route path="/w/:ws/settings" element={<><WorkspaceSettings /><Where /></>} />
          <Route path="*" element={<Where />} />
        </Routes>
      </SessionProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  role = "owner";
  wsName = "w";
  calls = [];
  historyPages = [];
  orgAdmin = false;
  domain = null;
  vi.stubGlobal("fetch", vi.fn(hub));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("US-H3.1 SCR-WORKSPACE-SETTINGS", () => {
  it("AC5: an owner renames the workspace and lands on its new URL", async () => {
    const user = userEvent.setup();
    open("/w/w/settings");
    const input = await screen.findByLabelText("Workspace name");
    await user.clear(input);
    await user.type(input, "team");
    await user.click(screen.getByRole("button", { name: "Rename workspace" }));
    expect(await screen.findByText("/w/team/manage/settings")).toBeInTheDocument();
    expect(calls).toContainEqual({ method: "PATCH", path: "/api/workspaces/w", body: { name: "team" } });
  });

  it("AC5: an owner renames a collection", async () => {
    const user = userEvent.setup();
    open("/w/w/settings");
    const input = await screen.findByLabelText("New name of c");
    await user.clear(input);
    await user.type(input, "core");
    await user.click(screen.getByRole("button", { name: "Rename collection c" }));
    await vi.waitFor(() => expect(calls).toContainEqual({ method: "PATCH", path: "/api/workspaces/w/collections/c", body: { name: "core" } }));
  });

  it("AC5: Transfer ownership waits for the workspace's name, then sends the member's id", async () => {
    const user = userEvent.setup();
    open("/w/w/settings");
    const pick = await screen.findByLabelText("New owner");
    await screen.findByRole("option", { name: "Ann (ann@hub.test)" });
    expect(screen.queryByRole("option", { name: "Me (me@hub.test)" })).toBeNull();
    const button = screen.getByRole("button", { name: "Transfer ownership" });
    await user.selectOptions(pick, "u2");
    expect(button).toBeDisabled();
    await user.type(screen.getByLabelText("Type the workspace name to confirm"), "w");
    expect(button).toBeEnabled();
    await user.click(button);
    expect(await screen.findByText("/w/w/manage/members")).toBeInTheDocument();
    expect(calls).toContainEqual({ method: "POST", path: "/api/workspaces/w/transfer", body: { userId: "u2" } });
  });

  it("AC5: an editor or a viewer gets no forms", async () => {
    for (const r of ["editor", "viewer"] as const) {
      role = r;
      const view = open("/w/w/settings");
      expect(await screen.findByText("Only owners of this workspace can change its settings.")).toBeInTheDocument();
      expect(screen.queryByLabelText("Workspace name")).toBeNull();
      expect(screen.queryByRole("button", { name: "Transfer ownership" })).toBeNull();
      view.unmount();
    }
  });

  it("US-H3.2/AC6: Delete workspace waits for the name, then sends the workspace to the trash", async () => {
    const user = userEvent.setup();
    open("/w/w/settings");
    const button = await screen.findByRole("button", { name: "Delete workspace" });
    expect(button).toBeDisabled();
    await user.type(screen.getByLabelText("Type the workspace name to delete it"), "w");
    expect(button).toBeEnabled();
    await user.click(button);
    expect(await screen.findByText("/trash")).toBeInTheDocument();
    expect(calls).toContainEqual({ method: "DELETE", path: "/api/workspaces/w", body: undefined });
  });

  it("US-H3.2/AC6: deleting a collection asks for its name", async () => {
    const user = userEvent.setup();
    vi.spyOn(window, "prompt").mockReturnValueOnce("nope").mockReturnValueOnce("c");
    open("/w/w/settings");
    const del = await screen.findByRole("button", { name: "Delete collection c" });
    await user.click(del);
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    await user.click(del);
    await vi.waitFor(() => expect(calls).toContainEqual({ method: "DELETE", path: "/api/workspaces/w/collections/c", body: undefined }));
  });

  it("US-H5.5/AC5: an owner sees the public site's address and sets its slug", async () => {
    const user = userEvent.setup();
    open("/w/w/settings");
    expect(await screen.findByRole("link", { name: "https://docs.test/w" })).toBeInTheDocument();
    const field = screen.getByLabelText("Site slug");
    const save = screen.getByRole("button", { name: "Save site slug" });
    expect(save).toBeDisabled();
    await user.type(field, "w-docs");
    await user.click(save);
    await vi.waitFor(() => expect(calls).toContainEqual({ method: "PUT", path: "/api/workspaces/w/site", body: { slug: "w-docs" } }));
  });

  it("US-H12.5/AC1: an org admin sets and removes the site's domain; an owner who isn't one has no field for it", async () => {
    const user = userEvent.setup();
    const { unmount } = open("/w/w/settings");
    await screen.findByLabelText("Site slug");
    expect(screen.queryByLabelText("Domain")).toBeNull();
    unmount();

    orgAdmin = true;
    open("/w/w/settings");
    await user.type(await screen.findByLabelText("Domain"), "docs.example.com");
    await user.click(screen.getByRole("button", { name: "Save domain" }));
    expect(await screen.findByRole("link", { name: "https://docs.example.com" })).toBeInTheDocument();
    expect(calls).toContainEqual({ method: "PUT", path: "/api/workspaces/w/site/domain", body: { domain: "docs.example.com" } });
    await user.click(screen.getByRole("button", { name: "Remove domain" }));
    expect(await screen.findByRole("link", { name: "https://docs.test/w" })).toBeInTheDocument();
    expect(calls).toContainEqual({ method: "PUT", path: "/api/workspaces/w/site/domain", body: { domain: null } });
  });

  it("US-H5.6/AC3: SCR-PUBLISH-HISTORY lists the changes; a deleted group and an offboarded user still read", async () => {
    const user = userEvent.setup();
    open("/w/w/settings");
    const table = await screen.findByRole("table", { name: "Publish history" });
    expect(table).toHaveTextContent("Ann (offboarded)");
    expect(table).toHaveTextContent("Folder start");
    expect(table).toHaveTextContent("No own setting");
    expect(table).toHaveTextContent("Groups: deleted group, Support");
    expect(table).toHaveTextContent("Page start/quick");
    expect(table).toHaveTextContent("quick (default)");
    expect(table).toHaveTextContent("quickstart");
    expect(screen.getByRole("button", { name: "Newer" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Older" }));
    expect(await screen.findByText("unknown user")).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Publish history" })).toHaveTextContent("Public site");
    expect(screen.getByRole("button", { name: "Older" })).toBeDisabled();
    expect(historyPages).toEqual(["1", "2"]);
  });

  it("US-H5.6/AC3: an editor or a viewer gets no publish history", async () => {
    role = "editor";
    open("/w/w/settings");
    expect(await screen.findByText("Only owners of this workspace can change its settings.")).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "Publish history" })).toBeNull();
    expect(historyPages).toEqual([]);
  });

  it("AC5: SCR-WORKSPACE-LIST links the settings for owners only", async () => {
    open("/");
    expect(await screen.findByRole("link", { name: "Settings of w" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Settings of other" })).toBeNull();
  });
});
