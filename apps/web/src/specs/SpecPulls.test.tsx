// US-H11.5 — SCR-SPEC-PULLS through the app's routes, against a mocked hub (fetch): the pull requests that touch specs/ or all
// that match a rule (AC4; API-SPECPULL-LIST), a row's cells (AC6), a repository without pull requests and a forge that fails
// (AC7); and the branch rules on SCR-MANAGE-SPECREPOS, previewed before they are saved (AC5; API-SPECRULE-LIST,
// API-SPECRULE-PREVIEW, API-SPECRULE-SET).
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Access } from "../api";
import { App } from "../App";

const BASE = "/api/workspaces/w/spec-repos";
const AT = "2026-12-28T10:00:00.000Z";
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const URL_A = "https://github.com/acme/specs.git";
const RULE = { source: "spec/*", target: "feature/*" };
const NONE = /no open pull request/i;

const pullOf = (number: number, patch: Record<string, unknown> = {}) => ({
  number, title: `Change ${number}`, author: "ana", source: "spec/a", target: "feature/b", specs: ["specs/A1-alpha"], approval: "pending", ...patch,
});
interface Answer {
  forge: string | null; unavailable: { why: string; message: string } | null; rules: typeof RULE[]; pulls: ReturnType<typeof pullOf>[];
}
const answerOf = (pulls: Answer["pulls"], patch: Partial<Answer> = {}): Answer => ({ forge: "github", unavailable: null, rules: [RULE], pulls, ...patch });

let role: Access;
let rules: typeof RULE[];
/** API-SPECPULL-LIST's answers: by default, and with ?all=1. */
let touching: Answer;
let all: Answer;
/** The forge fails: the hub's 502. */
let failing: string | undefined;
let asked: { call: string; body?: unknown }[];

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function hub(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const { pathname, search, searchParams } = new URL(String(input), "http://hub.test");
  const method = init?.method ?? "GET";
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
  asked.push({ call: `${method} ${pathname}${search}`, body });
  if (pathname === `${BASE}/r1/pulls`) return failing ? reply(502, { error: failing }) : reply(200, searchParams.get("all") === "1" ? all : touching);
  if (pathname === `${BASE}/r1/rules/preview`) {
    if (failing) return reply(502, { error: failing });
    const matches = body.source === RULE.source && body.target === RULE.target;
    return reply(200, { forge: "github", unavailable: null, pulls: matches ? all.pulls : [] });
  }
  if (pathname === `${BASE}/r1/rules`) {
    if (method === "PUT") rules = body.rules;
    return reply(200, { rules });
  }
  const answers: Record<string, unknown> = {
    "/api/auth/me": { user: { id: "u1", email: "me@hub.test", name: "Me", admin: false, disabled: false, createdAt: "" }, csrfToken: "csrf-1" },
    "/api/workspaces": { workspaces: [{ name: "w", createdAt: "", role }] },
    "/api/workspaces/w/collections": { collections: [] },
    "/api/notifications": { unread: 0, notifications: [] },
    "/api/trash": { items: [] },
    [BASE]: {
      repos: [{
        id: "r1", url: URL_A, credential: "none", publicKey: null, defaultBranch: "main", head: COMMIT, lastFetchAt: AT, lastError: null, addedAt: AT, addedBy: "u1",
      }],
      deployKey: null,
    },
    [`${BASE}/r1/specs`]: {
      ref: "main", defaultBranch: "main", branches: ["main"], commit: COMMIT, folder: true, problems: [],
      specs: [{ path: "specs/A1-alpha", id: "A1", title: "Alpha", status: "draft", archived: false, done: 0, total: 0, onlyHere: false }],
    },
  };
  return pathname in answers ? reply(200, answers[pathname]) : reply(404, { error: `no mock for ${pathname}` });
}

