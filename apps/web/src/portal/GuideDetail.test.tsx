// US-H2.1 — SCR-GUIDE-DETAIL against a mocked hub (fetch): the tabs and the tree (AC2), the On this page outline: h2 and
// h3, the heading being read, reading progress and its footer (AC3), heading anchors and a URL's anchor (AC4), editing
// in place with the version check or not at all (AC5), and api: links (AC7).
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionProvider } from "../session";
import { GuideDetail } from "./GuideDetail";
import { SideTree } from "./SideTree";

const FRONT = "---\ntitle: Install the SDK\norder: 2\n---\n";
const BODY = [
  "Install the latest SDK.",
  "## Requirements", "Node 20 or later.",
  "## Install", "Pick a package manager.",
  "### With npm", "`npm install @acme/payments`",
  "### With pnpm", "`pnpm add @acme/payments`",
  "## Test your installation", "Run [Create a cart](api:POST /v1/carts), then [Lock the cart](api:POST /v1/carts/lock).",
  "## Next steps", "Read the other guides.",
].join("\n\n") + "\n";
const PAGE = "/w/w/guides/getting-started/install";
const UPDATED = new Date(Date.now() - 2 * 86_400_000 - 60_000).toISOString();
const TREE = [
  {
    kind: "group", path: "getting-started", title: "Getting started", order: 1, children: [
      { kind: "page", path: "getting-started/overview", title: "Overview", order: 1 },
      { kind: "page", path: "getting-started/install", title: "Install the SDK", order: 2 },
    ],
  },
  { kind: "group", path: "upgrade", title: "Upgrade", order: 2, children: [{ kind: "page", path: "upgrade/go", title: "Go v4" }] },
];
const ENDPOINTS = [{ method: "POST", path: "/v1/carts", name: "Create cart", collection: "c", file: "cart.json" }];
const OUTLINE = ["Requirements", "Install", "With npm", "With pnpm", "Test your installation", "Next steps"];
const IDS = ["requirements", "install", "install-with-npm", "install-with-pnpm", "test-your-installation", "next-steps"];

let role: "viewer" | "editor" | "owner";
let guides: unknown[];
let guide: { text: string; version: number };
let saves: { body: string; ifMatch: string | null }[];
let scrolled: string[];
let asked: { page: string; hrefs: string[] }[];
const scrollIntoView = Element.prototype.scrollIntoView;
const scrollTo = window.scrollTo;

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function hub(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const { pathname } = new URL(String(input), "http://hub.test");
  const method = init.method ?? "GET";
  if (pathname === "/api/auth/me") {
    return reply(200, { user: { id: "u1", email: "me@hub.test", name: "Me", admin: false, disabled: false, createdAt: "" }, csrfToken: "csrf-1" });
  }
  if (pathname === "/api/workspaces") return reply(200, { workspaces: [{ name: "w", createdAt: "", role }] });
  if (pathname === "/api/workspaces/w/guides") return reply(200, { tree: guides });
  if (pathname === "/api/workspaces/w/endpoints") return reply(200, { endpoints: ENDPOINTS });
  if (pathname === "/api/workspaces/w/guides/links") {
    asked.push(JSON.parse(String(init.body)));
    return reply(200, { links: {
      "../setup.md#install": { kind: "page", path: "setup", anchor: "install" },
      "../my%20page.md": { kind: "page", path: "my page" },
      "api:GET /ping": { kind: "operation", path: "api/shop.yaml" },
    } });
  }
  if (pathname === "/api/workspaces/w/guides/getting-started/install") {
    if (method === "PUT") {
      const ifMatch = new Headers(init.headers).get("if-match");
      saves.push({ body: String(init.body), ifMatch });
      if (ifMatch !== `"v${guide.version}"`) return reply(409, { error: "getting-started/install has changed", version: `v${guide.version}` });
      guide = { text: String(init.body), version: guide.version + 1 };
      return reply(200, { path: "getting-started/install", title: "Install the SDK", version: `v${guide.version}`, created: false });
    }
    const body = guide.text.slice(guide.text.indexOf("\n---\n") + 5);
    return reply(200, {
      path: "getting-started/install", title: "Install the SDK", order: 2, body, text: guide.text, version: `v${guide.version}`,
      updatedAt: UPDATED, updatedBy: { email: "linh@hub.test", name: "Linh Tran" },
    });
  }
  const service = /^\/api\/workspaces\/w\/guides\/(services\/.+)$/.exec(pathname)?.[1];
  if (service) return reply(200, { path: service, title: "Setup", body: BODY, text: BODY, version: "v1", updatedAt: UPDATED });
  return reply(404, { error: `no mock for ${method} ${pathname}` });
}

