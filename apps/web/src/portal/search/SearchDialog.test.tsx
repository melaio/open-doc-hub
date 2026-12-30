// US-H2.5 — SCR-DOC-SEARCH against a mocked hub: the 150 ms debounce, grouped counts and highlights (AC2), scope chips
// and the workspace picker (AC4), the endpoint preview (AC5), recents and the "Did you mean" hint and scope widening
// (AC6), and Esc's focus return (AC1).
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionProvider } from "../../session";
import type { SearchAnswer, SearchHit, SearchScope } from "./api";
import { DocSearch } from "./SearchDialog";

const USER = { id: "u1", email: "me@hub.test", name: "Me", admin: false, disabled: false, createdAt: "" };

const GUIDE_HIT: SearchHit = {
  id: "guide:1", kind: "guide", workspace: "w", title: "Refund policy", titleHtml: "<mark>Refund</mark> policy",
  snippet: "Refunds are issued within 5 days.", snippetHtml: "<mark>Refunds</mark> are issued within 5 days.",
  breadcrumb: "w › Guides › Billing", breadcrumbHtml: "w › Guides › Billing", url: "/w/w/guides/billing/refunds#chargebacks", section: "chargebacks",
};

const ENDPOINT_HIT: SearchHit = {
  id: "endpoint:1", kind: "endpoint", workspace: "w", title: "Create a refund", titleHtml: "Create a <mark>refund</mark>",
  snippet: "POST /v1/refunds", snippetHtml: "POST /v1/<mark>refunds</mark>", breadcrumb: "w › API Reference › Refunds API",
  breadcrumbHtml: "w › <mark>API</mark> Reference › Refunds API", url: "/w/w/c/pay/api/POST/v1/refunds", method: "POST", path: "/v1/refunds",
  preview: { method: "POST", path: "/v1/refunds", parameters: [{ name: "idempotencyKey", in: "header", required: true }], responses: [{ status: "201", description: "Refund created" }] },
};

const CHARGEBACK_HIT: SearchHit = {
  ...GUIDE_HIT, id: "guide:2", title: "Chargebacks", titleHtml: "<mark>Chargebacks</mark>", section: "chargebacks", url: "/w/w/guides/billing/refunds#chargebacks",
};

let calls: string[] = [];

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function answerFor(q: string, scope: SearchScope): SearchAnswer {
  if (q === "chargebak") return { query: q, scope, terms: [q], total: 0, tookMs: 1, suggestion: "chargeback", groups: [] };
  if (scope === "api") {
    return q === "refund"
      ? { query: q, scope, terms: [q], total: 1, tookMs: 1, groups: [{ kind: "endpoint", label: "API Reference", count: 1, hits: [ENDPOINT_HIT] }] }
      : { query: q, scope, terms: [q], total: 0, tookMs: 1, groups: [] };
  }
  if (q.startsWith("chargeback")) {
    return { query: q, scope, terms: [q], total: 1, tookMs: 1, groups: [
      { kind: "guide", label: "Guides", count: 1, hits: [CHARGEBACK_HIT] },
      { kind: "endpoint", label: "API Reference", count: 0, hits: [] },
      { kind: "notebook", label: "Collections", count: 0, hits: [] },
    ] };
  }
  return { query: q, scope, terms: [q], total: 2, tookMs: 1, groups: [
    { kind: "guide", label: "Guides", count: 1, hits: [GUIDE_HIT] },
    { kind: "endpoint", label: "API Reference", count: 1, hits: [ENDPOINT_HIT] },
    { kind: "notebook", label: "Collections", count: 0, hits: [] },
  ] };
}

beforeEach(() => {
  localStorage.clear();
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "http://hub.test");
    if (url.pathname === "/api/auth/me") return reply(200, { user: USER, csrfToken: "csrf-1" });
    if (url.pathname === "/api/workspaces") {
      return reply(200, { workspaces: [
        { name: "w", createdAt: "", role: "owner" },
        { name: "team2", createdAt: "", role: "viewer" },
      ] });
    }
    if (url.pathname === "/api/search") {
      calls.push(url.search);
      const scope = (url.searchParams.get("scope") ?? "all") as SearchScope;
      return reply(200, answerFor(url.searchParams.get("q") ?? "", scope));
    }
    return reply(404, { error: "not found" });
  }));
});
afterEach(() => vi.unstubAllGlobals());

const renderDialog = () => render(
  <SessionProvider>
    <MemoryRouter initialEntries={["/w/w/guides/billing/refunds"]}>
      <DocSearch ws="w" />
    </MemoryRouter>
  </SessionProvider>,
);

async function start() {
  renderDialog();
  const button = screen.getByRole("button", { name: "Search docs" });
  button.focus();
  fireEvent.click(button);
  const input = await screen.findByRole("textbox", { name: "Search docs" });
  return { button, input };
}

describe("US-H2.5/AC1 the dialog", () => {
  it("opens from the button and Esc closes it, returning focus", async () => {
    const { button, input } = await start();
    expect(screen.getByRole("dialog", { name: "Search docs" })).toBeInTheDocument();
    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(button).toHaveFocus();
  });
});

