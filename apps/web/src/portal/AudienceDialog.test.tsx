// US-H5.2/AC5 — SCR-AUDIENCE-DIALOG against a mocked hub (fetch): where an inherited audience comes from, Public
// disabled with the reason while public docs are off, the group picker and Save, read-only below the publish role; and
// the guide tree's audience marks and a folder's ⋯ menu. US-H12.3/AC5: the audience of all guides, from SCR-MANAGE-CONTENT.
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContentScreen } from "../manage/ContentScreen";
import type { GuideNode } from "./api";
import { AudienceDialog } from "./AudienceDialog";
import { SideTree } from "./SideTree";
import type { ApiInfo, RefNode } from "./apiref/api";
import { ApiSide } from "./apiref/ApiSide";

let canSet: boolean;
let calls: { method: string; url: string; body?: unknown }[];
/** US-H5.5: what the view adds (public docs on, a slug, a URL). */
let extra: Record<string, unknown>;

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const VIEW = () => ({
  target: { type: "page", path: "start/intro" }, own: null, effective: { audience: "public", groups: [] },
  from: { type: "folder", path: "start" }, publicDocs: false, canSet, ...extra,
});

async function hub(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const url = new URL(String(input), "http://hub.test");
  const method = init.method ?? "GET";
  const body = typeof init.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
  calls.push({ method, url: `${url.pathname}${url.search}`, body });
  if (url.pathname === "/api/groups") return reply(200, { groups: [{ id: "g1", name: "Partners" }, { id: "g2", name: "Support" }] });
  if (url.pathname === "/api/workspaces/w/audience" && method === "GET") return reply(200, VIEW());
  if (url.pathname === "/api/workspaces") return reply(200, { workspaces: [{ name: "w", createdAt: "", role: "owner" }] });
  if (url.pathname === "/api/workspaces/w/endpoints") return reply(200, { endpoints: [] });
  if (url.pathname === "/api/workspaces/w/guides" && method === "GET") return reply(200, { tree: [{ kind: "page", path: "top", title: "Top" }], audiences: {} });
  if (url.pathname === "/api/workspaces/w/audience" && method === "PUT") {
    return reply(200, { ...VIEW(), own: { audience: "groups", groups: [{ id: "g1", name: "Partners" }] }, canSet: true });
  }
  if (url.pathname === "/api/workspaces/w/slug" && method === "PUT") {
    return reply(200, { target: { type: "page", path: "start/intro" }, slug: { slug: "welcome", own: true }, url: "https://docs.test/w/start/welcome" });
  }
  return reply(404, { error: `no mock for ${method} ${url.pathname}` });
}

