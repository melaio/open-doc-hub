// US-H2.4 — the Copy page split button and its menu against a mocked hub (fetch): Copy page and ⌘⇧C with "✓ Copied" for
// 2 s, the menu as drawn in SCR-GUIDE-DETAIL, on a guide and an API Reference page (AC1); View as Markdown (AC2); the
// assistants copy the page first and say so in their prompt (AC3); Open in Melaio (AC4, web side); HUB_AI_LINKS (AC6).
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { SessionProvider } from "../session";
import { ApiRefPage } from "./apiref/ApiRefPage";
import { COPIED_MS, CopyPage, go } from "./CopyPage";
import { GuideDetail } from "./GuideDetail";

const MD = "---\ntitle: Install the SDK\n---\nInstall it.\n";
const GUIDE = "/w/w/guides/getting-started/install";
const ENDPOINT = "/w/w/c/store/api/GET/v1/carts/%7BcartId%7D";
const LINK = "melaio://beepost/hub?src=https%3A%2F%2Fhub.test%2Fapi%2Fmelaio-open%2Ft1";
const SYNCED = new Date().toISOString();
const OVERVIEW = {
  api: { workspace: "w", collection: "store", title: "Shop API", version: "2.1.0", spec: "OpenAPI 3.0.3", category: null, syncedAt: SYNCED, document: "openapi.yaml", source: null },
  tree: [],
  page: { kind: "overview", title: "Shop API", version: "2.1.0", spec: "OpenAPI 3.0.3", servers: [], auth: [], errors: [], endpoints: 0 },
  markdown: "# Shop API\n\nVersion 2.1.0\n",
};

let aiLinks: boolean;
let melaio: { status: number; body: unknown };
let opens: unknown[];
let writeText: ReturnType<typeof vi.fn>;
let openWindow: MockInstance<typeof window.open>;
let goTo: MockInstance<typeof go.to>;

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function hub(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const { pathname } = new URL(String(input), "http://hub.test");
  const method = init.method ?? "GET";
  if (pathname === "/api/auth/me") {
    return reply(200, { user: { id: "u1", email: "me@hub.test", name: "Me", admin: false, disabled: false, createdAt: "" }, csrfToken: "csrf-1" });
  }
  if (pathname === "/api/workspaces") return reply(200, { workspaces: [{ name: "w", createdAt: "", role: "viewer" }] });
  if (pathname === "/api/hub/config") return reply(200, { aiLinks });
  if (pathname === "/api/workspaces/w/melaio-open" && method === "POST") {
    opens.push(JSON.parse(String(init.body)));
    return reply(melaio.status, melaio.body);
  }
  if (pathname === "/api/workspaces/w/guides") return reply(200, { tree: [{ kind: "page", path: "getting-started/install", title: "Install the SDK" }] });
  if (pathname === "/api/workspaces/w/endpoints") return reply(200, { endpoints: [] });
  if (pathname === "/api/workspaces/w/guides/getting-started/install") {
    return reply(200, { path: "getting-started/install", title: "Install the SDK", body: "Install it.\n", text: MD, version: "v1", updatedAt: SYNCED, updatedBy: null });
  }
  if (pathname === "/api/workspaces/w/collections/store/apiref") return reply(200, OVERVIEW);
  return reply(404, { error: `no mock for ${method} ${pathname}` });
}

