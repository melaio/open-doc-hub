// US-H11.7 — SCR-ACCOUNT-FORGES through the app's routes, against a mocked hub (fetch): the forges to connect or the missing
// variables (AC1; API-FORGE-LIST), the connected account and the page to come back to (AC2; API-FORGE-CONNECT), a
// disconnected account with its reason (AC4), and Disconnect (AC5; API-FORGE-DISCONNECT).
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";

interface Account { login: string; name: string; avatarUrl: string; disconnected: string | null }
interface Forge { kind: "github" | "gitlab"; host: string; account: Account | null }

const OCTO: Account = { login: "octo", name: "Octo Cat", avatarUrl: "https://img.example.test/octo.png", disconnected: null };
const VARS = ["HUB_GITHUB_CLIENT_ID", "HUB_GITHUB_CLIENT_SECRET", "HUB_GITLAB_CLIENT_ID", "HUB_GITLAB_CLIENT_SECRET"];
const PULL = "/w/w/specs/r1/pulls/12?tab=diff";

let admin: boolean;
let forges: Forge[];
let missing: { kind: string; vars: string[] }[];
let calls: string[];

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function hub(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const { pathname } = new URL(String(input), "http://hub.test");
  const method = init?.method ?? "GET";
  calls.push(`${method} ${pathname}`);
  if (method === "DELETE" && pathname.startsWith("/api/forge/")) {
    forges = forges.map((f) => (pathname === `/api/forge/${f.kind}` ? { ...f, account: null } : f));
    return new Response(null, { status: 204 });
  }
  const answers: Record<string, unknown> = {
    "/api/auth/me": { user: { id: "u1", email: "me@hub.test", name: "Me", admin, disabled: false, createdAt: "" }, csrfToken: "csrf-1" },
    "/api/workspaces": { workspaces: [{ name: "w", createdAt: "", role: "viewer" }] },
    "/api/notifications": { unread: 0, notifications: [] },
    "/api/forge": { forges, missing },
  };
  return pathname in answers ? reply(200, answers[pathname]) : reply(404, { error: `no mock for ${pathname}` });
}

const open = (query = "") => render(<MemoryRouter initialEntries={[`/account/forges${query}`]}><App /></MemoryRouter>);
const card = (name: string) => screen.findByRole("region", { name });
/** Where a Connect link goes, and the page it comes back to. */
function target(link: HTMLElement): { path: string; next: string } {
  const url = new URL(link.getAttribute("href") ?? "", "http://hub.test");
  return { path: url.pathname, next: url.searchParams.get("next") ?? "/account/forges" };
}

beforeEach(() => {
  admin = false;
  forges = [{ kind: "github", host: "github.com", account: null }];
  missing = [];
  calls = [];
  vi.stubGlobal("fetch", vi.fn(hub));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("US-H11.7/AC1 SCR-ACCOUNT-FORGES: the forges to connect", () => {
  it("offers only the configured forge, and says what access it asks for before connecting", async () => {
    open();
    const github = await card("GitHub");
    expect(document.querySelector('[data-screen-id="SCR-ACCOUNT-FORGES"]')).not.toBeNull();
    expect(target(within(github).getByRole("link", { name: "Connect GitHub" })).path).toBe("/api/forge/github/connect");
    expect(github).toHaveTextContent("github.com");
    expect(within(github).getByText("repo")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "GitLab" })).toBeNull();
  });

  it("offers both, each at its own address and with its own scope", async () => {
    forges = [{ kind: "github", host: "ghe.acme.test", account: null }, { kind: "gitlab", host: "git.acme.test", account: null }];
    open();
    expect(await card("GitHub")).toHaveTextContent("ghe.acme.test");
    const gitlab = await card("GitLab");
    expect(gitlab).toHaveTextContent("git.acme.test");
    expect(within(gitlab).getByText("api")).toBeInTheDocument();
    expect(target(within(gitlab).getByRole("link", { name: "Connect GitLab" })).path).toBe("/api/forge/gitlab/connect");
  });

  it("with none, names the missing variables to an org admin", async () => {
    admin = true;
    forges = [];
    missing = [{ kind: "github", vars: VARS.slice(0, 2) }, { kind: "gitlab", vars: VARS.slice(2) }];
    open();
    for (const name of VARS) expect(await screen.findByText(name)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^connect/i })).toBeNull();
  });

  it("with none, sends a member to an org admin", async () => {
    forges = [];
    open();
    expect(await screen.findByText(/ask an org admin/i)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("HUB_");
  });
});

describe("US-H11.7/AC2 SCR-ACCOUNT-FORGES: the connected account", () => {
  it("shows its name, login and avatar in place of Connect", async () => {
    forges = [{ kind: "github", host: "github.com", account: OCTO }, { kind: "gitlab", host: "gitlab.com", account: null }];
    open();
    const github = await card("GitHub");
    expect(github).toHaveTextContent("Octo Cat");
    expect(github).toHaveTextContent("octo");
    expect(github.querySelector("img")).toHaveAttribute("src", OCTO.avatarUrl);
    expect(within(github).queryByRole("link", { name: /connect/i })).toBeNull();
    expect(within(await card("GitLab")).getByRole("link", { name: "Connect GitLab" })).toBeInTheDocument();
  });

  it("Connect comes back to the page the member started from, or to this screen", async () => {
    const from = open(`?next=${encodeURIComponent(PULL)}`);
    expect(target(await screen.findByRole("link", { name: "Connect GitHub" })).next).toBe(PULL);
    from.unmount();
    open();
    expect(target(await screen.findByRole("link", { name: "Connect GitHub" })).next).toBe("/account/forges");
  });

  it.each(["denied", "failed", "state"])("says that connecting didn't work (%s), and still offers it for the same page", async (error) => {
    open(`?error=${error}&forge=github&next=${encodeURIComponent(PULL)}`);
    expect(await screen.findByRole("alert")).toHaveTextContent("GitHub");
    expect(target(await screen.findByRole("link", { name: "Connect GitHub" })).next).toBe(PULL);
  });
});

describe("US-H11.7/AC4 SCR-ACCOUNT-FORGES: a disconnected account", () => {
  it("shows the reason and offers to connect again, and the member stays signed in", async () => {
    const reason = "GitHub no longer accepts the hub's access to this account";
    forges = [{ kind: "github", host: "github.com", account: { ...OCTO, disconnected: reason } }];
    open();
    const github = await card("GitHub");
    expect(github).toHaveTextContent("Octo Cat");
    expect(github).toHaveTextContent(/disconnected/i);
    expect(github).toHaveTextContent(reason);
    expect(target(within(github).getByRole("link", { name: /connect GitHub$/i })).path).toBe("/api/forge/github/connect");
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
  });
});

describe("US-H11.7/AC5 SCR-ACCOUNT-FORGES: Disconnect", () => {
  it("asks first, then disconnects the account and offers Connect again", async () => {
    const user = userEvent.setup();
    vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    forges = [{ kind: "github", host: "github.com", account: OCTO }];
    open();
    const disconnect = await screen.findByRole("button", { name: "Disconnect GitHub" });
    await user.click(disconnect);
    expect(calls).not.toContain("DELETE /api/forge/github");
    await user.click(disconnect);
    await waitFor(() => expect(calls).toContain("DELETE /api/forge/github"));
    expect(await screen.findByRole("link", { name: "Connect GitHub" })).toBeInTheDocument();
  });
});