function open(url = PAGE) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <SessionProvider>
        <Routes>
          <Route path="/w/:ws/guides/*" element={<GuideDetail />} />
          <Route path="/w/:ws/api/*" element={<p>api reference page</p>} />
          <Route path="*" element={<p>elsewhere</p>} />
        </Routes>
      </SessionProvider>
    </MemoryRouter>,
  );
}

/** The outline, once it lists the page's headings. */
async function outline() {
  const nav = await screen.findByRole("navigation", { name: "On this page" });
  await within(nav).findByRole("link", { name: "Requirements" });
  return nav;
}

function setScroll(y: number, height: number, view: number) {
  Object.defineProperty(window, "scrollY", { configurable: true, value: y });
  Object.defineProperty(document.documentElement, "scrollHeight", { configurable: true, value: height });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: view });
}

beforeEach(() => {
  role = "editor";
  guides = TREE;
  guide = { text: FRONT + BODY, version: 1 };
  saves = [];
  asked = [];
  scrolled = [];
  vi.stubGlobal("fetch", vi.fn(hub));
  Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this.id); };
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Element.prototype.scrollIntoView = scrollIntoView;
  window.scrollTo = scrollTo;
  setScroll(0, 0, 768);
});

describe("US-H2.1/AC2 the portal shell", () => {
  it("shows the top tabs, the tree with the page highlighted and its groups unfolded, the page and the outline", async () => {
    const user = userEvent.setup();
    open();
    await outline();
    const tabs = within(screen.getByRole("navigation", { name: "Docs" })).getAllByRole("link");
    expect(tabs.map((t) => t.textContent)).toEqual(["Guides", "API Reference"]);
    expect(tabs[0]).toHaveAttribute("aria-current", "page");
    expect(tabs[1]).not.toHaveAttribute("aria-current");
    const tree = within(screen.getByRole("navigation", { name: "Guides" }));
    expect(tree.getByRole("link", { name: "Install the SDK" })).toHaveAttribute("aria-current", "page");
    expect(tree.getByRole("link", { name: "Overview" })).not.toHaveAttribute("aria-current");
    expect(tree.getByRole("button", { name: "Getting started" })).toHaveAttribute("aria-expanded", "true");
    expect(tree.getByRole("button", { name: "Upgrade" })).toHaveAttribute("aria-expanded", "false");
    expect(tree.queryByRole("link", { name: "Go v4" })).toBeNull();
    await user.click(tree.getByRole("button", { name: "Upgrade" }));
    expect(tree.getByRole("link", { name: "Go v4" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Install the SDK" })).toBeInTheDocument();
    expect(screen.getByText("Getting started", { selector: ".eyebrow" })).toBeInTheDocument();
  });
});

describe("SCR-GUIDE-DETAIL spaces of a site in several languages", () => {
  const group = (path: string, title: string, children: unknown[] = []) => ({ kind: "group", path, title, page: `${path}/index`, children });
  const page = (path: string, title: string) => ({ kind: "page", path, title });
  const names = (links: HTMLElement[]) => links.map((l) => l.textContent);

  beforeEach(() => {
    guides = [
      group("en", "Acme Docs", [group("en/one", "One"), group("en/vault", "Vault", [page("en/vault/start", "Get started"), page("en/vault/extra", "Extra")])]),
      group("vi", "Tài liệu", [group("vi/vault", "Vault", [page("vi/vault/start", "Bắt đầu")])]),
    ];
  });

  it("has a tab for each space and only the open one in the sidebar, with the folders' menus", async () => {
    open("/w/w/guides/en/vault/start");
    expect(await screen.findByRole("link", { name: "Tiếng Việt" })).toHaveAttribute("href", "/w/w/guides/vi/vault/start");
    const tabs = within(screen.getByRole("navigation", { name: "Docs" }));
    expect(names(tabs.getAllByRole("link"))).toEqual(["One", "Vault", "API Reference"]);
    expect(tabs.getByRole("link", { name: "Vault" })).toHaveAttribute("aria-current", "page");
    const tree = within(screen.getByRole("navigation", { name: "Guides" }));
    expect(names(tree.getAllByRole("link"))).toEqual(["Vault", "Get started", "Extra"]);
    expect(await screen.findByRole("button", { name: "More actions for Acme Docs" })).toBeInTheDocument();
    expect(tree.getByRole("button", { name: "More actions for Vault" })).toBeInTheDocument();
    expect(screen.queryByText("Tài liệu")).toBeNull();
  });

  it("links to the space in the other language when the page isn't there", async () => {
    open("/w/w/guides/en/vault/extra");
    expect(await screen.findByRole("link", { name: "Tiếng Việt" })).toHaveAttribute("href", "/w/w/guides/vi/vault/index");
  });
});

describe("US-H2.1/AC3 On this page", () => {
  it("lists the h2 and h3 headings in page order, h3 indented", async () => {
    open();
    const links = within(await outline()).getAllByRole("link");
    expect(links.map((l) => l.textContent)).toEqual(OUTLINE);
    expect(links.map((l) => l.classList.contains("l3"))).toEqual([false, false, true, true, false, false]);
    expect(links.map((l) => l.getAttribute("href"))).toEqual(IDS.map((id) => `#${id}`));
  });

  it("highlights the heading being read as the page scrolls and shows the reading progress", async () => {
    open();
    const nav = within(await outline());
    let tops: Record<string, number> = { requirements: -300, install: -120, "install-with-npm": 60, "install-with-pnpm": 300, "test-your-installation": 700, "next-steps": 1100 };
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const top = tops[this.id] ?? 0;
      return { top, bottom: top + 24, left: 0, right: 0, width: 0, height: 24, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
    });
    setScroll(400, 2000, 1000);
    fireEvent.scroll(window);
    expect(nav.getByRole("link", { name: "With npm" })).toHaveAttribute("aria-current", "location");
    expect(nav.getByRole("link", { name: "With npm" })).toHaveClass("on");
    expect(nav.getByRole("link", { name: "Install" })).toHaveClass("seen");
    expect(nav.getByRole("link", { name: "Next steps" })).not.toHaveAttribute("aria-current");
    expect(nav.getByRole("progressbar", { name: "Reading progress" })).toHaveAttribute("aria-valuenow", "40");

    tops = { requirements: -900, install: -700, "install-with-npm": -500, "install-with-pnpm": -300, "test-your-installation": 80, "next-steps": 500 };
    setScroll(900, 2000, 1000);
    fireEvent.scroll(window);
    expect(nav.getByRole("link", { name: "Test your installation" })).toHaveAttribute("aria-current", "location");
    expect(nav.getByRole("link", { name: "With npm" })).not.toHaveAttribute("aria-current");
    expect(nav.getByRole("progressbar", { name: "Reading progress" })).toHaveAttribute("aria-valuenow", "90");
  });

  it("ends with Back to top, Edit this page and the last editor with the date", async () => {
    const user = userEvent.setup();
    open();
    const nav = await outline();
    expect(nav.lastElementChild).toHaveClass("otl-foot");
    const foot = within(nav.lastElementChild as HTMLElement);
    await user.click(foot.getByRole("button", { name: "Back to top" }));
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
    expect(foot.getByRole("button", { name: "Edit this page" })).toBeInTheDocument();
    const time = foot.getByText("2 d ago");
    expect(time.tagName).toBe("TIME");
    expect(time).toHaveAttribute("datetime", UPDATED);
    expect(time.parentElement).toHaveTextContent("Updated 2 d ago · Linh Tran");
  });
});

describe("US-H2.1/AC4 heading anchors", () => {
  it("every heading has a stable id from the shared slug", async () => {
    const { container } = open();
    await outline();
    expect([...container.querySelectorAll(".markdown h2, .markdown h3")].map((h) => h.id)).toEqual(IDS);
  });

  it("opening a URL with an anchor scrolls to that heading", async () => {
    open(`${PAGE}#install-with-npm`);
    await outline();
    await waitFor(() => expect(scrolled).toEqual(["install-with-npm"]));
  });
});

describe("US-H2.1/AC5 editing in place", () => {
  it("a viewer sees no Edit button and no Edit this page", async () => {
    role = "viewer";
    open();
    await screen.findByText("viewer");
    await outline();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit this page" })).toBeNull();
    expect(screen.queryByLabelText("Guide Markdown")).toBeNull();
  });

  it("an editor edits the page in place and saves it with If-Match", async () => {
    const user = userEvent.setup();
    open();
    await screen.findByText("editor");
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    const box = screen.getByLabelText("Guide Markdown");
    expect(box).toHaveValue(FRONT + BODY);
    await user.type(box, "One more line.");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Saved.");
    expect(saves).toEqual([{ body: `${FRONT}${BODY}One more line.`, ifMatch: '"v1"' }]);
    expect(await screen.findByText(/One more line\./)).toBeInTheDocument();
    expect(screen.queryByLabelText("Guide Markdown")).toBeNull();
  });

  it("on a 409 the edit stays; Overwrite saves it on the latest version", async () => {
    const user = userEvent.setup();
    open();
    await screen.findByText("editor");
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    guide = { text: FRONT + BODY.replace("Node 20", "Node 22"), version: 2 };
    await user.type(screen.getByLabelText("Guide Markdown"), "Mine.");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Someone saved this guide since you opened it/)).toBeInTheDocument();
    expect(saves[0]!.ifMatch).toBe('"v1"');
    expect(screen.getByLabelText("Guide Markdown")).toHaveValue(`${FRONT}${BODY}Mine.`);
    await user.click(screen.getByRole("button", { name: "Overwrite" }));
    await screen.findByText("Saved.");
    expect(saves[1]).toEqual({ body: `${FRONT}${BODY}Mine.`, ifMatch: '"v2"' });
  });
});

