// US-H11.2 — SCR-MANAGE-SPECREPOS through the app's routes, against a mocked hub (fetch): an owner attaches a repository with
// no credential, a token or a deploy key and removes one (AC1; API-SPECREPO-ADD, API-SPECREPO-KEY, API-SPECREPO-REMOVE),
// every member sees the list (AC2; API-SPECREPO-LIST), and a failed fetch shows its error beside the last good one (AC4).
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Access } from "../api";
import { App } from "../App";

const BASE = "/api/workspaces/w/spec-repos";
const URL_A = "https://github.com/acme/specs.git";
const URL_B = "https://gitlab.com/acme/product.git";
const HEAD = "0123456789abcdef0123456789abcdef01234567";
const FETCHED = "2026-12-28T10:00:00.000Z";
const PUBLIC_KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAItest beepost-hub w";
const TOKEN = "ghp-secret-token";
const SECRET = "5ec2e7".repeat(10) + "abcd";

const repoOf = (id: string, url: string, patch: Record<string, unknown> = {}) => ({
  id, url, credential: "none", publicKey: null, defaultBranch: "main", head: HEAD, lastFetchAt: FETCHED, lastError: null,
  addedAt: FETCHED, addedBy: "u1", ...patch,
});

let role: Access;
let repos: ReturnType<typeof repoOf>[];
let deployKey: string | null;
let refuse: { status: number; error: string } | undefined;
let asked: { call: string; body?: unknown }[];

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function hub(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const { pathname } = new URL(String(input), "http://hub.test");
  const method = init?.method ?? "GET";
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
  asked.push({ call: `${method} ${pathname}`, body });
  if (method === "POST" && pathname === `${BASE}/key`) {
    deployKey = PUBLIC_KEY;
    return reply(200, { publicKey: PUBLIC_KEY });
  }
  if (method === "POST" && pathname === BASE) {
    if (refuse) return reply(refuse.status, { error: refuse.error });
    const added = repoOf(`r${repos.length + 1}`, body.url, { credential: body.credential, publicKey: body.credential === "ssh" ? PUBLIC_KEY : null });
    repos = [...repos, added];
    if (body.credential === "ssh") deployKey = null;
    return reply(201, added);
  }
  if (method === "DELETE" && pathname.startsWith(`${BASE}/`)) {
    repos = repos.filter((r) => pathname !== `${BASE}/${r.id}`);
    return new Response(null, { status: 204 });
  }
  const answers: Record<string, unknown> = {
    "/api/auth/me": { user: { id: "u1", email: "me@hub.test", name: "Me", admin: false, disabled: false, createdAt: "" }, csrfToken: "csrf-1" },
    "/api/workspaces": { workspaces: [{ name: "w", createdAt: "", role }] },
    "/api/workspaces/w/collections": { collections: [] },
    [BASE]: { repos, deployKey },
    // US-H11.5: each repository's branch rules (API-SPECRULE-LIST); SpecPulls.test.tsx covers them.
    [`${BASE}/r1/rules`]: { rules: [] },
    [`${BASE}/r2/rules`]: { rules: [] },
    [`${BASE}/r1/webhook`]: { path: `${BASE}/r1/webhook`, secret: SECRET },
    "/api/trash": { items: [] },
    "/api/notifications": { unread: 0, notifications: [] },
  };
  return pathname in answers ? reply(200, answers[pathname]) : reply(404, { error: `no mock for ${pathname}` });
}

const open = () => render(<MemoryRouter initialEntries={["/w/w/manage/spec-repos"]}><App /></MemoryRouter>);
const title = () => screen.findByRole("heading", { name: "Spec repositories", level: 1 });
const form = async () => within(await screen.findByRole("form", { name: "Attach a spec repository" }));
const card = (url: string) => screen.findByRole("region", { name: url });
const sent = () => asked.filter((a) => a.call === `POST ${BASE}`).map((a) => a.body);

