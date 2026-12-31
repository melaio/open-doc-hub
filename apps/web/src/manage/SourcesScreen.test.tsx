// US-H7.6/AC6 — SCR-MANAGE-SOURCES with a git repository attached, against a mocked hub (fetch): the webhook's URL and
// secret to copy (owners only, API-SOURCE-WEBHOOK-GET), the Pull now button (editors and owners, API-SOURCE-PULL), a failed
// pull's error (AC5) and the last 20 sync events (API-SOURCE-EVENTS). H14.7 (UC-002/AC13): every repository of the
// workspace in a table (API-SOURCE-LIST), the failing one marked. H14.8 (UC-002/AC3): a pasted list (API-SOURCE-SET-MANY).
// US-H12.4/AC1: "Read only in the hub" (API-SOURCE-SET).
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Access, GitSource, SyncEvent } from "../api";
import { App } from "../App";

const SECRET = "5ec2e7".repeat(10) + "abcd";
const HEAD = "0123456789abcdef0123456789abcdef01234567";
const NEW_HEAD = "fedcba9876543210fedcba9876543210fedcba98";
const HOOK_PATH = "/api/workspaces/w/source/webhook";
const KINDS = ["schedule", "webhook", "manual", "attach"] as const;

/** One source of API-SOURCE-LIST. */
type Listed = GitSource & { id: string; mount: string; onDetach: "keep" | "trash" };

let role: Access;
let asked: string[];
/** The body of the last API-SOURCE-SET-MANY, and its answer. */
let sent: unknown;
let many: { url: string; mount?: string; error?: string }[];
/** The repository at the root. */
let source: GitSource | null;
/** What API-SOURCE-LIST answers; by default only the root's. */
let listed: Listed[] | undefined;
/** API-SOURCE-SET: the bodies sent, and an error it answers instead of storing them. */
let sets: Partial<GitSource>[];
let refusal: string | undefined;
/** API-SOURCE-SET at a folder: the bodies sent; API-SOURCE-DELETE: the queries sent. */
let folderSets: Record<string, unknown>[];
let deleted: string[];
let events: SyncEvent[];
let pullAnswer: { status: number; body: unknown };

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const sourceOf = (patch: Partial<GitSource> = {}): GitSource => ({
  url: "https://git.example.test/acme/docs.git", branch: "main", folder: "docs", credential: "none", publicKey: null,
  lastPullAt: "2026-12-19T10:00:00.000Z", lastPushAt: null, head: HEAD, lastError: null, attachedAt: "2026-12-19T09:00:00.000Z", attachedBy: "u1",
  readOnly: false,
  ...patch,
});
const listedAt = (mount: string, patch: Partial<GitSource> = {}): Listed => ({ ...sourceOf(patch), id: mount ? `id-${mount.replaceAll("/", "-")}` : "id-root", mount, onDetach: "keep" });
/** 20 events, newest first; the second one failed. */
const twenty = (): SyncEvent[] => Array.from({ length: 20 }, (_, i) => ({
  at: new Date(Date.UTC(2026, 11, 19, 10, 0, 0) - i * 60_000).toISOString(),
  kind: KINDS[i % 4]!,
  result: i === 1 ? "failed" : "unchanged",
  commit: HEAD,
  error: i === 1 ? "the remote can't be reached" : null,
}));

