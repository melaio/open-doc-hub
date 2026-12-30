// US-H10.1: the UI's light and dark themes. The reader picks System, Light or Dark (ThemeToggle); the choice is kept in
// this browser (localStorage) and set as data-theme="light|dark" on <html>, which styles.css reads. System follows the
// OS preference, live.
export type Theme = "system" | "light" | "dark";
export const THEMES: readonly Theme[] = ["system", "light", "dark"];
const KEY = "odh-theme";
const DARK = "(prefers-color-scheme: dark)";

export function storedTheme(): Theme {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

const systemDark = (): boolean => window.matchMedia?.(DARK).matches ?? false;
export const resolvedTheme = (t: Theme): "light" | "dark" => (t === "system" ? (systemDark() ? "dark" : "light") : t);

let stop: (() => void) | undefined;

/** Sets <html data-theme>; with System, again each time the OS preference changes. */
export function applyTheme(t: Theme): void {
  document.documentElement.dataset.theme = resolvedTheme(t);
  stop?.();
  stop = undefined;
  if (t !== "system") return;
  const query = window.matchMedia?.(DARK);
  if (!query?.addEventListener) return;
  const changed = () => {
    document.documentElement.dataset.theme = resolvedTheme("system");
  };
  query.addEventListener("change", changed);
  stop = () => query.removeEventListener("change", changed);
}

/** The reader's choice, kept for the next visit and applied now. */
export function setTheme(t: Theme): void {
  try {
    if (t === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, t);
  } catch {
    // storage refused (private mode): the choice lasts this page only
  }
  applyTheme(t);
}
