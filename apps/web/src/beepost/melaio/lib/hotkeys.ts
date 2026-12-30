// Hub stand-in for Melaio's hotkeys (melaio-one/frontend/src/lib/hotkeys.ts): key glyphs and the gm:key listener.
// The hub has no keymap, so an action shows no shortcut (shortcutOf is "").
import { useEffect, useRef } from "react";

export type Hotkey = string;

const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const MAC_GLYPH: Record<string, string> = { mod: "⌘", cmd: "⌘", ctrl: "⌃", alt: "⌥", shift: "⇧", enter: "↩", escape: "⎋", backspace: "⌫", tab: "⇥", up: "↑", down: "↓", left: "←", right: "→" };
const WORD: Record<string, string> = { mod: "Ctrl", cmd: "Win", ctrl: "Ctrl", alt: "Alt", shift: "Shift", enter: "Enter", escape: "Esc", backspace: "Backspace", tab: "Tab", up: "Up", down: "Down", left: "Left", right: "Right" };

const part = (k: string): string => {
  const key = k.toLowerCase();
  const known = MAC ? MAC_GLYPH[key] : WORD[key];
  return known ?? (k.length === 1 ? k.toUpperCase() : k[0].toUpperCase() + k.slice(1));
};

/** "shift+enter" → "⇧↩" on macOS, "Shift+Enter" elsewhere; a chord ("mod+k v") reads "⌘K then V". */
export function keyGlyph(s: string): string {
  return s.trim().split(/\s+/).map((step) => step.split("+").filter(Boolean).map(part).join(MAC ? "" : "+")).join(" then ");
}

/** The hub's keymap: only what Melaio's Beepost pages listen for. */
const KEYS: Record<string, string> = { save: "mod+s" };

export const shortcutOf = (id: Hotkey, _which = 0): string => (KEYS[id] ? keyGlyph(KEYS[id]) : "");

export function withKey(text: string, id: Hotkey, which = 0): string {
  const k = shortcutOf(id, which);
  return k ? `${text} (${k})` : text;
}

export function modGlyph(mod: "ctrl" | "alt" | "shift" | "mod" | "cmd"): string {
  return MAC ? MAC_GLYPH[mod] : WORD[mod];
}

/** The hub shows one screen at a time: always on screen. */
export const useShown = (): boolean => true;

/** While the screen is mounted: ⌘S / Ctrl+S sent as Melaio's "save" hotkey (gm:key); when a page takes it, the
 *  browser's own Save page doesn't open. */
export function useKeyBridge(): void {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const mod = MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (!mod || e.altKey || e.shiftKey || e.key.toLowerCase() !== "s") return;
      const taken = !window.dispatchEvent(new CustomEvent<Hotkey>("gm:key", { detail: "save", cancelable: true }));
      if (taken) e.preventDefault();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);
}

export function useHotkey(fn: (k: Hotkey, e: CustomEvent<Hotkey>) => void): void {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const h = (e: Event) => ref.current((e as CustomEvent<Hotkey>).detail, e as CustomEvent<Hotkey>);
    window.addEventListener("gm:key", h);
    return () => window.removeEventListener("gm:key", h);
  }, []);
}