async function hub(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const { pathname } = new URL(String(input), "http://hub.test");
  const method = init?.method ?? "GET";
  asked.push(`${method} ${pathname}`);
  if (method === "POST" && pathname === "/api/workspaces/w/source/pull") return reply(pullAnswer.status, pullAnswer.body);
  if (method === "POST" && pathname === "/api/workspaces/w/sources/many") {
    sent = JSON.parse(String(init?.body));
    return reply(202, { results: many });
  }
  if (method === "PUT" && pathname === "/api/workspaces/w/sources") {
    const { confirmAudience, ...body } = JSON.parse(String(init?.body)) as Partial<Listed> & { confirmAudience?: boolean };
    folderSets.push({ ...body, ...(confirmAudience ? { confirmAudience } : {}) });
    if (!confirmAudience) return reply(409, { error: "services/billing is public, so anyone will read the repository's pages", audience: "public" });
    listed = [...(listed ?? []), listedAt(body.mount!, { url: body.url })];
    return reply(200, listed.at(-1));
  }
  if (method === "POST" && pathname === "/api/workspaces/w/sources/id-services-billing/pull") return reply(pullAnswer.status, pullAnswer.body);
  if (method === "DELETE" && pathname.startsWith("/api/workspaces/w/sources/")) {
    deleted.push(new URL(String(input), "http://hub.test").search);
    listed = listed?.filter((s) => !pathname.endsWith(`/${s.id}`));
    return new Response(null, { status: 204 });
  }
  if (method === "PUT" && pathname === "/api/workspaces/w/source") {
    const body = JSON.parse(String(init?.body)) as Partial<GitSource>;
    sets.push(body);
    if (refusal) return reply(409, { error: refusal });
    source = { ...(source ?? sourceOf()), ...body };
    return reply(200, source);
  }
  if (pathname === HOOK_PATH) return role === "owner" ? reply(200, { path: HOOK_PATH, secret: SECRET }) : reply(403, { error: "owners only" });
  const answers: Record<string, unknown> = {
    "/api/auth/me": { user: { id: "u1", email: "me@hub.test", name: "Me", admin: false, disabled: false, createdAt: "" }, csrfToken: "csrf-1" },
    "/api/workspaces": { workspaces: [{ name: "w", createdAt: "", role }] },
    "/api/workspaces/w/collections": { collections: [] },
    "/api/workspaces/w/source": { source, deployKey: null },
    "/api/workspaces/w/sources": { sources: listed ?? (source ? [{ ...source, id: "id-root", mount: "", onDetach: "keep" }] : []) },
    "/api/workspaces/w/source/events": { events },
    "/api/workspaces/w/sources/id-services-billing/events": { events: events.slice(0, 2) },
    "/api/workspaces/w/sources/id-services-billing/webhook": { path: "/api/workspaces/w/sources/id-services-billing/webhook", secret: SECRET },
    "/api/trash": { items: [] },
    "/api/notifications": { unread: 0, notifications: [] },
  };
  return pathname in answers ? reply(200, answers[pathname]) : reply(404, { error: `no mock for ${pathname}` });
}

const open = () => render(<MemoryRouter initialEntries={["/w/w/manage/sources"]}><App /></MemoryRouter>);
const repoSection = () => screen.findByRole("region", { name: "Git repository" });
const eventRows = async () => within(await screen.findByRole("table", { name: "Sync events" })).getAllByRole("row").slice(1);
const cells = (row: HTMLElement) => within(row).getAllByRole("cell").map((c) => c.textContent);
const repositories = () => screen.findByRole("table", { name: "Repositories" });
/** The table's rows without its header, and the text of a row's cell under a column. */
const bodyRows = (table: HTMLElement) => within(table).queryAllByRole("row").slice(1);
const cellOf = (table: HTMLElement, row: HTMLElement, column: string) =>
  cells(row)[within(table).getAllByRole("columnheader").findIndex((h) => h.textContent === column)];