beforeEach(() => {
  role = "owner";
  repos = [];
  deployKey = null;
  refuse = undefined;
  asked = [];
  vi.stubGlobal("fetch", vi.fn(hub));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("US-H11.2/AC1 SCR-MANAGE-SPECREPOS: attach and remove", () => {
  it("an owner attaches several repositories by URL, told that every member will read them", async () => {
    const user = userEvent.setup();
    open();
    await title();
    expect(document.querySelector('[data-screen-id="SCR-MANAGE-SHELL"] [data-screen-id="SCR-MANAGE-SPECREPOS"]')).not.toBeNull();
    const attach = await form();
    expect(attach.getByText(/every member of this workspace.*specs and pull requests/i)).toBeInTheDocument();
    for (const url of [URL_A, URL_B]) {
      await user.clear(attach.getByLabelText("Repository URL"));
      await user.type(attach.getByLabelText("Repository URL"), url);
      await user.click(attach.getByRole("button", { name: "Attach repository" }));
      expect(await card(url)).toBeInTheDocument();
    }
    expect(sent()).toEqual([{ url: URL_A, credential: "none" }, { url: URL_B, credential: "none" }]);
    expect(await card(URL_A)).toBeInTheDocument();
  });

  it("with a token, which is sent once and not kept in the form", async () => {
    const user = userEvent.setup();
    open();
    const attach = await form();
    await user.type(attach.getByLabelText("Repository URL"), URL_A);
    await user.click(attach.getByRole("radio", { name: "HTTPS token" }));
    const token = attach.getByLabelText("Token");
    expect(token).toHaveAttribute("type", "password");
    await user.type(token, TOKEN);
    await user.click(attach.getByRole("button", { name: "Attach repository" }));
    expect(await card(URL_A)).toBeInTheDocument();
    expect(sent()).toEqual([{ url: URL_A, credential: "token", token: TOKEN }]);
    expect(screen.queryByDisplayValue(TOKEN)).toBeNull();
  });

  it("with a deploy key generated here, whose public half is shown to add on the forge", async () => {
    const user = userEvent.setup();
    open();
    const attach = await form();
    await user.type(attach.getByLabelText("Repository URL"), "git@github.com:acme/specs.git");
    await user.click(attach.getByRole("radio", { name: "SSH deploy key" }));
    await user.click(attach.getByRole("button", { name: "Generate a deploy key" }));
    expect(await screen.findByText(PUBLIC_KEY)).toBeInTheDocument();
    // The URL typed before is still there.
    const again = await form();
    expect(again.getByLabelText("Repository URL")).toHaveValue("git@github.com:acme/specs.git");
    await user.click(again.getByRole("button", { name: "Attach repository" }));
    expect(await card("git@github.com:acme/specs.git")).toBeInTheDocument();
    expect(sent()).toEqual([{ url: "git@github.com:acme/specs.git", credential: "ssh" }]);
  });

  it("shows why an attach was refused, such as the same URL twice", async () => {
    const user = userEvent.setup();
    repos = [repoOf("r1", URL_A)];
    refuse = { status: 409, error: "this repository is already attached" };
    open();
    const attach = await form();
    await user.type(attach.getByLabelText("Repository URL"), URL_A);
    await user.click(attach.getByRole("button", { name: "Attach repository" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("this repository is already attached");
    expect(attach.getByLabelText("Repository URL")).toHaveValue(URL_A);
  });

  it("an owner removes a repository after confirming", async () => {
    const user = userEvent.setup();
    repos = [repoOf("r1", URL_A), repoOf("r2", URL_B)];
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    open();
    await user.click(within(await card(URL_A)).getByRole("button", { name: "Remove" }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(asked.map((a) => a.call)).not.toContain(`DELETE ${BASE}/r1`);
    confirm.mockReturnValue(true);
    await user.click(within(await card(URL_A)).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: URL_A })).toBeNull());
    expect(asked.map((a) => a.call)).toContain(`DELETE ${BASE}/r1`);
    expect(await card(URL_B)).toBeInTheDocument();
  });

  it("an owner gets a repository's webhook URL and secret when asking for them", async () => {
    const user = userEvent.setup();
    repos = [repoOf("r1", URL_A)];
    open();
    const shown = within(await card(URL_A));
    expect(asked.map((a) => a.call)).not.toContain(`GET ${BASE}/r1/webhook`);
    await user.click(shown.getByRole("button", { name: "Show webhook" }));
    expect(await shown.findByText(`${window.location.origin}${BASE}/r1/webhook`)).toBeInTheDocument();
    expect(shown.getByText(SECRET)).toBeInTheDocument();
  });
});

describe("US-H11.2/AC2 SCR-MANAGE-SPECREPOS: the list", () => {
  it.each(["viewer", "editor"] as const)("a %s sees each repository's default branch, last commit and time, and can change nothing", async (as) => {
    role = as;
    repos = [repoOf("r1", URL_A), repoOf("r2", URL_B, { defaultBranch: "develop", credential: "token" })];
    open();
    const first = await card(URL_A);
    expect(first).toHaveTextContent("main");
    expect(first).toHaveTextContent(HEAD.slice(0, 12));
    expect(first).toHaveTextContent(new Date(FETCHED).toLocaleString());
    expect(await card(URL_B)).toHaveTextContent("develop");
    expect(await screen.findByText(/only owners of this workspace/i)).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Attach a spec repository" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Show webhook" })).toBeNull();
  });

  it("says so when no repository is attached", async () => {
    role = "viewer";
    open();
    expect(await screen.findByText("No spec repository is attached to this workspace.")).toBeInTheDocument();
  });
});

describe("US-H11.2/AC4 SCR-MANAGE-SPECREPOS: a failed fetch", () => {
  it("shows git's error beside the last commit and time, on that repository only", async () => {
    const error = "git: fatal: unable to access the repository: 503";
    role = "viewer";
    repos = [repoOf("r1", URL_A, { lastError: error }), repoOf("r2", URL_B)];
    open();
    const failed = await card(URL_A);
    expect(failed).toHaveTextContent(error);
    expect(failed).toHaveTextContent(HEAD.slice(0, 12));
    expect(failed).toHaveTextContent(new Date(FETCHED).toLocaleString());
    expect(await card(URL_B)).not.toHaveTextContent(error);
  });
});
