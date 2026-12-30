// Hub stand-in for Melaio's vault store (melaio-one/frontend/src/store/vault.ts): the hub has no vault, so the list
// is empty; copyCleared copies a value and clears the clipboard 30 s later, as Melaio does.
import { create } from "zustand";
import type { VaultEntry, VaultKind } from "../lib/types";
import { useApp } from "./app";

export const useVault = create<{ list: VaultEntry[]; loaded: boolean }>(() => ({ list: [], loaded: true }));

export const byKind = (l: VaultEntry[], k: VaultKind): VaultEntry[] => l.filter((e) => e.kind === k);

export async function copyCleared(s: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(s);
    useApp.getState().notify(`Copied ${what} — cleared from the clipboard in 30 s`);
    setTimeout(() => {
      void navigator.clipboard.readText().then((c) => { if (c === s) void navigator.clipboard.writeText(""); }).catch(() => undefined);
    }, 30_000);
  } catch (e) {
    useApp.getState().fail(e);
  }
}
