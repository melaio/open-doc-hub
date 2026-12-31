// SCR-PUBLIC-DOCS through the app's routes against a mocked hub (fetch), signed out: it is the portal's own menu, tabs and
// search dialog without the member's parts, a menu link and a search result open their page, a guide's links and images
// use the URLs of API-PUBLIC-PAGE, and an anchor opens the page at its heading.
// US-H12.1: the site `duo` has two languages, so its menu, its search and its switch follow the page's one.
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";

const SHOT = "/api/public/acme/asset/assets/shot.png?page=one";
const ONE = {
  kind: "guide", path: "one", title: "Page one", description: "", markdown: "", url: "/acme/one",
  body: [
    "See [the install steps](two.md#install), [the plan](../internal/plan.md) and [the notes][notes].",
    "Call [List invoices](api:GET /invoices) or [Refund](api:POST /refunds).",
    "![Shot](assets/shot.png)", "## Usage", "Use it.", "[notes]: ../internal/notes.md",
  ].join("\n\n") + "\n",
  links: { "two.md#install": "/acme/two#install", "assets/shot.png": SHOT, "api:GET /invoices": "/acme/api/billing/GET/invoices" },
};
const TWO = {
  kind: "guide", path: "two", title: "Page two", description: "", markdown: "", url: "/acme/two",
  body: "Hello.\n\n## Install\n\nPick one.\n\n### With npm\n\nRun it.\n", links: {},
};
const DEEP = { kind: "guide", path: "ops/deep", title: "Deep page", description: "", markdown: "", url: "/acme/ops/deep", body: "Hello.\n", links: {} };
const TREE = {
  site: "acme", brand: null, pages: { one: "/acme/one", two: "/acme/two", "ops/index": "/acme/ops", "ops/deep": "/acme/ops/deep" },
  apis: [{ collection: "bill", title: "Billing API", version: "2.0", category: "Money", slug: "billing", url: "/acme/api/billing" }],
  guides: [
    { kind: "page", path: "one", title: "Page one" }, { kind: "page", path: "two", title: "Page two" },
    { kind: "group", path: "ops", title: "Operations", page: "ops/index", children: [{ kind: "page", path: "ops/deep", title: "Deep page" }] },
  ],
};
// A site in two languages: each folder inside a language is a space.
const group = (path: string, title: string, children: unknown[] = []) => ({ kind: "group", path, title, page: `${path}/index`, children });
const SPACES = {
  site: "docs", brand: { color: null, logo: null, title: "Acme Docs", updatedAt: null }, apis: [],
  pages: {
    "en/index": "/docs/en", "en/one/index": "/docs/en/one", "en/vault/index": "/docs/en/vault", "en/vault/start": "/docs/en/vault/start",
    "en/vault/extra": "/docs/en/vault/extra", "vi/index": "/docs/vi", "vi/vault/index": "/docs/vi/vault", "vi/vault/start": "/docs/vi/vault/start",
  },
  guides: [
    group("en", "Acme Docs", [
      group("en/one", "One"),
      group("en/vault", "Vault", [{ kind: "page", path: "en/vault/start", title: "Get started" }, { kind: "page", path: "en/vault/extra", title: "Extra" }]),
    ]),
    group("vi", "Tài liệu", [group("vi/vault", "Vault", [{ kind: "page", path: "vi/vault/start", title: "Bắt đầu" }])]),
  ],
};
const SPACE_PAGES: Record<string, string> = { en: "en/index", "en/vault/start": "en/vault/start", "en/vault/extra": "en/vault/extra", "vi/vault/start": "vi/vault/start" };
const HIT = {
  id: "h1", kind: "guide", workspace: "acme", title: "With npm", titleHtml: "With <mark>npm</mark>", snippet: "Run it.", snippetHtml: "Run it.",
  breadcrumb: "Page two", breadcrumbHtml: "Page two", url: "/acme/two#install-with-npm",
};

