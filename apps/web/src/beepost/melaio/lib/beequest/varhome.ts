// Where a {{variable}}'s value lives (US-P114.3.1): the scope that wins, as the hover card names it, the row a send
// reads, and that row with a new value — so editing it on the card changes what the next send uses.
import { lookup, type KV, type Scope } from "./model";

/** local: the session's bee.vars; login, vault: read from the Vault (not editable here); step: a flow run's result. */
export type VarScope = "local" | "profile" | "env" | "login" | "vault" | "collection" | "folder" | "step" | "dynamic";

export const SCOPE_LABEL: Record<VarScope, string> = {
  local: "Local", profile: "Profile", env: "Environment", login: "Vault login", vault: "Vault env set",
  collection: "Collection", folder: "Folder", step: "Step", dynamic: "Dynamic",
};

/** The row a send takes a name from in a list: the last one that's on with that key (putVars: a later row wins). */
export function rowOf(l: KV[] | undefined, name: string): KV | undefined {
  for (let i = (l?.length ?? 0) - 1; i >= 0; i--) { const v = l![i]; if (!v.off && v.key.trim() === name) return v; }
  return undefined;
}

/** The list with that row's value replaced, the rest as it is; the same list when no row has the name. */
export function setRow(l: KV[], name: string, value: string): KV[] {
  const r = rowOf(l, name);
  return r ? l.map((v) => (v === r ? { ...v, value } : v)) : l;
}

/** The closest folder or collection (up: the outermost first, as ancestors gives them) that sets name: the closer wins. */
export function boxVar<T>(up: { item: T; vars?: KV[] }[], name: string): { item: T; row: KV } | undefined {
  for (let i = up.length - 1; i >= 0; i--) { const row = rowOf(up[i].vars, name); if (row) return { item: up[i].item, row }; }
  return undefined;
}

/** A dotted name an earlier step gives ({{steps.login.body.token}}, {{login.body.token}}): that step and the value. */
export function stepVar(name: string, steps: Scope["steps"]): { step: string; value: unknown } | undefined {
  let k = name.trim();
  if (k.startsWith("bee.")) k = k.slice(4);
  const parts = k.split(".");
  const step = parts[0] === "steps" ? parts[1] : parts[0];
  if (!step || !Object.hasOwn(steps, step)) return undefined;
  const value = lookup(k, { vars: {}, env: {}, steps });
  return value === undefined ? undefined : { step, value };
}

/** A session variable's new value from the text typed: JSON again when it held an object or a number, else the text. */
export function localValue(old: unknown, text: string): unknown {
  if (old === undefined || typeof old === "string") return text;
  try { return JSON.parse(text); } catch { return text; }
}
