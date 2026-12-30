// Hub stand-in for Melaio's app store (melaio-one/frontend/src/store/app.ts): only what Beepost's screens call —
// toasts (notify, fail), confirm, the Beepost layout settings (kept in localStorage) and go (opening another item,
// which SCR-BEEPOST-TOOL handles through onGo).
import { create } from "zustand";
import { errMsg, isCancelled } from "../lib/ipc";
import type { BeepostLayout, PatchOf } from "../lib/types";

export interface ToastAction { label: string; run(): void }
export interface Toast { id: number; msg: string; error?: boolean; actions?: ToastAction[]; ms?: number }
export type View = { kind: string; [key: string]: unknown };
export interface HubSettings { beepost?: { layout?: BeepostLayout } }
export interface ConfirmOpts { title: string; body?: string; ok?: string; cancel?: string; danger?: boolean }

interface AppState {
  settings?: HubSettings;
  /** Melaio's open dialog; the hub's confirm is the browser's, so none is ever open. */
  dialog?: unknown;
  toasts: Toast[];
  notify(msg: string, actions?: ToastAction[], ms?: number): void;
  fail(e: unknown): void;
  dismiss(id: number): void;
  confirm(opts: ConfirmOpts): Promise<boolean>;
  saveSettings(patch: PatchOf<HubSettings>): Promise<boolean>;
  go(v: View): void;
  /** Set by SCR-BEEPOST-TOOL: how go() opens a view there. */
  onGo?: (v: View) => void;
}

const SETTINGS_KEY = "beepost-hub:melaio-settings";
const readSettings = (): HubSettings => {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") as HubSettings;
  } catch {
    return {};
  }
};

/** A PatchOf applied: objects merged key by key, null drops a key, anything else replaces it. */
function merge<T>(base: T, patch: unknown): T {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return patch as T;
  const out: Record<string, unknown> = { ...(base && typeof base === "object" ? (base as Record<string, unknown>) : {}) };
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    if (v === null) delete out[k];
    else if (v !== undefined) out[k] = v && typeof v === "object" && !Array.isArray(v) ? merge(out[k], v) : v;
  }
  return out as T;
}

let next = 1;

export const useApp = create<AppState>((set, get) => ({
  settings: readSettings(),
  dialog: undefined,
  toasts: [],
  notify: (msg, actions, ms) => set((s) => ({ toasts: [...s.toasts, { id: next++, msg, actions: actions?.length ? actions : undefined, ms }] })),
  fail: (e) => {
    if (isCancelled(e)) return;
    set((s) => ({ toasts: [...s.toasts, { id: next++, msg: errMsg(e), error: true }] }));
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  confirm: async (o) => window.confirm(o.body ? `${o.title}\n\n${o.body}` : o.title),
  saveSettings: async (patch) => {
    const settings = merge(get().settings ?? {}, patch);
    set({ settings });
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // private mode: kept for this page only
    }
    return true;
  },
  go: (v) => {
    const on = get().onGo;
    if (on) on(v);
    else get().notify("That opens in Melaio, not on the hub");
  },
}));