/** The site duo's pages: `start` in both languages, one page in each only, and `about` in none. */
const DUO_TITLES: Record<string, string> = {
  "vi/start": "Bắt đầu", "vi/extra": "Chỉ tiếng Việt", "en/start": "Get started", "en/only": "English only", about: "About",
};
const duoPage = (path: string) => ({ kind: "page", path, title: DUO_TITLES[path] });
const DUO = {
  site: "duo", brand: null,
  apis: [{ collection: "billing", title: "Billing", version: "1", category: null, slug: "billing", url: "/duo/api/billing" }],
  pages: Object.fromEntries(Object.keys(DUO_TITLES).map((p) => [p, `/duo/${p}`])),
  guides: [
    { kind: "group", path: "vi", title: "Vietnamese folder", children: [duoPage("vi/start"), duoPage("vi/extra")] },
    { kind: "group", path: "en", title: "English folder", children: [duoPage("en/start"), duoPage("en/only")] },
    duoPage("about"),
  ],
  languages: [{ tag: "vi", name: "Tiếng Việt", url: "/duo/vi/start" }, { tag: "en", name: "English", url: "/duo/en/start" }],
};

/** US-H12.5: the site solo as the hub answers on its own domain: URLs without the site. */
const SOLO = {
  site: "solo", brand: null, pages: { one: "/one" }, guides: [{ kind: "page", path: "one", title: "Solo one" }],
  apis: [{ collection: "billing", title: "Billing", version: "1", category: null, slug: "billing", url: "/api/billing" }],
};

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function hub(input: RequestInfo | URL): Promise<Response> {
  const { pathname, searchParams } = new URL(String(input), "http://hub.test");
  if (pathname === "/api/public/acme") return reply(200, TREE);
  if (pathname === "/api/public/duo") return reply(200, DUO);
  if (pathname === "/api/public/solo") return reply(200, SOLO);
  if (pathname === "/api/public/solo/page" && searchParams.get("path") === "one") {
    return reply(200, { kind: "guide", path: "one", title: "Solo one", description: "", markdown: "", body: "Hello.\n", links: {}, url: "/one" });
  }
  if (pathname === "/api/public/duo/page") {
    const path = searchParams.get("path") ?? "";
    const title = DUO_TITLES[path];
    return title
      ? reply(200, { kind: "guide", path, title, description: "", markdown: "", body: "Hello.\n", links: {}, url: `/duo/${path}` })
      : reply(404, { error: "no guide" });
  }
  if (pathname === "/api/public/docs") return reply(200, SPACES);
  if (pathname === "/api/public/docs/page") {
    const url = searchParams.get("path") ?? "";
    const path = SPACE_PAGES[url];
    return path ? reply(200, { kind: "guide", path, title: `Page ${path}`, description: "", markdown: "", url: `/docs/${url}`, body: "Hello.\n", links: {} }) : reply(404, { error: "no guide" });
  }
  if (pathname === "/api/public/acme/search" || pathname === "/api/public/duo/search") return reply(200, { query: "npm", scope: "all", terms: ["npm"], tookMs: 1, total: 1, groups: [{ kind: "guide", label: "Guides", count: 1, hits: [HIT] }] });
  if (pathname === "/api/public/acme/page") {
    // `old` is an old URL of page two: the hub's 301 is followed by fetch, so the answer is the page itself.
    const page = { one: ONE, two: TWO, old: TWO, "ops/deep": DEEP }[searchParams.get("path") ?? ""];
    return page ? reply(200, page) : reply(404, { error: "no guide" });
  }
  if (pathname === "/api/hub/config") return reply(200, { aiLinks: true });
  return reply(pathname === "/api/auth/me" ? 401 : 404, { error: `no mock for ${pathname}` });
}

let at: string;
let scrolled: string[];
const scrollIntoView = Element.prototype.scrollIntoView;

function Where() {
  const { pathname, hash } = useLocation();
  at = `${pathname}${hash}`;
  return null;
}
const open = (url: string) => render(<MemoryRouter initialEntries={[url]}><Where /><App /></MemoryRouter>);
const menu = () => within(screen.getByRole("navigation", { name: "Guides" }));
const heading = (name: string) => screen.findByRole("heading", { level: 1, name });

beforeEach(() => {
  scrolled = [];
  vi.stubGlobal("fetch", vi.fn(hub));
  vi.stubGlobal("scrollTo", vi.fn());
  Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this.id); };
});
afterEach(() => {
  vi.unstubAllGlobals();
  Element.prototype.scrollIntoView = scrollIntoView;
});