beforeEach(() => {
  canSet = true;
  calls = [];
  extra = {};
  vi.stubGlobal("fetch", vi.fn(hub));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("US-H5.2 SCR-AUDIENCE-DIALOG", () => {
  it("AC5: shows where the inherited audience comes from, disables Public with the reason, and saves a groups audience", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onSaved = vi.fn();
    const { container } = render(<AudienceDialog ws="w" target={{ page: "start/intro" }} title="Intro" onClose={onClose} onSaved={onSaved} />);
    expect(await screen.findByText(/inherited from folder start/)).toBeInTheDocument();
    expect(container.querySelector('[data-screen-id="SCR-AUDIENCE-DIALOG"]')).not.toBeNull();
    expect(calls[0]).toMatchObject({ method: "GET", url: "/api/workspaces/w/audience?page=start%2Fintro" });
    expect(screen.getByLabelText("Inherit from the parent")).toBeChecked();
    expect(screen.getByLabelText(/Public/)).toBeDisabled();
    expect(screen.getByText(/HUB_PUBLIC_DOCS=on/)).toBeInTheDocument();

    await user.click(screen.getByLabelText("Members and these groups"));
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    await user.click(within(screen.getByRole("group", { name: "Groups" })).getByLabelText("Partners"));
    await user.click(save);
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(calls).toContainEqual({ method: "PUT", url: "/api/workspaces/w/audience", body: { page: "start/intro", audience: "groups", groups: ["g1"] } });
    expect(onSaved).toHaveBeenCalled();
  });

  it("US-H5.5/AC5: a public page shows its URL with Copy, and a slug field that sets its slug", async () => {
    extra = { publicDocs: true, slug: { slug: "intro", own: false }, url: "https://docs.test/w/start/intro" };
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText");
    render(<AudienceDialog ws="w" target={{ page: "start/intro" }} title="Intro" onClose={() => undefined} />);
    expect(await screen.findByRole("link", { name: "https://docs.test/w/start/intro" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith("https://docs.test/w/start/intro");
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();

    const field = screen.getByLabelText("Slug");
    expect(field).toHaveAttribute("placeholder", "intro");
    expect(screen.getByRole("button", { name: "Save slug" })).toBeDisabled();
    await user.type(field, "welcome");
    await user.click(screen.getByRole("button", { name: "Save slug" }));
    await vi.waitFor(() => expect(calls).toContainEqual({ method: "PUT", url: "/api/workspaces/w/slug", body: { page: "start/intro", slug: "welcome" } }));
  });

  it("US-H5.5/AC5: an endpoint has no slug field", async () => {
    extra = { publicDocs: true, slug: null, url: "https://docs.test/w/api/api/GET/invoices" };
    render(<AudienceDialog ws="w" target={{ api: "api", endpoint: "GET /invoices" }} title="List invoices" onClose={() => undefined} />);
    expect(await screen.findByRole("link", { name: "https://docs.test/w/api/api/GET/invoices" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Slug")).toBeNull();
  });

  it("AC5: is read-only for a caller below the publish role", async () => {
    canSet = false;
    render(<AudienceDialog ws="w" target={{ api: "api", endpoint: "GET /invoices" }} title="List invoices" onClose={() => undefined} />);
    expect(await screen.findByText(/publishing role/)).toBeInTheDocument();
    expect(screen.getByLabelText("Members of the workspace")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
    expect(calls[0]!.url).toBe("/api/workspaces/w/audience?api=api&endpoint=GET+%2Finvoices");
  });

  it("AC5: the guide tree marks items whose audience is not members, and a folder's ⋯ menu opens Who can read…", async () => {
    const user = userEvent.setup();
    const tree: GuideNode[] = [
      { kind: "group", path: "start", title: "Start", children: [{ kind: "page", path: "start/intro", title: "Intro" }, { kind: "page", path: "start/secret", title: "Secret" }] },
      { kind: "page", path: "top", title: "Top" },
    ];
    const open = vi.fn();
    render(
      <MemoryRouter>
        <SideTree ws="w" tree={tree} current="start/intro" marks={{ start: "public", "start/intro": "public", top: "groups" }} folderMenu={(g) => [{ label: "Who can read…", onSelect: () => open(g.path) }]} />
      </MemoryRouter>,
    );
    expect(screen.getByRole("button", { name: /^Start/ })).toHaveTextContent("Public");
    expect(screen.getByRole("link", { name: /Intro/ })).toHaveTextContent("Public");
    expect(screen.getByRole("link", { name: /Secret/ })).not.toHaveTextContent("Public");
    expect(screen.getByRole("link", { name: /Top/ })).toHaveTextContent("Groups");
    await user.click(screen.getByRole("button", { name: "More actions for Start" }));
    await user.click(screen.getByRole("menuitem", { name: "Who can read…" }));
    expect(open).toHaveBeenCalledWith("start");
  });

  it("AC5: the API sidebar marks the API, tag folders and endpoints, and their ⋯ menus open Who can read…", async () => {
    const user = userEvent.setup();
    const tree: RefNode[] = [
      { kind: "group", name: "Refunds", path: "Refunds", count: 1, children: [{ kind: "endpoint", id: "GET /status", method: "GET", path: "/status", name: "Status" }] },
    ];
    const open = vi.fn();
    render(
      <MemoryRouter>
        <ApiSide ws="w" col="api" api={{ title: "Billing" } as ApiInfo} tree={tree} current="" marks={{ api: "members", tags: { Refunds: "public" }, ops: { "GET /status": "groups" } }} onAudience={open} />
      </MemoryRouter>,
    );
    expect(screen.getByRole("button", { name: /^Refunds/ })).toHaveTextContent("Public");
    expect(screen.getByRole("link", { name: /Status/ })).toHaveTextContent("Groups");
    await user.click(screen.getByRole("button", { name: "More actions for Status" }));
    await user.click(screen.getByRole("menuitem", { name: "Who can read…" }));
    expect(open).toHaveBeenCalledWith({ api: "api", endpoint: "GET /status" }, "Status");
    await user.click(screen.getByRole("button", { name: "More actions for Refunds" }));
    await user.click(screen.getByRole("menuitem", { name: "Who can read…" }));
    expect(open).toHaveBeenLastCalledWith({ api: "api", tag: "Refunds" }, "Refunds");
    await user.click(screen.getByRole("button", { name: "More actions for Billing" }));
    await user.click(screen.getByRole("menuitem", { name: "Who can read…" }));
    expect(open).toHaveBeenLastCalledWith({ api: "api" }, "Billing");
  });
});

describe("US-H12.3 the audience of all guides", () => {
  /** API-AUDIENCE-GET for { guides: "all" }, not set yet, with `pages` pages that follow it. */
  const allGuides = (pages: number) => ({
    target: { type: "guides" }, own: null, effective: { audience: "members", groups: [] }, from: null, publicDocs: true, slug: null, url: null, pages,
  });

  it("AC5: choosing Public says how many pages become public before it is saved", async () => {
    extra = allGuides(3);
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<AudienceDialog ws="w" target={{ guides: "all" }} title="all guides" onClose={onClose} />);
    await user.click(await screen.findByLabelText("Members of the workspace"));
    expect(calls[0]).toMatchObject({ method: "GET", url: "/api/workspaces/w/audience?guides=all" });
    expect(screen.queryByText(/become public/)).toBeNull();
    expect(screen.queryByLabelText("Slug")).toBeNull();

    await user.click(screen.getByLabelText(/^Public/));
    expect(screen.getByText(/3 pages become public/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
    await user.click(screen.getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(calls).toContainEqual({ method: "PUT", url: "/api/workspaces/w/audience", body: { guides: "all", audience: "public" } });
  });

  it("AC5: one page is counted as one", async () => {
    extra = allGuides(1);
    const user = userEvent.setup();
    render(<AudienceDialog ws="w" target={{ guides: "all" }} title="all guides" onClose={() => undefined} />);
    await user.click(await screen.findByLabelText(/^Public/));
    expect(screen.getByText(/1 page becomes public/)).toBeInTheDocument();
  });

  it("AC5: SCR-MANAGE-CONTENT opens the dialog for all guides, and shows the tree's new marks once it is saved", async () => {
    extra = allGuides(3);
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/w/w/manage/content"]}>
        <Routes><Route path="/w/:ws/manage/content/*" element={<ContentScreen />} /></Routes>
      </MemoryRouter>,
    );
    await screen.findByRole("link", { name: "Top" });
    await user.click(await screen.findByRole("button", { name: /who can read/i }));
    const dialog = within(await screen.findByRole("dialog", { name: "Who can read all guides" }));
    await user.click(await dialog.findByLabelText(/^Public/));
    expect(dialog.getByText(/3 pages become public/)).toBeInTheDocument();
    const trees = () => calls.filter((c) => c.method === "GET" && c.url === "/api/workspaces/w/guides").length;
    const before = trees();
    await user.click(dialog.getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls).toContainEqual({ method: "PUT", url: "/api/workspaces/w/audience", body: { guides: "all", audience: "public" } });
    await vi.waitFor(() => expect(trees()).toBeGreaterThan(before));
  });
});