const open = (url = "/w/w/specs/r1/pulls") => render(<MemoryRouter initialEntries={[url]}><App /></MemoryRouter>);
const manage = () => open("/w/w/manage/spec-repos");
const row = (number: number) => screen.findByRole("row", { name: new RegExp(`^#${number}(?![0-9])`) });
const onlySpecs = () => screen.findByRole("checkbox", { name: "Only pull requests that touch specs/" });
const card = async () => within(await screen.findByRole("region", { name: URL_A }));
const callsTo = (call: string) => asked.filter((a) => a.call === call);

beforeEach(() => {
  role = "viewer";
  rules = [RULE];
  touching = answerOf([pullOf(12)]);
  all = answerOf([pullOf(12), pullOf(15, { specs: [] })]);
  failing = undefined;
  asked = [];
  vi.stubGlobal("fetch", vi.fn(hub));
});
afterEach(() => vi.unstubAllGlobals());

describe("US-H11.5/AC4 SCR-SPEC-PULLS: only those that touch specs/", () => {
  it("is on by default; turned off, those that match a rule without changing specs/ show too", async () => {
    const user = userEvent.setup();
    open();
    await row(12);
    expect(document.querySelector('[data-screen-id="SCR-SPEC-PULLS"]')).not.toBeNull();
    expect(await onlySpecs()).toBeChecked();
    expect(screen.queryByText("Change 15")).toBeNull();
    expect(callsTo(`GET ${BASE}/r1/pulls?all=1`)).toEqual([]);
    await user.click(await onlySpecs());
    await row(15);
    expect(await onlySpecs()).not.toBeChecked();
    await user.click(await onlySpecs());
    await waitFor(() => expect(screen.queryByText("Change 15")).toBeNull());
    await row(12);
  });

  it("stays on when the repository has no rule, which the page says", async () => {
    touching = answerOf([pullOf(12)], { rules: [] });
    open();
    await row(12);
    expect(await onlySpecs()).toBeChecked();
    expect(await onlySpecs()).toBeDisabled();
    expect(screen.getByText(/no branch rule/i)).toBeInTheDocument();
  });
});

describe("US-H11.5/AC5 SCR-MANAGE-SPECREPOS: branch rules", () => {
  it("while an owner edits a rule, the open pull requests it matches show before it is saved", async () => {
    const user = userEvent.setup();
    role = "owner";
    rules = [];
    manage();
    const shown = await card();
    await user.click(await shown.findByRole("button", { name: "Add a rule" }));
    await user.type(shown.getByLabelText("Source branch of rule 1"), RULE.source);
    await user.type(shown.getByLabelText("Target branch of rule 1"), RULE.target);
    const matched = await shown.findByRole("list", { name: "Open pull requests rule 1 matches" });
    await waitFor(() => expect(within(matched).getAllByRole("listitem")).toHaveLength(2));
    expect(matched).toHaveTextContent("#12");
    expect(matched).toHaveTextContent("#15");
    expect(callsTo(`POST ${BASE}/r1/rules/preview`).at(-1)?.body).toEqual(RULE);
    expect(callsTo(`PUT ${BASE}/r1/rules`)).toEqual([]);

    await user.click(shown.getByRole("button", { name: "Save rules" }));
    await waitFor(() => expect(callsTo(`PUT ${BASE}/r1/rules`).map((a) => a.body)).toEqual([{ rules: [RULE] }]));
  });

  it("says that a rule matches nothing, and reports a forge that fails instead of saying so", async () => {
    const user = userEvent.setup();
    role = "owner";
    manage();
    const shown = await card();
    const source = await shown.findByLabelText("Source branch of rule 1");
    expect(source).toHaveValue(RULE.source);
    await user.clear(source);
    await user.type(source, "other/*");
    expect(await shown.findByText(NONE)).toBeInTheDocument();
    failing = "GitHub can't be reached";
    await user.type(source, "x");
    expect(await shown.findByRole("alert")).toHaveTextContent(failing);
    expect(shown.queryByText(NONE)).toBeNull();
  });

  it("an owner removes a rule", async () => {
    const user = userEvent.setup();
    role = "owner";
    rules = [RULE, { source: "docs", target: "main" }];
    manage();
    const shown = await card();
    await user.click(await shown.findByRole("button", { name: "Remove rule 1" }));
    await user.click(shown.getByRole("button", { name: "Save rules" }));
    await waitFor(() => expect(callsTo(`PUT ${BASE}/r1/rules`).map((a) => a.body)).toEqual([{ rules: [{ source: "docs", target: "main" }] }]));
  });

  it.each(["viewer", "editor"] as const)("a %s sees the rules read-only", async (as) => {
    role = as;
    manage();
    const shown = await card();
    expect(await shown.findByText("spec/* → feature/*")).toBeInTheDocument();
    expect(shown.queryByRole("textbox")).toBeNull();
    expect(shown.queryByRole("button")).toBeNull();
    expect(callsTo(`POST ${BASE}/r1/rules/preview`)).toEqual([]);
  });
});

