// Small helpers shared by the screens.
import { useEffect, useState, type DependencyList } from "react";
import * as api from "./api";

export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const RANK: Record<api.Role, number> = { viewer: 0, editor: 1, owner: 2 };
/** Whether `role` is at least `min` (the hub checks it again on every call). */
export const atLeast = (role: api.Access | null | undefined, min: api.Role): boolean => !!role && role !== "reader" && RANK[role] >= RANK[min];

export interface Loaded<T> { data?: T; error?: string; reload(): void }

/** Runs `load` when `deps` change or on reload(); keeps the last data until the next answer. */
export function useLoad<T>(load: () => Promise<T>, deps: DependencyList): Loaded<T> {
  const [state, setState] = useState<{ data?: T; error?: string }>({});
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    load().then(
      (data) => { if (live) setState({ data }); },
      (e: unknown) => { if (live) setState({ error: messageOf(e) }); },
    );
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { ...state, reload: () => setTick((t) => t + 1) };
}

/** The workspace `ws` with the user's role in it (API-WORKSPACE-LIST). */
export function useWorkspace(ws: string): Loaded<api.Workspace> {
  return useLoad(async () => {
    const found = (await api.listWorkspaces()).find((w) => w.name === ws);
    if (!found) throw new api.ApiError(404, `no workspace ${ws}`);
    return found;
  }, [ws]);
}

/** "2 h ago", "3 d ago", or the date. */
export function ago(iso: string | undefined, now = Date.now()): string {
  if (!iso) return "";
  const s = (now - Date.parse(iso)) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString();
}