describe("UC-004 a folder's editors on SCR-GUIDE-DETAIL", () => {
  it("an editor outside the group can't edit or move a closed page or its folder; the ones beside them stay editable", async () => {
    const user = userEvent.setup();
    guides = [{
      kind: "group", path: "services", title: "Services", children: [
        { kind: "group", path: "services/billing", title: "Billing", editable: false, children: [{ kind: "page", path: "services/billing/setup", title: "Billing setup", editable: false }] },
        { kind: "group", path: "services/search", title: "Search", children: [{ kind: "page", path: "services/search/setup", title: "Search setup" }] },
      ],
    }];
    const actions = async (title: string) => {
      await user.click(screen.getByRole("button", { name: `More actions for ${title}` }));
      const labels = screen.getAllByRole("menuitem").map((i) => i.textContent);
      await user.keyboard("{Escape}");
      return labels;
    };
    open("/w/w/guides/services/billing/setup");
    await screen.findByText("editor");
    await screen.findByRole("link", { name: "Billing setup" });
    await outline();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit this page" })).toBeNull();
    expect(await actions("Setup")).toEqual(["Who can read…"]);
    expect(await actions("Billing")).toEqual(["Who can read…"]);
    expect(await actions("Search")).toEqual(["Who can read…", "Move…"]);

    await user.click(within(screen.getByRole("navigation", { name: "Guides" })).getByRole("button", { name: "Search" }));
    await user.click(screen.getByRole("link", { name: "Search setup" }));
    expect(await screen.findByRole("button", { name: "Edit" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Edit this page" })).toBeInTheDocument();
    expect(await actions("Setup")).toEqual(["Who can read…", "Move…"]);
  });
});

describe("US-H7.3 folder pages and links", () => {
  it("AC3: a folder's title opens its page, beside a button that folds it", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/w/w/guides/start/index"]}>
        <SideTree
          ws="w"
          current="start/index"
          tree={[
            { kind: "group", path: "start", title: "Start", page: "start/index", children: [{ kind: "page", path: "start/use", title: "Use" }] },
            { kind: "group", path: "only", title: "Only", page: "only/README", children: [] },
          ]}
        />
      </MemoryRouter>,
    );
    const link = screen.getByRole("link", { name: "Start" });
    expect(link).toHaveAttribute("href", "/w/w/guides/start/index");
    expect(link).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Use" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Pages in Start" }));
    expect(screen.queryByRole("link", { name: "Use" })).toBeNull();
    expect(screen.getByRole("link", { name: "Only" })).toHaveAttribute("href", "/w/w/guides/only/README");
    expect(screen.queryByRole("button", { name: "Pages in Only" })).toBeNull();
  });

  it("AC5: a link opens the page the hub resolved; one that leads to nothing stays; an operation without a page is text", async () => {
    guide.text = `${FRONT}See [setup](../setup.md#install), [mine][m], [old](usage), [npm](#with-npm), [site](https://x.test) and [Ping](api:GET /ping).\n\n## Install\n\n### With npm\n\n[Cart](api:POST /v1/carts)\n\n[m]: ../my%20page.md\n`;
    open();
    await waitFor(() => expect(screen.getByRole("link", { name: "setup" })).toHaveAttribute("href", "/w/w/guides/setup#install"));
    expect(screen.getByRole("link", { name: "mine" })).toHaveAttribute("href", "/w/w/guides/my%20page");
    expect(screen.getByRole("link", { name: "old" })).toHaveAttribute("href", "usage");
    expect(screen.getByRole("link", { name: "npm" })).toHaveAttribute("href", "#install-with-npm");
    expect(screen.getByRole("link", { name: "Cart" })).toHaveAttribute("href", "/w/w/api/POST/v1/carts");
    expect(screen.getByText("Ping").tagName).toBe("SPAN");
    expect(await screen.findByRole("note")).toHaveTextContent("GET /ping is only in api/shop.yaml");
    expect(asked[0]!.page).toBe("getting-started/install");
    expect([...asked[0]!.hrefs].sort()).toEqual(["../my%20page.md", "../setup.md#install", "api:GET /ping", "usage"]);
  });
});

