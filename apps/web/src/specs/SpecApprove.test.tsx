// US-H11.8 — Approve on SCR-SPEC-PULL through the app's routes, against a mocked hub (fetch): the confirmation with the specs
// to approve (AC2), a pull request that changed (AC4), an approval the forge refuses (AC5), the disabled button (AC6), a
// missing permission (AC7) and Connect (AC8). API-SPECPULL-APPROVE, API-SPECPULL-GET, API-FORGE-LIST.
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";

const BASE = "/api/workspaces/w/spec-repos";
const PAGE = "/w/w/specs/r1/pulls/12";
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const NEWER = "fedcba9876543210fedcba9876543210fedcba98";
const OCTO = { login: "octo", name: "Octo Cat", avatarUrl: "", disconnected: null as string | null };

const spec = (folder: string, id: string, title: string, status: string, change = "changed") =>
  ({ path: `specs/${folder}`, id, title, status, change, body: `# ${id} — ${title}\n\nThe words of ${id}.\n`, stories: [] });
const viewOf = (patch: Record<string, unknown> = {}) => ({
  forge: "github", url: "https://github.com/acme/specs/pull/12", number: 12, title: "Refunds", author: "bao", source: "spec/a", target: "main",
  state: "open", fork: false, commit: COMMIT, approvers: [] as string[], files: [], outside: 0,
  specs: [
    spec("A1-alpha", "A1", "Alpha", "draft"), spec("C3-gamma", "C3", "Gamma", "draft", "removed"),
    spec("E5-epsilon", "E5", "Epsilon", "draft", "added"), spec("F6-zeta", "F6", "Zeta", "approved"),
  ],
  ...patch,
});

/** What the hub answers now. */
let view: ReturnType<typeof viewOf>;
let account: typeof OCTO | null;
/** The next answers of API-SPECPULL-APPROVE, and what was sent to it. */
let answers: { status: number; body: unknown }[];
let sent: { commit: string; specs: string[] }[];

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function hub(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const { pathname, searchParams } = new URL(String(input), "http://hub.test");
  if (pathname === `${BASE}/r1/pulls/12/approve` && init?.method === "POST") {
    sent.push(JSON.parse(String(init.body)));
    const { status, body } = answers.shift() ?? { status: 500, body: { error: "one call too many" } };
    return reply(status, body);
  }
  const gets: Record<string, unknown> = {
    "/api/auth/me": { user: { id: "u1", email: "me@hub.test", name: "Me", admin: false, disabled: false, createdAt: "" }, csrfToken: "csrf-1" },
    "/api/workspaces": { workspaces: [{ name: "w", createdAt: "", role: "viewer" }] },
    "/api/notifications": { unread: 0, notifications: [] },
    "/api/forge": { forges: [{ kind: view.forge, host: `${view.forge}.com`, account }], missing: [] },
    [BASE]: { repos: [], deployKey: null },
    [`${BASE}/r1/pulls/12`]: searchParams.get("head") === "1" ? { commit: view.commit } : view,
  };
  return pathname in gets ? reply(200, gets[pathname]) : reply(404, { error: `no mock for ${pathname}` });
}

const open = () => render(<MemoryRouter initialEntries={[PAGE]}><App /></MemoryRouter>);
const approveButton = () => screen.findByRole("button", { name: "Approve" });
/** Clicks Approve: the confirmation. */
async function ask(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  const button = await approveButton();
  await waitFor(() => expect(button).toBeEnabled());
  await user.click(button);
  return screen.findByRole("dialog");
}
const confirm = async (user: ReturnType<typeof userEvent.setup>) =>
  user.click(within(await ask(user)).getByRole("button", { name: /^approve/i }));

beforeEach(() => {
  view = viewOf();
  account = { ...OCTO };
  answers = [];
  sent = [];
  vi.stubGlobal("fetch", vi.fn(hub));
});
afterEach(() => vi.unstubAllGlobals());

describe("US-H11.8/AC2 SCR-SPEC-PULL: the confirmation", () => {
  it("lists the drafts that will become approved, all selected; confirming sends them with the commit being read", async () => {
    const user = userEvent.setup();
    open();
    const dialog = await ask(user);
    // Neither the spec the pull request removes nor the one that is approved.
    const boxes = within(dialog).getAllByRole("checkbox");
    expect(boxes).toHaveLength(2);
    for (const name of [/A1.*Alpha/, /E5.*Epsilon/]) expect(within(dialog).getByRole("checkbox", { name })).toBeChecked();
    expect(sent).toEqual([]);

    answers = [{ status: 200, body: { commit: NEWER, written: true, refused: null } }];
    view = viewOf({ commit: NEWER, approvers: ["octo"] });
    await user.click(within(dialog).getByRole("button", { name: /^approve/i }));
    expect(await screen.findByText(/approved by/i)).toHaveTextContent("octo");
    expect(sent).toEqual([{ commit: COMMIT, specs: ["specs/A1-alpha", "specs/E5-epsilon"] }]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText(NEWER.slice(0, 7))).toBeInTheDocument();
  });

  it("each spec can be deselected", async () => {
    const user = userEvent.setup();
    answers = [{ status: 200, body: { commit: NEWER, written: true, refused: null } }];
    open();
    const dialog = await ask(user);
    await user.click(within(dialog).getByRole("checkbox", { name: /E5/ }));
    expect(within(dialog).getByRole("checkbox", { name: /E5/ })).not.toBeChecked();
    await user.click(within(dialog).getByRole("button", { name: /^approve/i }));
    await waitFor(() => expect(sent).toEqual([{ commit: COMMIT, specs: ["specs/A1-alpha"] }]));
  });

  it("Cancel sends nothing", async () => {
    const user = userEvent.setup();
    open();
    await user.click(within(await ask(user)).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent).toEqual([]);
  });
});

