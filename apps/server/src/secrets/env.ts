// Env notebooks and their secrets (US-H1.4; spec H1 decision of 2026-11-30): a variable is secret when it, or a
// variable of the same name in any profile, has `secret: true` (Melaio's envForFile). Its value lives in the secret
// store; the file keeps `value: ""` and `secret: true`, exactly as envForFile writes it.
import { editBeepostData, envForFile, type KV, type NotebookFile } from "@beepost-hub/format";
import { HubError } from "../storage/errors";

/** A secret's place: a variable of the env's own `vars` (profile "") or of one profile (its id). */
export interface SecretRef { profile: string; name: string }
export interface SecretValue extends SecretRef { value: string }
/** What API-SECRET-LIST shows of a secret: never its value (AC4). */
export interface SecretInfo { name: string; profile?: string; set: boolean }

export const MAX_SECRET_BYTES = 64 * 1024;
export const refKey = (r: SecretRef): string => `${r.profile}\0${r.name}`;
export const refLabel = (r: SecretRef): string => (r.profile ? `${r.profile}/${r.name}` : r.name);
export const sameRef = (a: SecretRef, b: SecretRef): boolean => a.profile === b.profile && a.name === b.name;
export const infoOf = (r: SecretRef, set: boolean): SecretInfo => ({ name: r.name, ...(r.profile ? { profile: r.profile } : {}), set });

/** The request body's `{ name, profile? }`; 400 when it isn't one. */
export function refOf(body: unknown): SecretRef {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const name = b.name;
  const profile = b.profile ?? "";
  if (typeof name !== "string" || !name.trim() || name.length > 256) throw new HubError(400, "name must be the variable's name");
  if (typeof profile !== "string" || profile.length > 256) throw new HubError(400, "profile must be a profile id");
  return { profile, name };
}

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const varsOf = (v: unknown): KV[] => (Array.isArray(v) ? v.filter((x): x is KV => object(x) && typeof x.key === "string") : []);

/** The env's beepost cell data; undefined for a request or a flow. */
function envData(nb: NotebookFile): Record<string, unknown> | undefined {
  if (nb.kind !== "env") return undefined;
  const data = nb.cells.find((c) => c.kind === "beepost")?.data;
  return object(data) ? data : {};
}

/** The env's own vars (profile "") and each profile's. */
function lists(data: Record<string, unknown>): { profile: string; vars: KV[] }[] {
  const profiles = Array.isArray(data.profiles) ? data.profiles.filter(object) : [];
  return [{ profile: "", vars: varsOf(data.vars) }, ...profiles.map((p) => ({ profile: String(p.id ?? ""), vars: varsOf(p.vars) }))];
}

/** The names envForFile treats as secret: any variable, in vars or a profile, with `secret` set. */
const secretNames = (all: { vars: KV[] }[]): Set<string> => new Set(all.flatMap((l) => l.vars).filter((v) => v.secret).map((v) => v.key));

/**
 * US-H3.5 (API-ENV-LIST): every variable of the env — its own vars (profile ""), then each profile's — secret by
 * envForFile's rule; plainSet when a plain one has a value. Never a value.
 */
export function envVariables(nb: NotebookFile): { profile: string; name: string; secret: boolean; plainSet: boolean }[] {
  const data = envData(nb);
  if (!data) return [];
  const all = lists(data);
  const names = secretNames(all);
  return all.flatMap((l) => l.vars.map((v) => ({
    profile: l.profile, name: v.key, secret: names.has(v.key), plainSet: !names.has(v.key) && typeof v.value === "string" && v.value !== "",
  })));
}

/** US-H3.5: the env's profiles, their id and name. */
export function envProfiles(nb: NotebookFile): { id: string; name: string }[] {
  const data = envData(nb);
  const profiles = data && Array.isArray(data.profiles) ? data.profiles.filter(object) : [];
  return profiles.map((p) => ({ id: String(p.id ?? ""), name: typeof p.name === "string" && p.name ? p.name : String(p.id ?? "") }));
}

/** The env's secret variables, in file order (AC4: API-SECRET-LIST). */
export function secretRefs(nb: NotebookFile): SecretRef[] {
  const data = envData(nb);
  if (!data) return [];
  const all = lists(data);
  const names = secretNames(all);
  const out = new Map<string, SecretRef>();
  for (const l of all) {
    for (const v of l.vars) if (names.has(v.key)) out.set(refKey({ profile: l.profile, name: v.key }), { profile: l.profile, name: v.key });
  }
  return [...out.values()];
}

/**
 * AC2, AC3: an env file whose secret variables hold values (or lack `secret: true`), rewritten as Melaio's envForFile
 * writes it (only the beepost cell's data changes), and the values taken out of it. Undefined when the file is already
 * clean or isn't an env, so its bytes stay as they are.
 */
export function cleanEnv(text: string, nb: NotebookFile): { text: string; moved: SecretValue[] } | undefined {
  const data = envData(nb);
  if (!data) return undefined;
  const all = lists(data);
  const names = secretNames(all);
  const dirty = all.some((l) => l.vars.some((v) => names.has(v.key) && (v.value !== "" || v.secret !== true)));
  if (!dirty) return undefined;
  const moved = all.flatMap((l) => l.vars
    .filter((v) => names.has(v.key) && typeof v.value === "string" && v.value !== "")
    .map((v) => ({ profile: l.profile, name: v.key, value: v.value })));
  let next: string;
  try {
    next = editBeepostData(text, (d) => envForFile(d) as Record<string, unknown>);
  } catch {
    throw new HubError(422, "the environment's variables can't be read");
  }
  return { text: next, moved };
}

/** AC1, AC2: the data with variable `ref.name` of `ref.profile` (added when missing) marked `secret: true`; 404 for an unknown profile. */
export function markSecret(data: Record<string, unknown>, ref: SecretRef): Record<string, unknown> {
  const mark = (vars: unknown): unknown[] => {
    const list: unknown[] = Array.isArray(vars) ? [...vars] : [];
    const at = list.findIndex((v) => object(v) && v.key === ref.name);
    if (at < 0) list.push({ key: ref.name, value: "", secret: true });
    else list[at] = { ...(list[at] as KV), secret: true };
    return list;
  };
  if (!ref.profile) return { ...data, vars: mark(data.vars) };
  const profiles: unknown[] = Array.isArray(data.profiles) ? data.profiles : [];
  if (!profiles.some((p) => object(p) && p.id === ref.profile)) throw new HubError(404, `no profile ${ref.profile} in this environment`);
  return { ...data, profiles: profiles.map((p) => (object(p) && p.id === ref.profile ? { ...p, vars: mark(p.vars) } : p)) };
}