describe("US-H11.5/AC6 SCR-SPEC-PULLS: a row", () => {
  it("has the number, title, author, source and target branch, changed specs and approval state", async () => {
    touching = answerOf([
      pullOf(12, { title: "Approve <b>refunds</b>", author: "bao", specs: ["specs/A1-alpha", "specs/B2-beta"], approval: "approved" }),
      pullOf(13, { approval: "changes_requested" }),
      pullOf(14),
    ]);
    open();
    const cells = within(await row(12)).getAllByRole("cell");
    expect(cells).toHaveLength(7);
    expect([0, 1, 2, 3, 4, 6].map((i) => cells[i]?.textContent)).toEqual(["#12", "Approve <b>refunds</b>", "bao", "spec/a", "feature/b", "Approved"]);
    expect(cells[5]).toHaveTextContent("A1-alpha");
    expect(cells[5]).toHaveTextContent("B2-beta");
    expect(within(await row(13)).getAllByRole("cell")[6]).toHaveTextContent("Changes requested");
    expect(within(await row(14)).getAllByRole("cell")[6]).toHaveTextContent("Not approved");
  });
});

describe("US-H11.5/AC7 SCR-SPEC-PULLS: no pull requests to show", () => {
  it("a repository on another host keeps its spec pages, and its pull requests page says why there are none", async () => {
    const user = userEvent.setup();
    const message = "git.example.com is neither the hub's GitHub nor its GitLab";
    touching = answerOf([], { forge: null, rules: [], unavailable: { why: "host", message } });
    open("/w/w/specs/r1");
    await screen.findByRole("row", { name: /^A1/ });
    await user.click(screen.getByRole("link", { name: "Pull requests" }));
    expect(await screen.findByText(message, { exact: false })).toBeInTheDocument();
    expect(screen.queryByText(NONE)).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("with a deploy key it asks for a token: an owner gets the way to the repositories, the others are sent to an owner", async () => {
    const message = "A deploy key can't read pull requests: the repository needs an HTTPS token";
    touching = answerOf([], { rules: [], unavailable: { why: "token", message } });
    const member = open();
    expect(await screen.findByText(message, { exact: false })).toBeInTheDocument();
    expect(await screen.findByText(/ask an owner/i)).toBeInTheDocument();
    expect(screen.queryByText(NONE)).toBeNull();
    member.unmount();

    role = "owner";
    open();
    expect(await screen.findByRole("link", { name: "Spec repositories" })).toHaveAttribute("href", "/w/w/manage/spec-repos");
  });

  it("a forge that fails is reported, never shown as an empty list, which has its own words", async () => {
    failing = "GitHub refused the repository's token";
    const failed = open();
    expect(await screen.findByRole("alert")).toHaveTextContent(failing);
    expect(screen.queryByText(NONE)).toBeNull();
    failed.unmount();

    failing = undefined;
    touching = answerOf([]);
    open();
    expect(await screen.findByText(NONE)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
