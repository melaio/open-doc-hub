// An environment's variables for a run (US-H1.5/AC1): Melaio's envScope (store/beequest.ts) and putVars
// (beequest/data.ts), without the Vault, which the hub doesn't have. The caller puts the secret values in first (the
// file keeps them empty); they come back as `secrets`, the values masked in the result.
import { envOf, type KV } from "@beepost-hub/format";

export const putVars = (l: KV[], env: Record<string, string>, secrets: string[]) => {
  for (const v of l) if (!v.off && v.key?.trim()) { env[v.key.trim()] = v.value ?? ""; if (v.secret && v.value) secrets.push(v.value); }
};

const envData = (data: unknown) => envOf({ id: "", kind: "env", name: "", data });

function profileOf(data: unknown, profile: string) {
  const p = envData(data).profiles?.find((x) => x.id === profile || x.name === profile);
  if (!p) throw new Error(`the environment has no profile “${profile}”`);
  return p;
}

/** The environment's variables, then its profile's (by id or name) over them; secrets: the secret values. */
export function envScope(data: unknown, profile?: string): { env: Record<string, string>; secrets: string[] } {
  const env: Record<string, string> = {}, secrets: string[] = [];
  putVars(envData(data).vars, env, secrets);
  if (profile) putVars(profileOf(data, profile).vars, env, secrets);
  return { env, secrets };
}

/** One profile's own variables (a flow step that runs as it). */
export function profileVars(data: unknown, profile: string): { vars: Record<string, string>; secrets: string[] } {
  const vars: Record<string, string> = {}, secrets: string[] = [];
  putVars(profileOf(data, profile).vars, vars, secrets);
  return { vars, secrets };
}
