// US-H10.2 — SCR-WORKSPACE-SETTINGS's Branding section against a mocked hub (AC3), and the brand on the portal and
// the public site (AC4).
import { readFileSync } from "node:fs";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { brandProps } from "../brand";
import { BrandSettings } from "./BrandSettings";

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const LOGO = `data:image/png;base64,${btoa("logo")}`;
let sent: unknown[];

beforeEach(() => {
  sent = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const { pathname } = new URL(String(input), "http://hub.test");
    if (pathname !== "/api/workspaces/w/brand") return reply(404, { error: "no mock" });
    if (init?.method === "PUT") {
      const body = JSON.parse(String(init.body));
      sent.push(body);
      return reply(200, { ...body, updatedAt: "2026-12-20T00:00:00Z" });
    }
    return reply(200, { color: null, logo: null, favicon: null, title: null, updatedAt: null });
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe("US-H10.2 branding", () => {
  it("AC3: an owner saves the site name and brand colour", async () => {
    const user = userEvent.setup();
    render(<BrandSettings ws="w" />);
    const save = await screen.findByRole("button", { name: "Save branding" });
    await waitFor(() => expect(save).toBeEnabled());
    await user.type(screen.getByLabelText("Site name"), "Acme Docs");
    await user.type(screen.getByLabelText("Brand colour hex"), "#ff6600");
    await user.click(save);
    expect(await screen.findByRole("status")).toHaveTextContent("Saved.");
    expect(sent).toEqual([{ title: "Acme Docs", color: "#ff6600", logo: null, favicon: null }]);
  });

  it("AC3: a logo file is previewed, removed and saved; the colour goes back to the default", async () => {
    const user = userEvent.setup();
    render(<BrandSettings ws="w" />);
    const save = await screen.findByRole("button", { name: "Save branding" });
    await waitFor(() => expect(save).toBeEnabled());
    const file = screen.getByLabelText("Logo file");
    await user.upload(file, new File([new Uint8Array(100 * 1024 + 1)], "big.png", { type: "image/png" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("100 KB at most");
    expect(screen.queryByAltText("Logo preview")).toBeNull();
    await user.upload(file, new File(["logo"], "logo.png", { type: "image/png" }));
    expect(await screen.findByAltText("Logo preview")).toHaveAttribute("src", LOGO);
    await user.type(screen.getByLabelText("Brand colour hex"), "#ff6600");
    await user.click(screen.getByRole("button", { name: "Default colour" }));
    await user.click(save);
    await waitFor(() => expect(sent).toEqual([{ title: null, color: null, logo: LOGO, favicon: null }]));
    // The mocked hub still answers no brand, so the reload clears the form: pick the logo again.
    await waitFor(() => expect(screen.queryByAltText("Logo preview")).toBeNull());
    await user.upload(file, new File(["logo"], "again.png", { type: "image/png" }));
    await user.click(await screen.findByRole("button", { name: "Remove logo" }));
    expect(screen.queryByAltText("Logo preview")).toBeNull();
    await user.click(save);
    await waitFor(() => expect(sent[1]).toEqual({ title: null, color: null, logo: null, favicon: null }));
  });

  it("US-H10.3/AC4: an owner uploads and saves the workspace's favicon", async () => {
    const user = userEvent.setup();
    render(<BrandSettings ws="w" />);
    const save = await screen.findByRole("button", { name: "Save branding" });
    await waitFor(() => expect(save).toBeEnabled());
    await user.upload(screen.getByLabelText("Favicon file"), new File(["logo"], "icon.png", { type: "image/png" }));
    expect(await screen.findByAltText("Favicon preview")).toHaveAttribute("src", LOGO);
    await user.click(save);
    await waitFor(() => expect(sent).toEqual([{ title: null, color: null, logo: null, favicon: LOGO }]));
  });

  it("AC3: the colour picker sets the colour that is saved", async () => {
    const user = userEvent.setup();
    render(<BrandSettings ws="w" />);
    const save = await screen.findByRole("button", { name: "Save branding" });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.change(screen.getByLabelText("Brand colour"), { target: { value: "#123456" } });
    expect(screen.getByLabelText("Brand colour hex")).toHaveValue("#123456");
    await user.click(save);
    await waitFor(() => expect(sent).toEqual([{ title: null, color: "#123456", logo: null, favicon: null }]));
  });

  it.each(["owner", "editor"])("AC3: SCR-WORKSPACE-SETTINGS shows Branding to owners only (%s)", async (role) => {
    const answers: Record<string, unknown> = {
      "/api/auth/me": { user: { id: "u1", email: "me@hub.test", name: "Me", admin: false, disabled: false, createdAt: "" }, csrfToken: "c" },
      "/api/workspaces": { workspaces: [{ name: "w", createdAt: "", role }] },
    };
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const body = answers[new URL(String(input), "http://hub.test").pathname];
      return reply(body ? 200 : 404, body ?? { error: "no mock" });
    });
    render(<MemoryRouter initialEntries={["/w/w/manage/settings"]}><App /></MemoryRouter>);
    if (role === "owner") {
      expect(await screen.findByRole("region", { name: "Branding" })).toBeInTheDocument();
    } else {
      expect(await screen.findByText(/Only owners of this workspace/)).toBeInTheDocument();
      expect(screen.queryByRole("region", { name: "Branding" })).toBeNull();
    }
  });

  it("AC4: the portal takes the colour, with readable text on it", () => {
    expect(brandProps(null)).toEqual({ className: "portal" });
    expect(brandProps({ color: "#ff6600", logo: null, favicon: null, title: null, updatedAt: null })).toEqual({ className: "portal branded", style: { "--ws-brand": "#ff6600", "--on-brand": "#ffffff" } });
    expect(brandProps({ color: "#ffee88", logo: null, favicon: null, title: null, updatedAt: null }).style).toMatchObject({ "--on-brand": "#0d1117" });
  });

  it.each([
    ["SCR-GUIDE-DETAIL", "/w/w/guides"],
    ["SCR-APIREF-PICKER", "/w/w/api"],
    ["SCR-APIREF-OVERVIEW", "/w/w/c/billing/api"],
    ["SCR-APIREF-ENDPOINT", "/w/w/c/billing/api/listInvoices"],
    ["SCR-PUBLIC-DOCS", "/acme/start"],
  ])("AC4: %s shows the logo, name and colour", async (id, path) => {
    const brand = { color: "#ffee88", logo: LOGO, title: "Acme Docs", updatedAt: "2026-12-20T00:00:00Z" };
    const answers: Record<string, unknown> = {
      "/api/auth/me": { user: { id: "u1", email: "me@hub.test", name: "Me", admin: false, disabled: false, createdAt: "" }, csrfToken: "c" },
      "/api/workspaces": { workspaces: [{ name: "w", createdAt: "", role: "owner" }] },
      "/api/workspaces/w/brand": brand,
      "/api/public/acme": { site: "acme", guides: [], pages: {}, apis: [], brand },
    };
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const body = answers[new URL(String(input), "http://hub.test").pathname];
      return reply(body ? 200 : 404, body ?? { error: "no mock" });
    });
    render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
    const link = await screen.findByRole("link", { name: "Acme Docs" });
    expect(link.closest("header")).toHaveClass("portal-top");
    expect(link.querySelector("img")).toHaveAttribute("src", LOGO);
    const portal = link.closest<HTMLElement>(".portal")!;
    expect(portal.closest("[data-screen-id]")).toHaveAttribute("data-screen-id", id);
    expect(portal).toHaveClass("branded");
    expect(portal.style.getPropertyValue("--ws-brand")).toBe("#ffee88");
    expect(portal.style.getPropertyValue("--on-brand")).toBe("#0d1117");
  });

  it("AC4: the accents come from the brand colour in both themes", () => {
    const css = readFileSync("src/portal/portal.css", "utf8");
    const rule = (selector: string) => css.split("\n").find((l) => l.startsWith(`${selector} {`)) ?? "";
    expect(rule(".portal.branded")).toContain("--brand: var(--ws-brand)");
    for (const selector of [".portal.branded", ':root[data-theme="dark"] .portal.branded']) {
      expect(rule(selector)).toMatch(/--brand-deep: color-mix\([^;]*var\(--ws-brand\)/);
      expect(rule(selector)).toMatch(/--brand-soft: color-mix\([^;]*var\(--ws-brand\)/);
    }
    // The hub's green written out would stay green under a workspace's colour.
    expect(css.split("\n").filter((l) => /rgba?\(\s*43,\s*136,\s*97|#2b8861/i.test(l))).toEqual([]);
  });
});
