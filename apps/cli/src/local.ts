// Local files (US-H1.7/AC2): a request or flow notebook run on this machine by packages/runner, as the hub runs it
// (US-H1.5): the same {{variables}}, scripts and flows. A flow's request steps name their notebooks repo:<path from the
// collection's folder> (--root, default the notebook's folder), as Melaio and the hub do. An env file keeps its secret
// values empty, as Melaio writes it (envForFile): BEEPOST_SECRET_<KEY> fills them in.
import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { itemIdOf, notebookItem, readNotebook, type BeeItem, type NotebookFile } from "@beepost-hub/format";
import { NetGuard, envScope, profileVars, runNotebook, type RunResult } from "@beepost-hub/runner";
import { CliError, type RunArgs } from "./args";

export const SECRET_PREFIX = "BEEPOST_SECRET_";
/** A notebook file at most: the hub's HUB_MAX_NOTEBOOK_BYTES default. */
const MAX_BYTES = 2 * 1024 * 1024;
/** A run on this machine may reach any address: the SSRF guard (US-H1.5/AC4) protects the hub's server, and a CI job
 *  runs against its own localhost. */
const ANYWHERE = "0.0.0.0/0,::/0";

type Obj = Record<string, unknown>;
type Var = { key?: unknown; value?: unknown; secret?: unknown };
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const list = (v: unknown): Var[] => (Array.isArray(v) ? v.filter((x): x is Var => !!x && typeof x === "object") : []);
const keyOf = (v: Var) => (typeof v.key === "string" ? v.key.trim() : "");
/** Names compared as an environment variable's: apiKey, api_key, API-KEY and APIKEY are one. */
const sameName = (a: string, b: string) => a.toUpperCase().replace(/[^A-Z0-9]/g, "") === b.toUpperCase().replace(/[^A-Z0-9]/g, "");

async function readJson(path: string, label: string): Promise<unknown> {
  let text: string;
  try {
    if ((await stat(path)).size > MAX_BYTES) throw new CliError(`${label} is over 2 MB`);
    text = await readFile(path, "utf8");
  } catch (e) {
    if (e instanceof CliError) throw e;
    throw new CliError(`can't read ${label}: ${(e as NodeJS.ErrnoException).code === "ENOENT" ? "no such file" : errMsg(e)}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new CliError(`${label} is not JSON`);
  }
}

async function notebookAt(path: string, label: string): Promise<NotebookFile> {
  const json = await readJson(path, label);
  try {
    return readNotebook(json);
  } catch (e) {
    throw new CliError(`${label}: ${errMsg(e)}`);
  }
}

/** The request notebooks under `root` (what a flow's steps name), each as the item repo:<path from root>. Files that
 *  aren't notebooks are passed over, as the hub's scan does. */
async function requestsUnder(root: string): Promise<BeeItem[]> {
  const out: BeeItem[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      if (e.name.startsWith(".") || e.name === "node_modules") continue;
      const path = join(dir, e.name);
      if (e.isDirectory()) await walk(path);
      else if (e.isFile() && e.name.endsWith(".json")) {
        try {
          if ((await stat(path)).size > MAX_BYTES) continue;
          const nb = readNotebook(JSON.parse(await readFile(path, "utf8")));
          if (nb.kind === "request") out.push(notebookItem(nb, itemIdOf(relative(root, path))));
        } catch {
          // not a notebook: a step naming it says its request is missing
        }
      }
    }
  };
  await walk(root);
  return out;
}

/** An env notebook's data, or that data alone ({"vars": [...], "profiles": [...]}). */
async function envAt(path: string, label: string): Promise<Obj> {
  const json = obj(await readJson(path, label));
  if (json.format === undefined && Array.isArray(json.vars)) return json;
  let nb: NotebookFile;
  try {
    nb = readNotebook(json);
  } catch (e) {
    throw new CliError(`${label} is not an environment: ${errMsg(e)}`);
  }
  if (nb.kind !== "env") throw new CliError(`${label} is a ${nb.kind} notebook, not an environment`);
  return obj(nb.cells.find((c) => c.kind === "beepost")?.data);
}

/** BEEPOST_SECRET_<KEY>=value: the variable KEY (by name, any case) set to value as a secret, in the environment and its
 *  profiles; added to the environment when it has no such variable. The values put in. */
export function putSecrets(data: Obj, env: Record<string, string | undefined>): string[] {
  if (!Array.isArray(data.vars)) data.vars = [];
  const top = data.vars as unknown[];
  const values: string[] = [];
  for (const [name, value] of Object.entries(env)) {
    const key = name.startsWith(SECRET_PREFIX) ? name.slice(SECRET_PREFIX.length) : "";
    if (!key || !value) continue;
    values.push(value);
    const hits = (l: Var[]) => l.filter((v) => keyOf(v) && sameName(keyOf(v), key));
    const own = hits(list(top));
    for (const v of [...own, ...list(data.profiles).flatMap((p) => hits(list(obj(p).vars)))]) {
      v.value = value;
      v.secret = true;
    }
    if (!own.length) top.push({ key, value, secret: true });
  }
  return values;
}

/** Runs the notebook file; `hidden` gets every secret value, before the run, so an error can't show one either. */
export async function runLocal(a: RunArgs, io: { env: Record<string, string | undefined>; cwd: string }, hidden: string[]): Promise<RunResult> {
  const file = resolve(io.cwd, a.notebook);
  const nb = await notebookAt(file, a.notebook);
  if (nb.kind === "env") throw new CliError(`${a.notebook} is an environment: run a request or a flow`);
  const root = resolve(io.cwd, a.root ?? dirname(file));
  const rel = relative(root, file);
  if (!rel || isAbsolute(rel) || rel.split(sep)[0] === "..") throw new CliError(`${a.notebook} is not inside --root ${a.root ?? ""}`.trim());
  const target = notebookItem(nb, itemIdOf(rel));
  const items = nb.kind === "flow" ? [target, ...(await requestsUnder(root))] : [target];
  const data = a.env ? await envAt(resolve(io.cwd, a.env), a.env) : { vars: [] };
  hidden.push(...putSecrets(data, io.env));
  let scope: { env: Record<string, string>; secrets: string[] };
  try {
    scope = envScope(data, a.profile);
  } catch (e) {
    throw new CliError(errMsg(e));
  }
  // --var and --env-var (AC5): over the environment's and the profile's variables. A value given to a secret variable
  // is a secret too, as is every --env-var value.
  const chosen = a.profile ? list(data.profiles).map(obj).find((p) => p.id === a.profile || p.name === a.profile) : undefined;
  const secretKeys = new Set([...list(data.vars), ...list(chosen?.vars)].filter((v) => !!v.secret).map(keyOf));
  for (const [key, value] of Object.entries(a.vars)) {
    scope.env[key] = value;
    if (secretKeys.has(key) || a.secretVars.includes(value)) scope.secrets.push(value);
  }
  hidden.push(...scope.secrets);
  const net = new NetGuard({ allow: ANYWHERE });
  try {
    return await runNotebook({
      target,
      items,
      env: scope.env,
      secrets: scope.secrets,
      net,
      envFor: a.env ? async (id) => profileVars(data, id) : undefined,
    });
  } finally {
    await net.close();
  }
}