describe("SCR-PUBLIC-DOCS is the portal", () => {
  it("folds the menu's folders and unfolds the one of the page shown", async () => {
    const user = userEvent.setup();
    open("/acme/one");
    await heading("Page one");
    expect(await menu().findByRole("link", { name: "Operations" })).toHaveAttribute("href", "/acme/ops");
    expect(menu().queryByRole("link", { name: "Deep page" })).toBeNull();
    await user.click(menu().getByRole("button", { name: "Pages in Operations" }));
    await user.click(menu().getByRole("link", { name: "Deep page" }));
    await heading("Deep page");
    expect(menu().getByRole("link", { name: "Deep page" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByText("Operations", { selector: ".eyebrow" })).toBeInTheDocument();
  });

  it("has the API Reference tab with the public APIs", async () => {
    const user = userEvent.setup();
    open("/acme/one");
    await heading("Page one");
    await user.click(within(screen.getByRole("navigation", { name: "Docs" })).getByRole("link", { name: "API Reference" }));
    await heading("API Reference");
    expect(at).toBe("/acme/api");
    expect(within(screen.getByRole("region", { name: "Money" })).getByRole("link", { name: "Billing API" })).toHaveAttribute("href", "/acme/api/billing");
  });

  it("shows no member's part and asks no member endpoint", async () => {
    const user = userEvent.setup();
    open("/acme/one");
    await heading("Page one");
    await user.click(screen.getByRole("button", { name: "Search docs" }));
    expect(await screen.findByRole("dialog", { name: "Search docs" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in" })).toBeInTheDocument();
    for (const name of ["Edit", "Comment", "Sign out"]) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.queryByRole("link", { name: "Manage" })).toBeNull();
    const asked = vi.mocked(fetch).mock.calls.map(([url]) => new URL(String(url), "http://hub.test").pathname);
    expect(asked.filter((p) => !p.startsWith("/api/public/") && p !== "/api/auth/me" && p !== "/api/hub/config" && p !== "/api/hub/brand")).toEqual([]);
  });
});

describe("SCR-PUBLIC-DOCS spaces of a site in several languages", () => {
  const tabs = () => within(screen.getByRole("navigation", { name: "Docs" }));
  const names = (links: HTMLElement[]) => links.map((l) => l.textContent);

  it("has a tab for each space instead of Guides, and the sidebar of the open one", async () => {
    open("/docs/en/vault/start");
    await heading("Page en/vault/start");
    await waitFor(() => expect(names(tabs().getAllByRole("link"))).toEqual(["One", "Vault"]));
    expect(tabs().getByRole("link", { name: "Vault" })).toHaveAttribute("aria-current", "page");
    expect(tabs().getByRole("link", { name: "One" })).toHaveAttribute("href", "/docs/en/one");
    expect(names(menu().getAllByRole("link"))).toEqual(["Vault", "Get started", "Extra"]);
    expect(document.title).toBe("Page en/vault/start · Acme Docs");
  });

  it("lists the spaces on a language's home page, with no tab open", async () => {
    open("/docs/en");
    await heading("Page en/index");
    await waitFor(() => expect(names(menu().getAllByRole("link"))).toEqual(["One", "Vault"]));
    for (const tab of tabs().getAllByRole("link")) expect(tab).not.toHaveAttribute("aria-current");
  });

  it("links to the same page in the other language, or to its space when there is none", async () => {
    const user = userEvent.setup();
    open("/docs/en/vault/extra");
    await heading("Page en/vault/extra");
    expect(await screen.findByRole("link", { name: "Tiếng Việt" })).toHaveAttribute("href", "/docs/vi/vault");
    await user.click(menu().getByRole("link", { name: "Get started" }));
    await heading("Page en/vault/start");
    await user.click(screen.getByRole("link", { name: "Tiếng Việt" }));
    await heading("Page vi/vault/start");
    expect(at).toBe("/docs/vi/vault/start");
    expect(screen.getByRole("link", { name: "English" })).toHaveAttribute("href", "/docs/en/vault/start");
  });
});

describe("SCR-PUBLIC-DOCS navigation", () => {
  it("a menu link opens its page and stays there", async () => {
    const user = userEvent.setup();
    open("/acme/one");
    await heading("Page one");
    await user.click(await menu().findByRole("link", { name: "Page two" }));
    await heading("Page two");
    expect(at).toBe("/acme/two");
  });

  it("a search result opens its page at the heading, also when that page is the one shown", async () => {
    const user = userEvent.setup();
    open("/acme/one");
    await heading("Page one");
    for (let i = 0; i < 2; i++) {
      await user.click(screen.getByRole("button", { name: "Search docs" }));
      const dialog = await screen.findByRole("dialog", { name: "Search docs" });
      await user.type(within(dialog).getByRole("textbox", { name: "Search docs" }), "npm");
      await user.click(await within(dialog).findByRole("button", { name: /With npm/ }));
      await heading("Page two");
      expect(at).toBe("/acme/two#install-with-npm");
      await waitFor(() => expect(scrolled.at(-1)).toBe("install-with-npm"));
      scrolled = [];
    }
  });

  it("an old URL moves to the page's own one and keeps the anchor", async () => {
    open("/acme/old#install");
    await heading("Page two");
    await waitFor(() => expect(at).toBe("/acme/two#install"));
    await waitFor(() => expect(scrolled).toContain("install"));
  });
});

describe("US-H12.1 SCR-PUBLIC-DOCS languages", () => {
  const menuLinks = async () => {
    await menu().findByRole("link", { name: /About|Page two/ });
    return menu().getAllByRole("link").map((a) => a.textContent).sort();
  };
  const languageSwitch = () => screen.findByRole("combobox", { name: "Language" });

  it("AC1: the switch lists the site's languages; a site without languages has none", async () => {
    const view = open("/duo/vi/start");
    await heading("Bắt đầu");
    expect(within(await languageSwitch()).getAllByRole("option").map((o) => o.textContent)).toEqual(["Tiếng Việt", "English"]);
    view.unmount();
    open("/acme/one");
    await heading("Page one");
    expect(await menuLinks()).toEqual(["Operations", "Page one", "Page two"]);
    expect(screen.queryByRole("combobox", { name: "Language" })).toBeNull();
  });

  it("AC2: the menu has the page's language without its folder and the pages in no language, beside the APIs' tab", async () => {
    const view = open("/duo/vi/start");
    await heading("Bắt đầu");
    expect(await menuLinks()).toEqual(["About", "Bắt đầu", "Chỉ tiếng Việt"].sort());
    expect(within(screen.getByRole("navigation", { name: "Docs" })).getByRole("link", { name: "API Reference" })).toHaveAttribute("href", "/duo/api");
    expect(menu().queryByText("Vietnamese folder")).toBeNull();
    expect(menu().queryByText("English folder")).toBeNull();
    view.unmount();
    open("/duo/en/only");
    await heading("English only");
    expect(await menuLinks()).toEqual(["About", "English only", "Get started"]);
  });

  it("AC3: a search sends the current language", async () => {
    const user = userEvent.setup();
    const search = async () => {
      await user.click(screen.getByRole("button", { name: "Search docs" }));
      const dialog = await screen.findByRole("dialog", { name: "Search docs" });
      await user.type(within(dialog).getByRole("textbox", { name: "Search docs" }), "npm");
      await within(dialog).findByRole("button", { name: /With npm/ });
      const calls = vi.mocked(fetch).mock.calls.map(([url]) => new URL(String(url), "http://hub.test"));
      return calls.filter((u) => u.pathname === "/api/public/duo/search").at(-1)?.searchParams.get("lang");
    };
    const view = open("/duo/vi/start");
    await heading("Bắt đầu");
    await menuLinks();
    expect(await search()).toBe("vi");
    view.unmount();
    open("/duo/en/start");
    await heading("Get started");
    await menuLinks();
    expect(await search()).toBe("en");
  });

  it("AC4: the switch opens the same page in the chosen language, else that language's first page", async () => {
    const user = userEvent.setup();
    const view = open("/duo/vi/start");
    await heading("Bắt đầu");
    expect(await languageSwitch()).toHaveValue("vi");
    await user.selectOptions(await languageSwitch(), "English");
    await heading("Get started");
    expect(at).toBe("/duo/en/start");
    expect(await languageSwitch()).toHaveValue("en");
    await waitFor(() => expect(document.documentElement.lang).toBe("en"));
    view.unmount();

    open("/duo/en/only");
    await heading("English only");
    await user.selectOptions(await languageSwitch(), "Tiếng Việt");
    await heading("Bắt đầu");
    expect(at).toBe("/duo/vi/start");
    await waitFor(() => expect(document.documentElement.lang).toBe("vi"));
  });
});

describe("US-H12.5 SCR-PUBLIC-DOCS on the site's own domain", () => {
  const NOT_FOUND = "This page doesn't exist or isn't public.";
  /** The tag the hub adds to index.html on a site's domain. */
  const onDomain = (site: string) => {
    const meta = document.createElement("meta");
    meta.name = "hub-site";
    meta.content = site;
    document.head.append(meta);
  };
  afterEach(() => document.querySelector('meta[name="hub-site"]')?.remove());

  it("AC2: / opens the site, and its links have no site slug", async () => {
    onDomain("solo");
    open("/");
    await heading("Solo one");
    expect(at).toBe("/one");
    expect(document.querySelector("a.logo")).toHaveAttribute("href", "/");
    expect(menu().getByRole("link", { name: "Solo one" })).toHaveAttribute("href", "/one");
    expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
    await userEvent.click(within(screen.getByRole("navigation", { name: "Docs" })).getByRole("link", { name: "API Reference" }));
    await heading("API Reference");
    expect(at).toBe("/api");
    expect(within(screen.getByRole("main")).getByRole("link", { name: "Billing" })).toHaveAttribute("href", "/api/billing");
  });

  it("AC3, AC5: /login is a page that doesn't exist, and so is all of a site that isn't public", async () => {
    onDomain("solo");
    const { unmount } = open("/login");
    expect(await screen.findByText(NOT_FOUND)).toBeInTheDocument();
    expect(at).toBe("/login");
    unmount();
    document.querySelector('meta[name="hub-site"]')!.remove();
    onDomain("");
    open("/");
    expect(await screen.findByText(NOT_FOUND)).toBeInTheDocument();
    expect(at).toBe("/");
  });
});

describe("SCR-PUBLIC-DOCS guide body", () => {
  it("Copy page offers the assistants, without Open in Melaio", async () => {
    const user = userEvent.setup();
    open("/acme/one");
    await heading("Page one");
    await user.click(screen.getByRole("button", { name: "More ways to use this page" }));
    expect(await screen.findByRole("menuitem", { name: /Open in Claude/ })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /Open in Melaio/ })).toBeNull();
  });

  it("a link to a private page is plain text, and an api: link opens a public endpoint only", async () => {
    open("/acme/one");
    await heading("Page one");
    for (const label of ["the plan", "the notes", "Refund"]) {
      expect(screen.getByText(label)).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: label })).toBeNull();
    }
    expect(screen.getByRole("link", { name: "List invoices" })).toHaveAttribute("href", "/acme/api/billing/GET/invoices");
  });

  it("On this page lists the headings of the page shown", async () => {
    const user = userEvent.setup();
    open("/acme/one");
    await heading("Page one");
    const outline = () => within(screen.getByRole("navigation", { name: "On this page" }));
    expect(outline().getByRole("link", { name: "Usage" })).toHaveAttribute("href", "#usage");
    await user.click(screen.getByRole("link", { name: "the install steps" }));
    await heading("Page two");
    expect(outline().getByRole("link", { name: "With npm" })).toHaveAttribute("href", "#install-with-npm");
    expect(outline().queryByRole("link", { name: "Usage" })).toBeNull();
  });

  it("links, images and headings work signed out", async () => {
    const user = userEvent.setup();
    open("/acme/one");
    await heading("Page one");
    expect(screen.getByRole("img", { name: "Shot" })).toHaveAttribute("src", SHOT);
    expect(screen.getByRole("heading", { name: "Usage" })).toHaveAttribute("id", "usage");
    const link = screen.getByRole("link", { name: "the install steps" });
    expect(link).toHaveAttribute("href", "/acme/two#install");
    await user.click(link);
    await heading("Page two");
    expect(at).toBe("/acme/two#install");
    await waitFor(() => expect(scrolled).toContain("install"));
  });
});
