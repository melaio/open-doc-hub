// US-H1.5/AC3: a case run by the hub's runner, and Melaio's golden result as the hub shows it (its secret values
// masked: the hub masks every result, AC7; Melaio masks only its history).
import { readFileSync } from "node:fs";
import { maskSecrets, runNotebook, type NetGuard } from "../src";
import { GOLDEN_FILE, record, type Case, type Recorded } from "./cases";

/** golden/melaio-run.json, written by `pnpm golden` from Melaio's beequest/run.ts. */
export const golden = (): Record<string, Recorded[]> => JSON.parse(readFileSync(GOLDEN_FILE, "utf8")) as Record<string, Recorded[]>;

export async function hubRecord(c: Case, net: NetGuard, origin: string): Promise<Recorded[]> {
  const r = await runNotebook({ target: c.target, items: c.items, env: c.env, secrets: c.secrets, net });
  return r.steps.map((s) => record(s, origin));
}

export function melaioMasked(steps: Recorded[], c: Case): Recorded[] {
  const secrets = [...c.secrets, ...steps.flatMap((s) => s.secrets ?? [])];
  return maskSecrets(steps.map(({ secrets: _secrets, ...s }) => s), secrets);
}