describe("US-H7.4/AC2 images next to the pages", () => {
  it("a relative image and a link to a PDF load through API-GUIDE-ASSET", async () => {
    guide.text = `${FRONT}![Shot](./img/shot.png) ![Logo](../assets/x.svg) [Spec](files/spec.pdf)\n`;
    open();
    expect(await screen.findByRole("img", { name: "Shot" })).toHaveAttribute("src", "/api/workspaces/w/guide-assets/getting-started/img/shot.png");
    expect(screen.getByRole("img", { name: "Logo" })).toHaveAttribute("src", "/api/workspaces/w/guide-assets/assets/x.svg");
    expect(screen.getByRole("link", { name: "Spec" })).toHaveAttribute("href", "/api/workspaces/w/guide-assets/getting-started/files/spec.pdf");
  });

  it("an image opens SCR-IMAGE-PREVIEW; Esc, the close button and a click close it, and focus returns", async () => {
    const user = userEvent.setup();
    guide.text = `${FRONT}![Shot](./img/shot.png)\n`;
    open();
    const image = await screen.findByRole("button", { name: "View image: Shot" });
    await user.click(image);
    const preview = screen.getByRole("dialog", { name: "Shot" });
    expect(within(preview).getByRole("img", { name: "Shot" })).toHaveAttribute("src", "/api/workspaces/w/guide-assets/getting-started/img/shot.png");
    expect(within(preview).getByRole("button", { name: "Close image" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(image).toHaveFocus();

    await user.click(image);
    await user.click(screen.getByRole("button", { name: "Close image" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(image);
    await user.click(screen.getByRole("dialog", { name: "Shot" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("an image in a link keeps the link and has no preview", async () => {
    guide.text = `${FRONT}[![Badge](./img/badge.svg)](https://x.test)\n`;
    open();
    const link = await screen.findByRole("link", { name: "Badge" });
    expect(link).toHaveAttribute("href", "https://x.test");
    expect(within(link).getByRole("img", { name: "Badge" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "View image: Badge" })).toBeNull();
  });
});

describe("US-H2.1/AC7 api: links", () => {
  it("a known endpoint opens its API Reference page; an unknown one is plain text with a warning for an editor", async () => {
    const user = userEvent.setup();
    open();
    await screen.findByText("editor");
    const link = await screen.findByRole("link", { name: "Create a cart" });
    expect(link).toHaveAttribute("href", "/w/w/api/POST/v1/carts");
    expect(screen.queryByRole("link", { name: "Lock the cart" })).toBeNull();
    expect(screen.getByText("Lock the cart").tagName).toBe("SPAN");
    expect(await screen.findByRole("note")).toHaveTextContent("No endpoint POST /v1/carts/lock in this workspace");
    await user.click(link);
    expect(await screen.findByText("api reference page")).toBeInTheDocument();
  });

  it("a viewer sees an unknown endpoint as plain text, with no warning", async () => {
    role = "viewer";
    const { container } = open();
    await screen.findByText("viewer");
    await outline();
    expect(screen.getByText("Lock the cart").tagName).toBe("SPAN");
    expect(screen.queryByRole("note")).toBeNull();
    expect(container.innerHTML).not.toContain("No endpoint");
    expect(screen.getByRole("link", { name: "Create a cart" })).toHaveAttribute("href", "/w/w/api/POST/v1/carts");
  });
});