beforeEach(() => {
  role = "owner";
  asked = [];
  source = sourceOf();
  listed = undefined;
  sets = [];
  refusal = undefined;
  folderSets = [];
  deleted = [];
  events = twenty();
  pullAnswer = { status: 200, body: { result: "unchanged", head: HEAD, changed: [], source } };
  vi.stubGlobal("fetch", vi.fn(hub));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("US-H7.6/AC6 SCR-MANAGE-SOURCES", () => {
  it("an owner sees the webhook URL and its secret, and copies each", async () => {
    const user = userEvent.setup();
    open();
    const hook = await screen.findByRole("region", { name: "Webhook" });
    const url = `${window.location.origin}${HOOK_PATH}`;
    expect(within(hook).getByText(url)).toBeInTheDocument();
    expect(within(hook).queryByText(SECRET)).toBeNull();
    await user.click(within(hook).getByRole("button", { name: "Copy URL" }));
    expect(await navigator.clipboard.readText()).toBe(url);
    await user.click(within(hook).getByRole("button", { name: "Show secret" }));
    expect(within(hook).getByText(SECRET)).toBeInTheDocument();
    await user.click(within(hook).getByRole("button", { name: "Copy secret" }));
    expect(await navigator.clipboard.readText()).toBe(SECRET);
    expect(within(await repoSection()).getByRole("button", { name: "Pull now" })).toBeInTheDocument();
  });

  it("an editor has Pull now but no webhook; a viewer has neither; neither asks for the secret", async () => {
    role = "editor";
    const first = open();
    const section = await repoSection();
    expect(await within(section).findByRole("button", { name: "Pull now" })).toBeInTheDocument();
    expect(await eventRows()).toHaveLength(20);
    expect(screen.queryByRole("region", { name: "Webhook" })).toBeNull();
    first.unmount();

    role = "viewer";
    open();
    const read = await repoSection();
    expect(await within(read).findByText(/Read-only: only owners/)).toBeInTheDocument();
    expect(await eventRows()).toHaveLength(20);
    expect(within(read).queryByRole("button", { name: "Pull now" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Webhook" })).toBeNull();
    expect(asked).not.toContain(`GET ${HOOK_PATH}`);
  });

  it("shows the last 20 sync events, newest first, with time, kind, commit and result", async () => {
    open();
    const rows = await eventRows();
    expect(rows).toHaveLength(20);
    expect(cells(rows[0]!)).toEqual([new Date(events[0]!.at).toLocaleString(), "Schedule", HEAD.slice(0, 12), "Unchanged"]);
    expect(cells(rows[1]!)).toEqual([new Date(events[1]!.at).toLocaleString(), "Webhook", HEAD.slice(0, 12), "Failed: the remote can't be reached"]);
    expect(cells(rows[3]!)[1]).toBe("Attach");
  });

  it("Pull now pulls, then shows the new head and its event", async () => {
    const user = userEvent.setup();
    open();
    const button = await within(await repoSection()).findByRole("button", { name: "Pull now" });
    const pulled = sourceOf({ head: NEW_HEAD, lastPullAt: "2026-12-19T11:00:00.000Z" });
    pullAnswer = { status: 200, body: { result: "updated", head: NEW_HEAD, changed: ["a", "b"], source: pulled } };
    source = pulled;
    events = [{ at: "2026-12-19T11:00:00.000Z", kind: "manual", result: "updated", commit: NEW_HEAD, error: null }, ...events.slice(0, 19)];
    await user.click(button);
    expect(asked).toContain("POST /api/workspaces/w/source/pull");
    expect(await screen.findByText(`Pulled ${NEW_HEAD.slice(0, 12)}: 2 page(s) changed.`)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText("Attached repository")).toHaveTextContent(NEW_HEAD.slice(0, 12)));
    await waitFor(async () => expect(cells((await eventRows())[0]!)).toEqual([new Date("2026-12-19T11:00:00.000Z").toLocaleString(), "Pull now", NEW_HEAD.slice(0, 12), "Updated"]));
  });

  it("a failed pull shows its error and the source's last error (AC5)", async () => {
    const user = userEvent.setup();
    open();
    const section = await repoSection();
    const button = await within(section).findByRole("button", { name: "Pull now" });
    const error = "main can't be rebased on the remote's commits, nothing was changed: CONFLICT in a.md";
    pullAnswer = { status: 409, body: { error } };
    source = sourceOf({ lastError: error });
    events = [{ at: "2026-12-19T11:00:00.000Z", kind: "manual", result: "failed", commit: HEAD, error }, ...events.slice(0, 19)];
    await user.click(button);
    expect(await within(section).findByRole("alert")).toHaveTextContent(error);
    await waitFor(() => expect(screen.getByLabelText("Attached repository")).toHaveTextContent(`Last error${error}`));
    await waitFor(async () => expect(cells((await eventRows())[0]!)[3]).toBe(`Failed: ${error}`));
  });
});

describe("H14.7 SCR-MANAGE-SOURCES with several repositories", () => {
  const BILLING = "https://git.example.test/acme/billing.git";
  const SEARCH = "https://git.example.test/acme/search.git";
  const ERROR = "the remote can't be reached";

  it("UC-002/AC13 a member sees a row per repository with its folder, address, last pull and last error, and the failing one stands out", async () => {
    role = "viewer";
    const root = listedAt("");
    const billing = listedAt("services/billing", { url: BILLING, lastPullAt: "2026-12-18T08:30:00.000Z", lastError: ERROR });
    const search = listedAt("services/search", { url: SEARCH, lastPullAt: null });
    listed = [root, billing, search];
    open();
    const table = await repositories();
    const rows = bodyRows(table);
    expect(rows).toHaveLength(3);
    const column = (name: string) => rows.map((r) => cellOf(table, r, name));
    expect(column("Folder")).toEqual(["the root", "services/billing", "services/search"]);
    expect(column("Repository")).toEqual([root.url, BILLING, SEARCH]);
    expect(column("Last pull")).toEqual([new Date(root.lastPullAt!).toLocaleString(), new Date(billing.lastPullAt!).toLocaleString(), "never"]);
    expect(cellOf(table, rows[0]!, "Last error")).toBe("none");
    expect(cellOf(table, rows[1]!, "Last error")).toContain(ERROR);
    expect(cellOf(table, rows[2]!, "Last error")).toBe("none");
    // It stands out in words, not only by a colour, and it is the only one that does.
    expect(rows.map((r) => within(r).queryAllByText("Failing").length)).toEqual([0, 1, 0]);
  });

  it("UC-002/AC13 with none at the root, the repositories in folders are listed too", async () => {
    role = "viewer";
    source = null;
    listed = [listedAt("services/billing", { url: BILLING, lastError: ERROR }), listedAt("services/search", { url: SEARCH })];
    open();
    const table = await repositories();
    const rows = bodyRows(table);
    expect(rows.map((r) => cellOf(table, r, "Folder"))).toEqual(["services/billing", "services/search"]);
    expect(rows.map((r) => within(r).queryAllByText("Failing").length)).toEqual([1, 0]);
    expect(screen.queryByText("No git repository is attached to this workspace.")).toBeNull();
  });
});


describe("H14 SCR-MANAGE-SOURCES, a repository at a folder", () => {
  const BILLING = "https://git.example.test/acme/billing.git";

  it("UC-002/AC1, AC9 with one at the root, an owner attaches another at a folder once they confirm who reads it", async () => {
    const user = userEvent.setup();
    listed = [listedAt("")];
    open();
    await user.click(await screen.findByRole("button", { name: "Attach a repository at a folder" }));
    const form = screen.getByRole("form", { name: "Attach a git repository" });
    await user.type(within(form).getByLabelText("Repository URL"), BILLING);
    expect(within(form).getByRole("button", { name: "Attach repository" })).toBeDisabled();
    await user.type(within(form).getByLabelText("Shown at"), "services/billing/");
    await user.click(within(form).getByRole("button", { name: "Attach repository" }));
    const ask = await within(form).findByRole("alertdialog");
    expect(ask).toHaveTextContent("anyone will read the repository's pages");
    await user.click(within(ask).getByRole("button", { name: "Attach anyway" }));
    await waitFor(async () => expect(bodyRows(await repositories())).toHaveLength(2));
    const body = { url: BILLING, credential: "none", mount: "services/billing" };
    expect(folderSets).toEqual([body, { ...body, confirmAudience: true }]);
    expect(sets).toEqual([]);
    expect(screen.queryByRole("form", { name: "Attach a git repository" })).toBeNull();
  });

  it("UC-002/AC5 its details pull it and detach it, saying first that its pages go to the trash", async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    listed = [listedAt(""), { ...listedAt("services/billing", { url: BILLING }), onDetach: "trash" }];
    open();
    await user.click(await screen.findByRole("button", { name: "Details of services/billing" }));
    const details = await screen.findByRole("region", { name: "Repository at services/billing" });
    expect(await within(details).findByText(`${window.location.origin}/api/workspaces/w/sources/id-services-billing/webhook`)).toBeInTheDocument();
    await user.click(within(details).getByRole("button", { name: "Pull now" }));
    expect(await within(details).findByText(`Already up to date at ${HEAD.slice(0, 12)}.`)).toBeInTheDocument();
    expect(asked).toContain("POST /api/workspaces/w/sources/id-services-billing/pull");
    await user.click(within(details).getByRole("button", { name: "Detach repository" }));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("The pages at services/billing go to the trash"));
    expect(deleted).toEqual(["?confirm=true"]);
    await waitFor(() => expect(screen.queryByRole("region", { name: "Repository at services/billing" })).toBeNull());
    confirm.mockRestore();
  });
});

describe("H14.8 SCR-MANAGE-SOURCES, a list of repositories", () => {
  const url = (name: string) => `https://git.example.test/acme/${name}.git`;

  it("UC-002/AC3 an owner pastes a list with a shared token and sees for each one where it goes or why it is refused", async () => {
    const user = userEvent.setup();
    source = null;
    listed = [];
    many = [{ url: url("billing"), mount: "services/billing" }, { url: url("wrong"), error: "git: repository not found" }];
    open();
    const form = await screen.findByRole("form", { name: "Attach a list of repositories" });
    await user.type(within(form).getByLabelText(/^Addresses/), `${url("billing")}\n${url("wrong")}\n`);
    await user.type(within(form).getByLabelText("Parent folder"), "services");
    await user.type(within(form).getByLabelText("Shared token"), "glpat-1");
    await user.click(within(form).getByRole("button", { name: "Attach the list" }));
    const items = within(await within(form).findByRole("list", { name: "Results" })).getAllByRole("listitem").map((i) => i.textContent);
    expect(items).toEqual([expect.stringContaining("services/billing"), expect.stringContaining("git: repository not found")]);
    expect(sent).toEqual({ parent: "services", token: "glpat-1", urls: [url("billing"), url("wrong")] });
    listed = [listedAt("services/billing", { url: url("billing") })];
    await user.click(within(form).getByRole("button", { name: "Refresh the repositories" }));
    expect(bodyRows(await repositories())).toHaveLength(1);
  });

  it("UC-002/1a an owner removes a repository whose clone failed; a viewer has neither that nor the form", async () => {
    const user = userEvent.setup();
    const failed = listedAt("services/big", { url: url("big"), lastPullAt: null, lastError: "over HUB_GIT_MAX_MB", attachedAt: null });
    listed = [listedAt("services/billing", { lastError: "can't be reached" }), failed];
    role = "viewer";
    const first = open();
    await repositories();
    expect(await screen.findByText(/Read-only: only owners/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
    expect(screen.queryByRole("form", { name: "Attach a list of repositories" })).toBeNull();
    first.unmount();

    role = "owner";
    open();
    await user.click(await screen.findByRole("button", { name: "Remove services/big" }));
    expect(asked).toContain(`DELETE /api/workspaces/w/sources/${failed.id}`);
    await waitFor(async () => expect(bodyRows(await repositories())).toHaveLength(1));
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
  });
});

describe("US-H12.4/AC1 SCR-MANAGE-SOURCES: read only in the hub", () => {
  const box = () => screen.findByRole("checkbox", { name: "Read only in the hub" });

  it("an owner chooses it when attaching a repository", async () => {
    const user = userEvent.setup();
    source = null;
    open();
    expect(await box()).not.toBeChecked();
    await user.type(screen.getByLabelText("Repository URL"), "https://git.example.test/acme/docs.git");
    await user.click(await box());
    await user.click(screen.getByRole("button", { name: "Attach repository" }));
    expect(await screen.findByLabelText("Attached repository")).toHaveTextContent("in the repository only");
    expect(sets).toEqual([{ url: "https://git.example.test/acme/docs.git", credential: "none", readOnly: true }]);
    expect(await box()).toBeChecked();
  });

  it("an owner changes it later, and a refusal shows why; an editor sees it but can't change it", async () => {
    const user = userEvent.setup();
    refusal = "the hub has 2 commits that aren't pushed to the repository yet";
    const first = open();
    await user.click(await box());
    expect(await within(await repoSection()).findByRole("alert")).toHaveTextContent(refusal);
    expect(await box()).not.toBeChecked();
    refusal = undefined;
    await user.click(await box());
    await waitFor(async () => expect(await box()).toBeChecked());
    expect(sets).toEqual([{ readOnly: true }, { readOnly: true }]);
    first.unmount();

    role = "editor";
    open();
    expect(await screen.findByLabelText("Attached repository")).toHaveTextContent("in the repository only");
    expect(screen.queryByRole("checkbox", { name: "Read only in the hub" })).toBeNull();
  });
});
