// US-H7.6/AC6 — SCR-MANAGE-SOURCES with a git repository attached, against a mocked hub (fetch): the webhook's URL and
// secret to copy (owners only, API-SOURCE-WEBHOOK-GET), the Pull now button (editors and owners, API-SOURCE-PULL), a failed
// pull's error (AC5) and the last 20 sync events (API-SOURCE-EVENTS). US-H12.4/AC1: "Read only in the hub" (API-SOURCE-SET).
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

let role: Access;
let asked: string[];
let source: GitSource | null;
/** API-SOURCE-SET: the bodies sent, and an error it answers instead of storing them. */
let sets: Partial<GitSource>[];
let refusal: string | undefined;
let events: SyncEvent[];
let pullAnswer: { status: number; body: unknown };

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const sourceOf = (patch: Partial<GitSource> = {}): GitSource => ({
  url: "https://git.example.test/acme/docs.git", branch: "main", folder: "docs", credential: "none", publicKey: null,
  lastPullAt: "2026-12-19T10:00:00.000Z", lastPushAt: null, head: HEAD, lastError: null, attachedAt: "2026-12-19T09:00:00.000Z", attachedBy: "u1",
  readOnly: false,
  ...patch,
});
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
    "/api/workspaces/w/source/events": { events },
    "/api/trash": { items: [] },
    "/api/notifications": { unread: 0, notifications: [] },
  };
  return pathname in answers ? reply(200, answers[pathname]) : reply(404, { error: `no mock for ${pathname}` });
}

const open = () => render(<MemoryRouter initialEntries={["/w/w/manage/sources"]}><App /></MemoryRouter>);
const repoSection = () => screen.findByRole("region", { name: "Git repository" });
const eventRows = async () => within(await screen.findByRole("table", { name: "Sync events" })).getAllByRole("row").slice(1);
const cells = (row: HTMLElement) => within(row).getAllByRole("cell").map((c) => c.textContent);

beforeEach(() => {
  role = "owner";
  asked = [];
  source = sourceOf();
  sets = [];
  refusal = undefined;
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
