// The parts of melaio-one/frontend/src/lib/beequest/model.ts the notebook format needs (US-H1.1):
// KV, EnvData, EnvProfile and envOf, as Melaio writes them.
import type { BeeItem } from "./types";

export interface KV { key: string; value: string; off?: boolean; /** environments: a password or token — hidden on screen, masked in the history */ secret?: boolean }

/** An environment: variables, and optionally a Vault env set whose values come from the Keychain. */
export interface EnvData {
  vars: KV[];
  vault?: string;
  /** Accounts (admin, user…) that override some variables — username, password; one is in use, or a flow step picks its own. */
  profiles?: EnvProfile[];
  /** Labelled production: the active security packs refuse to run on it, with no bypass. */
  production?: boolean;
}
/** login: a Vault login's id — its user fills {{username}} and its password {{password}} (read from the Vault when sent;
 *  the profile's own variables still win). */
export interface EnvProfile { id: string; name: string; vars: KV[]; login?: string }

export const envOf = (it?: BeeItem): EnvData => { const d = (it?.data ?? {}) as Partial<EnvData>; return { ...d, vars: d.vars ?? [], profiles: d.profiles ?? [] }; };