describe("US-H11.8/AC4 SCR-SPEC-PULL: the pull request changed", () => {
  it("says so and asks to reload; the text changes only with Reload", async () => {
    const user = userEvent.setup();
    open();
    answers = [{ status: 409, body: { error: "This pull request changed since you opened it.", moved: true } }];
    await confirm(user);
    expect(await screen.findByText(/pull request changed/i)).toBeInTheDocument();
    expect(screen.getByText(COMMIT.slice(0, 7))).toBeInTheDocument();
    view = viewOf({ commit: NEWER });
    await user.click(screen.getByRole("button", { name: "Reload" }));
    expect(await screen.findByText(NEWER.slice(0, 7))).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(/pull request changed/i)).toBeNull());
  });

  it("names the commit that was written all the same", async () => {
    const user = userEvent.setup();
    open();
    answers = [{ status: 409, body: { error: "This pull request changed while it was being approved.", moved: true, written: NEWER } }];
    await confirm(user);
    expect(await screen.findByText(new RegExp(NEWER.slice(0, 7)))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
  });
});

describe("US-H11.8/AC5 SCR-SPEC-PULL: the forge refuses the approval", () => {
  it("shows its reason, and Approve again asks for the approval of the commit that was written", async () => {
    const user = userEvent.setup();
    const reason = "The last person who pushed can't approve";
    open();
    answers = [{ status: 200, body: { commit: NEWER, written: true, refused: reason } }, { status: 200, body: { commit: NEWER, written: false, refused: null } }];
    const dialog = await ask(user);
    view = viewOf({ commit: NEWER, specs: [spec("A1-alpha", "A1", "Alpha", "approved")] });
    await user.click(within(dialog).getByRole("button", { name: /^approve/i }));
    expect(await screen.findByText(new RegExp(reason))).toBeInTheDocument();
    const again = await screen.findByRole("button", { name: "Approve again" });
    expect(sent).toHaveLength(1);

    view = { ...view, approvers: ["octo"] };
    await user.click(again);
    expect(await screen.findByText(/approved by/i)).toHaveTextContent("octo");
    expect(sent).toHaveLength(2);
    expect(sent[1]!.commit).toBe(NEWER);
    expect(screen.queryByText(new RegExp(reason))).toBeNull();
  });
});

describe("US-H11.8/AC6 SCR-SPEC-PULL: when Approve is disabled", () => {
  it.each([
    ["from a fork", { fork: true }, /fork/i],
    ["closed", { state: "closed" }, /closed/i],
    ["merged", { state: "merged" }, /merged/i],
    ["the member's own, on GitHub", { author: "octo" }, /own/i],
  ])("says why for a pull request that is %s", async (_, patch, reason) => {
    view = viewOf(patch);
    open();
    await waitFor(async () => expect(await approveButton()).toHaveAccessibleDescription(reason));
    expect(await approveButton()).toBeDisabled();
  });

  it("stays enabled for the member's own merge request on GitLab", async () => {
    view = viewOf({ forge: "gitlab", author: "octo" });
    open();
    await waitFor(async () => expect(await approveButton()).toBeEnabled());
  });
});

describe("US-H11.8/AC7 SCR-SPEC-PULL: a missing permission", () => {
  it("shows which one", async () => {
    const user = userEvent.setup();
    const error = "Your GitHub account octo needs Write access to acme/specs.";
    open();
    answers = [{ status: 403, body: { error } }];
    await confirm(user);
    expect(await screen.findByText(error)).toHaveAttribute("role", "alert");
    expect(screen.getByText(/not approved/i)).toBeInTheDocument();
  });
});

describe("US-H11.8/AC8 SCR-SPEC-PULL: without a connected account", () => {
  it.each([["github", "Connect GitHub"], ["gitlab", "Connect GitLab"]])("on %s the button is %s, and comes back to this pull request", async (forge, name) => {
    view = viewOf({ forge });
    account = null;
    open();
    const url = new URL((await screen.findByRole("link", { name })).getAttribute("href") ?? "", "http://hub.test");
    expect(url.pathname).toBe(`/api/forge/${forge}/connect`);
    expect(url.searchParams.get("next")).toBe(PAGE);
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("offers Connect again for an account the forge no longer takes", async () => {
    account = { ...OCTO, disconnected: "GitHub no longer accepts the hub's access to this account" };
    open();
    expect(await screen.findByRole("link", { name: "Connect GitHub" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });
});
