// US-H10.3 — SCR-ADMIN-BRANDING against a mocked hub (AC3), and which logo and favicon each screen shows (AC4, AC5).
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const LOGO = `data:image/png;base64,${btoa("logo")}`;
const ICO = `data:image/x-icon;base64,${btoa("icon")}`;
const SITE_ICON = `data:image/png;base64,${btoa("site")}`;

let admin: boolean;
let signedIn: boolean;
let hubBrand: { logo: string | null; favicon: string | null; updatedAt: string | null };
let siteIcon: string | null;
let sent: unknown[];

beforeEach(() => {
  admin = true;
  signedIn = true;
  hubBrand = { logo: null, favicon: null, updatedAt: null };
  siteIcon = null;
  sent = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const { pathname } = new URL(String(input), "http://hub.test");
    if (pathname === "/api/hub/brand") {
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body));
        sent.push(body);
        hubBrand = { ...body, updatedAt: "2026-12-30T00:00:00Z" };
      }
      return reply(200, hubBrand);
    }
    if (pathname === "/api/auth/me" && signedIn) {
      return reply(200, { user: { id: "u1", email: "me@hub.test", name: "Me", admin, disabled: false, createdAt: "" }, csrfToken: "c" });
    }
    if (pathname === "/api/public/acme") {
      return reply(200, { site: "acme", guides: [], pages: {}, apis: [], brand: { color: null, logo: null, favicon: siteIcon, title: "Acme Docs", updatedAt: null } });
    }
    return reply(pathname === "/api/auth/me" ? 401 : 404, { error: "no mock" });
  }));
});
afterEach(() => vi.unstubAllGlobals());

const open = (path: string) => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
const favicon = () => document.head.querySelector('link[rel="icon"]');

describe("US-H10.3 hub branding", () => {
  it("AC3: an org admin uploads the logo and favicon, and the app shows them at once", async () => {
    const user = userEvent.setup();
    const { container } = open("/admin/branding");
    const save = await screen.findByRole("button", { name: "Save branding" });
    await waitFor(() => expect(save).toBeEnabled());
    expect(container.querySelector('[data-screen-id="SCR-ADMIN-BRANDING"]')).not.toBeNull();
    expect(favicon()).toHaveAttribute("href", "/favicon.svg");

    await user.upload(screen.getByLabelText("Logo file"), new File(["logo"], "logo.png", { type: "image/png" }));
    expect(await screen.findByAltText("Logo preview")).toHaveAttribute("src", LOGO);
    // An .ico file with no type is still sent as an icon.
    await user.upload(screen.getByLabelText("Favicon file"), new File(["icon"], "favicon.ico"));
    expect(await screen.findByAltText("Favicon preview")).toHaveAttribute("src", ICO);
    await user.click(save);

    expect(await screen.findByRole("status")).toHaveTextContent("Saved.");
    expect(sent).toEqual([{ logo: LOGO, favicon: ICO }]);
    await waitFor(() => expect(favicon()).toHaveAttribute("href", ICO));
    expect(favicon()).toHaveAttribute("type", "image/x-icon");
    expect(container.querySelector(".topbar .logo img")).toHaveAttribute("src", LOGO);
  });

  it("AC3: a file over 100 KB is refused", async () => {
    const user = userEvent.setup();
    open("/admin/branding");
    await user.upload(await screen.findByLabelText("Favicon file"), new File([new Uint8Array(100 * 1024 + 1)], "big.png", { type: "image/png" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The favicon must be 100 KB at most.");
    expect(screen.queryByAltText("Favicon preview")).toBeNull();
  });

  it("AC3: another user can't change them", async () => {
    admin = false;
    open("/admin/branding");
    expect(await screen.findByText(/Only an org admin/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Logo file")).toBeNull();
  });

  it("AC5: the sign-in page shows the hub's logo and favicon", async () => {
    signedIn = false;
    hubBrand = { logo: LOGO, favicon: ICO, updatedAt: "2026-12-30T00:00:00Z" };
    const { container } = open("/login");
    await waitFor(() => expect(container.querySelector(".login-brand img")).toHaveAttribute("src", LOGO));
    expect(favicon()).toHaveAttribute("href", ICO);
  });

  it.each([["its own favicon", SITE_ICON, SITE_ICON], ["the hub's when it has none", null, ICO]])("AC4: a public site shows %s", async (_, own, want) => {
    signedIn = false;
    siteIcon = own;
    hubBrand = { logo: LOGO, favicon: ICO, updatedAt: "2026-12-30T00:00:00Z" };
    open("/acme");
    const link = await screen.findByRole("link", { name: "Acme Docs" });
    await waitFor(() => expect(link.querySelector("img")).toHaveAttribute("src", LOGO));
    await waitFor(() => expect(favicon()).toHaveAttribute("href", want));
  });
});