describe("US-H2.5/AC2 results", () => {
  it("waits 150 ms, then shows each group with its count and highlighted matches", async () => {
    const { input } = await start();
    fireEvent.change(input, { target: { value: "refund" } });
    expect(calls).toHaveLength(0);
    await waitFor(() => expect(calls).toHaveLength(1), { timeout: 1000 });
    expect(calls[0]).toContain("q=refund");
    expect(await screen.findByRole("heading", { name: /Guides/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /API Reference/ })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /Collections/ })).not.toBeInTheDocument();
    expect(document.querySelector(".search-hit-title mark")).toHaveTextContent("Refund");
  });
});

describe("US-H2.5/AC4, AC5 scope, workspace and preview", () => {
  it("narrows by scope and workspace, and previews an endpoint", async () => {
    const { input } = await start();
    fireEvent.change(input, { target: { value: "refund" } });
    await waitFor(() => expect(calls).toHaveLength(1), { timeout: 1000 });
    fireEvent.click(screen.getByRole("button", { name: "API Reference" }));
    await waitFor(() => expect(calls.at(-1)).toContain("scope=api"));
    const preview = screen.getByRole("complementary", { name: "Preview" });
    expect(preview.textContent).toContain("/v1/refunds");
    expect(preview.textContent).toContain("idempotencyKey");
    expect(preview.textContent).toContain("201");
    const select = await screen.findByLabelText("Workspace");
    fireEvent.change(select, { target: { value: "team2" } });
    await waitFor(() => expect(calls.at(-1)).toContain("ws=team2"));
  });
});

describe("US-H2.5/AC6 recents, the spelling hint and widening", () => {
  it("remembers the last search, suggests a close spelling and widens the scope", async () => {
    let { input } = await start();
    fireEvent.change(input, { target: { value: "chargeback" } });
    await waitFor(() => expect(calls.some((c) => c.includes("q=chargeback"))).toBe(true), { timeout: 1000 });
    fireEvent.click(document.querySelectorAll(".search-hit")[0] as HTMLElement);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(JSON.parse(localStorage.getItem("beepost-hub.recent-searches") ?? "[]")).toEqual(["chargeback"]);

    fireEvent.click(screen.getByRole("button", { name: "Search docs" }));
    expect(await screen.findByRole("button", { name: "chargeback" })).toBeInTheDocument();
    input = screen.getByRole("textbox", { name: "Search docs" });
    fireEvent.change(input, { target: { value: "chargebak" } });
    expect(await screen.findByText(/No results for/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Did you mean/ }));
    await waitFor(() => expect(calls.at(-1)).toContain("q=chargeback"));

    fireEvent.click(screen.getByRole("button", { name: "API Reference" }));
    await waitFor(() => expect(calls.at(-1)).toContain("scope=api"));
    expect(await screen.findByText(/No results for/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Search all scopes" }));
    // All is the server's default, so the client sends no scope parameter at all.
    await waitFor(() => expect(calls.at(-1)).not.toContain("scope="));
    // The result title and its preview both show the word: check the result's own title.
    expect(document.querySelector(".search-hit-title")).toHaveTextContent("Chargebacks");
  });
});

describe("US-H2.5/AC5 the keyboard", () => {
  it("↓ moves the selection and ⌘↵ opens it in a new tab", async () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    try {
      const { input } = await start();
      fireEvent.change(input, { target: { value: "refund" } });
      await waitFor(() => expect(calls).toHaveLength(1), { timeout: 1000 });
      const hits = () => Array.from(document.querySelectorAll<HTMLElement>(".search-hit"));
      expect(hits()[0]).toHaveClass("on");
      fireEvent.keyDown(input, { key: "ArrowDown" });
      expect(hits()[1]).toHaveClass("on");
      fireEvent.keyDown(input, { key: "Enter", metaKey: true });
      expect(open).toHaveBeenCalledWith(ENDPOINT_HIT.url, "_blank", "noopener");
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    } finally {
      open.mockRestore();
    }
  });

  it("→/← switch the scope once the caret is at the end/start of the query", async () => {
    const input = (await start()).input as HTMLInputElement;
    fireEvent.change(input, { target: { value: "refund" } });
    await waitFor(() => expect(calls).toHaveLength(1), { timeout: 1000 });
    input.setSelectionRange(input.value.length, input.value.length);
    fireEvent.keyDown(input, { key: "ArrowRight" });
    await waitFor(() => expect(calls.at(-1)).toContain("scope=guides"), { timeout: 1000 });
    expect(screen.getByRole("button", { name: "Guides" })).toHaveAttribute("aria-pressed", "true");
    input.setSelectionRange(0, 0);
    fireEvent.keyDown(input, { key: "ArrowLeft" });
    await waitFor(() => expect(calls.at(-1)).not.toContain("scope="), { timeout: 1000 });
    expect(screen.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");
  });
});