beforeEach(() => {
  aiLinks = true;
  opens = [];
  melaio = { status: 200, body: { link: LINK, count: 1 } };
  vi.stubGlobal("fetch", vi.fn(hub));
  writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  openWindow = vi.spyOn(window, "open").mockReturnValue(null);
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  goTo = vi.spyOn(go, "to").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** CopyPage alone, on the page at `url`. */
function alone(url = GUIDE, markdown = MD, title = "Install the SDK") {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="*" element={<CopyPage ws="w" title={title} markdown={markdown} />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** A whole page: SCR-GUIDE-DETAIL or SCR-APIREF-OVERVIEW. */
function page(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <SessionProvider>
        <Routes>
          <Route path="/w/:ws/guides/*" element={<GuideDetail />} />
          <Route path="/w/:ws/c/:col/api" element={<ApiRefPage />} />
        </Routes>
      </SessionProvider>
    </MemoryRouter>,
  );
}

const copyButton = () => screen.getByRole("button", { name: /Copy page/ });

/** Opens the menu and waits until the hub's settings (API-HUB-CONFIG) are in. */
async function menu(): Promise<HTMLElement> {
  fireEvent.click(screen.getByRole("button", { name: "More ways to use this page" }));
  const m = screen.getByRole("menu");
  await waitFor(() => expect(m).toHaveAttribute("data-config", "loaded"));
  return m;
}

const titles = (m: HTMLElement) => within(m).getAllByRole("menuitem").map((i) => i.querySelector("b")!.textContent!.trim());

describe("US-H2.4/AC1 the split Copy page button", () => {
  it("the left part copies the page as Markdown and shows ✓ Copied for 2 s", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    alone();
    const button = copyButton();
    expect(button).toHaveTextContent("Copy page");
    fireEvent.click(button);
    expect(writeText).toHaveBeenCalledWith(MD);
    await act(async () => {});
    expect(button).toHaveTextContent("Copied");
    act(() => { vi.advanceTimersByTime(COPIED_MS - 1); });
    expect(button).toHaveTextContent("Copied");
    act(() => { vi.advanceTimersByTime(1); });
    expect(button).toHaveTextContent("Copy page");
  });

  it("⌘⇧C (and Ctrl+Shift+C) copies the page; ⌘C alone doesn't", async () => {
    alone();
    fireEvent.keyDown(window, { key: "C", metaKey: true, shiftKey: true });
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenLastCalledWith(MD);
    expect(await screen.findByText("Copied")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "c", ctrlKey: true, shiftKey: true });
    expect(writeText).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(window, { key: "c", metaKey: true });
    expect(writeText).toHaveBeenCalledTimes(2);
  });

  it("the right part opens the menu drawn in SCR-GUIDE-DETAIL, with the vendors' icons; Escape closes it", async () => {
    alone();
    const caret = screen.getByRole("button", { name: "More ways to use this page" });
    expect(caret).toHaveAttribute("aria-expanded", "false");
    const m = await menu();
    expect(caret).toHaveAttribute("aria-expanded", "true");
    expect(titles(m)).toEqual(["Copy page ⌘⇧C", "View as Markdown", "Open in ChatGPT", "Open in Claude", "Open in Perplexity", "Open in Melaio"]);
    expect(within(m).getAllByRole("menuitem").map((i) => i.querySelector("small")!.textContent)).toEqual([
      "Copy page as Markdown for LLMs", "Open this page as plain text (.md)",
      "Ask questions about this page", "Ask questions about this page", "Ask questions about this page",
      "Run this page's requests in Beepost",
    ]);
    expect(within(m).getAllByRole("separator")).toHaveLength(2);
    for (const name of ["ChatGPT", "Claude", "Perplexity"]) {
      expect(within(m).getByRole("menuitem", { name: new RegExp(`Open in ${name}`) }).querySelector(".ic svg path")).not.toBeNull();
    }
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("the menu's Copy page copies the page and closes the menu", async () => {
    alone();
    const m = await menu();
    fireEvent.click(within(m).getByRole("menuitem", { name: /Copy page ⌘⇧C/ }));
    expect(writeText).toHaveBeenCalledWith(MD);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(await screen.findByText("Copied")).toBeInTheDocument();
  });

  it("a guide page shows it and copies the guide's file", async () => {
    page(GUIDE);
    fireEvent.click(await screen.findByRole("button", { name: /Copy page/ }));
    expect(writeText).toHaveBeenCalledWith(MD);
    expect(screen.getByRole("button", { name: "More ways to use this page" })).toBeInTheDocument();
  });

  it("an API Reference page shows it and copies the page's Markdown", async () => {
    page("/w/w/c/store/api");
    fireEvent.click(await screen.findByRole("button", { name: /Copy page/ }));
    expect(writeText).toHaveBeenCalledWith(OVERVIEW.markdown);
  });
});

describe("US-H2.4/AC2 View as Markdown", () => {
  it("opens <page url>.md in a new tab", async () => {
    alone();
    const link = within(await menu()).getByRole("menuitem", { name: /View as Markdown/ });
    expect(link.tagName).toBe("A");
    expect(link).toHaveAttribute("href", `${GUIDE}.md`);
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("an endpoint page's .md keeps its path", async () => {
    alone(ENDPOINT, "# Get a cart\n", "Get a cart");
    const link = within(await menu()).getByRole("menuitem", { name: /View as Markdown/ });
    expect(link.getAttribute("href")).toMatch(/^\/w\/w\/c\/store\/api\/GET\/v1\/carts\/(%7B|\{)cartId(%7D|\})\.md$/);
  });
});

describe("US-H2.4/AC3 Open in ChatGPT, Claude or Perplexity", () => {
  const cases: [string, string][] = [["ChatGPT", "https://chatgpt.com/"], ["Claude", "https://claude.ai/new"], ["Perplexity", "https://www.perplexity.ai/search"]];
  for (const [name, at] of cases) {
    it(`${name}: copies the page first, then opens ${name} with a prompt that says the page is in the clipboard`, async () => {
      alone();
      fireEvent.click(within(await menu()).getByRole("menuitem", { name: new RegExp(`Open in ${name}`) }));
      expect(writeText).toHaveBeenCalledWith(MD);
      expect(openWindow).toHaveBeenCalledTimes(1);
      expect(writeText.mock.invocationCallOrder[0]!).toBeLessThan(openWindow.mock.invocationCallOrder[0]!);
      const [href, target] = openWindow.mock.calls[0]!;
      expect(target).toBe("_blank");
      const url = new URL(String(href));
      expect(`${url.origin}${url.pathname}`).toBe(at);
      const prompt = url.searchParams.get("q")!;
      const pageUrl = `${window.location.origin}${GUIDE}`;
      expect(prompt).toMatch(/clipboard/);
      expect(prompt).toContain("\"Install the SDK\"");
      expect(prompt).toContain(pageUrl);
      expect(prompt.length).toBeGreaterThan(pageUrl.length + 40);
      expect(await screen.findByText("Copied")).toBeInTheDocument();
    });
  }
});

describe("US-H2.4/AC4 Open in Melaio (web side)", () => {
  it("asks the hub for the page's link (API-MELAIO-OPEN) and opens it", async () => {
    alone(ENDPOINT, "# Get a cart\n", "Get a cart");
    fireEvent.click(within(await menu()).getByRole("menuitem", { name: /Open in Melaio/ }));
    await waitFor(() => expect(goTo).toHaveBeenCalledWith(LINK));
    expect(opens).toEqual([{ page: "c/store/api/GET/v1/carts/{cartId}" }]);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("shows the hub's answer when the page has no requests", async () => {
    melaio = { status: 404, body: { error: "this page has no requests to open in Melaio" } };
    alone();
    fireEvent.click(within(await menu()).getByRole("menuitem", { name: /Open in Melaio/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("this page has no requests to open in Melaio");
    expect(opens).toEqual([{ page: "guides/getting-started/install" }]);
    expect(goTo).not.toHaveBeenCalled();
  });
});

describe("US-H2.4/AC6 HUB_AI_LINKS=off", () => {
  it("hides the three assistants; Copy page and View as Markdown stay", async () => {
    aiLinks = false;
    alone();
    const m = await menu();
    expect(titles(m)).toEqual(["Copy page ⌘⇧C", "View as Markdown", "Open in Melaio"]);
    expect(within(m).queryByRole("menuitem", { name: /ChatGPT|Claude|Perplexity/ })).not.toBeInTheDocument();
    fireEvent.click(copyButton());
    expect(writeText).toHaveBeenCalledWith(MD);
  });
});
