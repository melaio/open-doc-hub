// SCR-PUBLIC-DOCS through the app's routes against a mocked hub (fetch), signed out: a menu link and a search result open
// their page, a guide's links and images use the URLs of API-PUBLIC-PAGE, and an anchor opens the page at its heading.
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
const TREE = {
  site: "acme", apis: [], brand: null, pages: { one: "/acme/one", two: "/acme/two" },
  guides: [{ kind: "page", path: "one", title: "Page one" }, { kind: "page", path: "two", title: "Page two" }],
};
const HIT = { id: "h1", kind: "guide", title: "With npm", snippet: "Run it.", breadcrumb: "Page two", url: "/acme/two#install-with-npm" };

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
  if (pathname === "/api/public/acme/search" || pathname === "/api/public/duo/search") return reply(200, { total: 1, groups: [{ kind: "guide", label: "Guides", count: 1, hits: [HIT] }] });
  if (pathname === "/api/public/acme/page") {
    // `old` is an old URL of page two: the hub's 301 is followed by fetch, so the answer is the page itself.
    const page = { one: ONE, two: TWO, old: TWO }[searchParams.get("path") ?? ""];
    return page ? reply(200, page) : reply(404, { error: "no guide" });
  }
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

describe("SCR-PUBLIC-DOCS navigation", () => {
  it("a menu link opens its page and stays there", async () => {
    const user = userEvent.setup();
    open("/acme/one");
    await heading("Page one");
    await user.click(await within(screen.getByRole("navigation", { name: "Public docs" })).findByRole("link", { name: "Page two" }));
    await heading("Page two");
    expect(at).toBe("/acme/two");
  });

  it("a search result opens its page at the heading, also when that page is the one shown", async () => {
    const user = userEvent.setup();
    open("/acme/one");
    await heading("Page one");
    for (let i = 0; i < 2; i++) {
      const box = screen.getByRole("searchbox", { name: "Search these docs" });
      await user.clear(box);
      await user.type(box, "npm{Enter}");
      const results = await screen.findByRole("region", { name: "Search results" });
      await user.click(within(results).getByRole("link", { name: "With npm" }));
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
  const menu = () => within(screen.getByRole("navigation", { name: "Public docs" }));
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
    expect(await menuLinks()).toEqual(["Page one", "Page two"]);
    expect(screen.queryByRole("combobox", { name: "Language" })).toBeNull();
  });

  it("AC2: the menu has the page's language without its folder, the pages in no language and the APIs", async () => {
    const view = open("/duo/vi/start");
    await heading("Bắt đầu");
    expect(await menuLinks()).toEqual(["About", "Billing", "Bắt đầu", "Chỉ tiếng Việt"].sort());
    expect(menu().queryByText("Vietnamese folder")).toBeNull();
    expect(menu().queryByText("English folder")).toBeNull();
    view.unmount();
    open("/duo/en/only");
    await heading("English only");
    expect(await menuLinks()).toEqual(["About", "Billing", "English only", "Get started"]);
  });

  it("AC3: a search sends the current language", async () => {
    const user = userEvent.setup();
    const search = async () => {
      await user.type(screen.getByRole("searchbox", { name: "Search these docs" }), "npm{Enter}");
      await screen.findByRole("region", { name: "Search results" });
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
    const menu = within(screen.getByRole("navigation", { name: "Public docs" }));
    expect(menu.getByRole("link", { name: "Solo one" })).toHaveAttribute("href", "/one");
    expect(menu.getByRole("link", { name: "Billing" })).toHaveAttribute("href", "/api/billing");
    expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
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
