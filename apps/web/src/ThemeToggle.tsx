// US-H10.1/AC2: the theme button of the top bars: System → Light → Dark, the icon showing the one in use.
import { useState } from "react";
import { MonitorIcon, MoonIcon, SunIcon } from "./Icon";
import { setTheme, storedTheme, THEMES, type Theme } from "./theme";

const LABEL: Record<Theme, string> = { system: "System", light: "Light", dark: "Dark" };

export function ThemeToggle() {
  const [theme, set] = useState<Theme>(storedTheme);
  const next = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length]!;
  const Icon = theme === "dark" ? MoonIcon : theme === "light" ? SunIcon : MonitorIcon;
  return (
    <button
      type="button"
      className="btn ghost icon-btn theme-btn"
      aria-label={`Theme: ${LABEL[theme]}`}
      title={`Theme: ${LABEL[theme]} (click for ${LABEL[next]})`}
      onClick={() => {
        setTheme(next);
        set(next);
      }}
    >
      <Icon />
    </button>
  );
}
