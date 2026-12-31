// US-H10.1 — the themes: System follows the OS, live (AC1); the toggle cycles, keeps the choice, is in each top bar and
// the choice is set before the first paint (AC2); the stylesheets give their colours a dark value (AC3).
import { readFileSync } from "node:fs";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { applyTheme, setTheme, storedTheme } from "./theme";
import { ThemeToggle } from "./ThemeToggle";

const shown = () => document.documentElement.dataset.theme;

/** An OS preference that can change while the page is open. */
function os(dark: boolean) {
  const listeners = new Set<() => void>();
  const query = {
    matches: dark,
    addEventListener: (_: string, f: () => void) => listeners.add(f),
    removeEventListener: (_: string, f: () => void) => listeners.delete(f),
  };
  vi.stubGlobal("matchMedia", () => query);
  return (next: boolean) => {
    query.matches = next;
    listeners.forEach((f) => f());
  };
}

afterEach(() => {
  applyTheme("light"); // stops following the OS
  localStorage.clear();
  delete document.documentElement.dataset.theme;
  vi.unstubAllGlobals();
});

describe("US-H10.1 themes", () => {
  it("AC1: System follows the OS preference, also when it changes while open", () => {
    const change = os(true);
    applyTheme(storedTheme());
    expect(shown()).toBe("dark");
    change(false);
    expect(shown()).toBe("light");
    change(true);
    expect(shown()).toBe("dark");
    setTheme("light");
    change(false);
    change(true);
    expect(shown()).toBe("light");
  });

  it("AC2: the toggle goes System, Light, Dark and keeps the choice", async () => {
    const user = userEvent.setup();
    render(<ThemeToggle />);
    await user.click(screen.getByRole("button", { name: "Theme: System" }));
    expect(shown()).toBe("light");
    expect(storedTheme()).toBe("light");
    await user.click(screen.getByRole("button", { name: "Theme: Light" }));
    expect(shown()).toBe("dark");
    expect(storedTheme()).toBe("dark");
    await user.click(screen.getByRole("button", { name: "Theme: Dark" }));
    expect(storedTheme()).toBe("system");
  });

  it.each([
    ["SCR-MANAGE-SHELL", "/w/w/manage/content"],
    ["SCR-WORKSPACE-LIST", "/"],
    ["SCR-GUIDE-DETAIL", "/w/w/guides"],
    ["SCR-APIREF-LIST", "/w/w/api"],
    ["SCR-PUBLIC-DOCS", "/acme/start"],
  ])("AC2: %s has the theme button in its top bar", async (_, path) => {
    const answers: Record<string, unknown> = {
      "/api/auth/me": { user: { id: "u1", email: "me@hub.test", name: "Me", admin: false, disabled: false, createdAt: "" }, csrfToken: "c" },
      "/api/workspaces": { workspaces: [{ name: "w", createdAt: "", role: "owner" }] },
    };
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const body = answers[new URL(String(input), "http://hub.test").pathname];
      return new Response(JSON.stringify(body ?? { error: "no mock" }), { status: body ? 200 : 404, headers: { "content-type": "application/json" } });
    });
    render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
    const button = await screen.findByRole("button", { name: "Theme: System" });
    expect(button.closest("header")).not.toBeNull();
  });

  it("AC2: index.html sets the theme in its head, before the first paint", () => {
    const head = readFileSync("index.html", "utf8").split("</head>")[0]!;
    const script = /<script>([\s\S]*?)<\/script>/.exec(head)?.[1];
    expect(script).toBeDefined();
    const visit = (dark: boolean, choice?: "light" | "dark") => {
      os(dark);
      localStorage.clear();
      if (choice) setTheme(choice);
      delete document.documentElement.dataset.theme;
      new Function(script!)();
      return shown();
    };
    expect(visit(true)).toBe("dark");
    expect(visit(false)).toBe("light");
    expect(visit(true, "light")).toBe("light");
    expect(visit(false, "dark")).toBe("dark");
  });
});

describe("US-H10.1/AC3 the dark colours", () => {
  const DARK = ':root[data-theme="dark"]';
  const LITERAL = /#[0-9a-f]{3,8}\b|rgba?\(/i;
  // Colours meant to be the same in both themes: tints and marks that show on either, white on red, the overlay's shade.
  const SAME = new Set([
    ".notify-count color", ".login-glow background", ".search-overlay background",
    ".img-view background", ".img-view-close background", ".img-view-close color", ".img-view-close:hover background",
    ".ep-url .mb background", ".ep-url .mb.post background", ".ep-url .mb.put background", ".ep-url .mb.patch background", ".ep-url .mb.delete background",
    ".ep-param background", ".ep-param border", ".api-list li:hover border",
    ".cm-draft blockquote border", ".cm-quote border", ".cm-mark background", ".cm-mark border", ".cm-mark.on background",
  ]);
  const rules = ["src/styles.css", "src/portal/portal.css"].flatMap((file) =>
    [...readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
      selectors: m[1]!.replace(/:not\([^)]*\)/g, "").split(",").map((s) => s.trim()),
      props: m[2]!.split(";").filter((d) => d.includes(":")).map((d) => [d.slice(0, d.indexOf(":")).trim(), d.slice(d.indexOf(":") + 1).trim()] as const),
    })));
  const tokens = (selector: string) =>
    new Map(rules.filter((r) => r.selectors.includes(selector)).flatMap((r) => r.props).filter(([p, v]) => p.startsWith("--") && LITERAL.test(v)));

  it("gives every colour token a dark value", () => {
    const light = tokens(":root");
    const dark = tokens(DARK);
    expect(light.size).toBeGreaterThan(20);
    expect([...light].filter(([name, value]) => !dark.has(name) || dark.get(name) === value)).toEqual([]);
  });

  it("gives every colour written outside the tokens a dark one", () => {
    const family = (prop: string) => /^(color|background|border)(?!-radius)/.exec(prop)?.[1];
    const coloured = (dark: boolean) => rules.flatMap((r) => r.selectors.filter((s) => s.startsWith(DARK) === dark).flatMap((s) =>
      r.props.filter(([p, v]) => family(p) && (dark || LITERAL.test(v))).map(([p]) => `${s.replace(DARK, "").trim()} ${family(p)}`)));
    const dark = new Set(coloured(true));
    expect(coloured(false).filter((c) => !dark.has(c) && !SAME.has(c))).toEqual([]);
  });
});
