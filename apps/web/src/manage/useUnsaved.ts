// US-H7.2/AC3: asks before unsaved changes are lost: on a link or any other navigation in the app, on Back and Forward,
// and when the tab closes. The app's router is a BrowserRouter, which has no useBlocker, so this wraps its navigator.
import { useContext, useLayoutEffect } from "react";
import { UNSAFE_NavigationContext } from "react-router-dom";

const LEAVE = "This page has unsaved changes. Leave it and lose them?";

/** The router's place in the browser history, which it keeps in the entry's state. */
const indexOf = (state: unknown): number | undefined => {
  const idx = (state as { idx?: unknown } | null)?.idx;
  return typeof idx === "number" ? idx : undefined;
};

// Set while there are unsaved changes. The listener is added when this module loads, before the router adds its own:
// Chromium calls a window's popstate listeners in the order they were added, capture or not.
let onPop: ((e: PopStateEvent) => void) | undefined;
window.addEventListener("popstate", (e) => onPop?.(e));

export function useUnsaved(dirty: boolean): void {
  const { navigator } = useContext(UNSAFE_NavigationContext);
  // A layout effect: no moment in which the page shows the change and leaving it doesn't ask.
  useLayoutEffect(() => {
    if (!dirty) return;

    const { push, replace } = navigator;
    navigator.push = (...args) => { if (window.confirm(LEAVE)) push(...args); };
    navigator.replace = (...args) => { if (window.confirm(LEAVE)) replace(...args); };

    const { pathname, href } = window.location;
    const state: unknown = window.history.state;
    let undoing = false;
    onPop = (e) => {
      if (undoing) {
        undoing = false;
        e.stopImmediatePropagation();
        return;
      }
      // An anchor in the preview, or a confirmed move.
      if (window.location.pathname === pathname || window.confirm(LEAVE)) return;
      e.stopImmediatePropagation();
      const here = indexOf(state);
      const there = indexOf(window.history.state);
      if (here !== undefined && there !== undefined && here !== there) {
        undoing = true;
        window.history.go(here - there);
      } else {
        window.history.pushState(state, "", href);
      }
    };
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onUnload);
    return () => {
      navigator.push = push;
      navigator.replace = replace;
      onPop = undefined;
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [dirty, navigator]);
}
