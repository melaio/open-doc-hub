// The MCP tools that write collections and notebooks (US-H4.4), through the store the HTTP routes use. A notebook is
// written as Melaio writes it, so it opens unchanged there and in the web UI (AC5). No tool sets a secret value (AC4).
import { notebookSchema, type NotebookFile } from "@beepost-hub/format";
import { z } from "zod";
import type { EnvSetup } from "../../auth/envsetup";
import type { SearchService } from "../../search";
import { refKey, refLabel } from "../../secrets/env";
import { HubError } from "../../storage/errors";
import { versionOf } from "../../storage/files";
import { tagOf, type HubStore } from "../../storage/store";
import { tool, type Tool } from "../tools";

export interface NotebookDeps { store: HubStore; search: SearchService; envSetup: EnvSetup }

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const objects = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObject) : []);

const COLLECTION = z.string().describe("The collection's name, from list_collections");
const NOTEBOOK = z.record(z.string(), z.unknown()).describe("The whole notebook as a JSON object, in the format notebook_format describes");
const SECRETS = "In an env, declare a secret variable with secret: true and value \"\": a person sets its value on the hub, and a non-empty value is refused.";

/** AC2: the notebook as packages/format reads it; 422 with its message when it isn't one. */
function checked(value: unknown): NotebookFile {
  const parsed = notebookSchema.safeParse(value);
  if (!parsed.success) throw new HubError(422, parsed.error.issues[0]?.message ?? "not a Melaio notebook");
  return parsed.data;
}

/** The notebook's file, as Melaio and the web UI write one. */
const bytesOf = (nb: NotebookFile): Buffer => Buffer.from(`${JSON.stringify(nb, null, 2)}\n`);

function dataOf(nb: NotebookFile): Obj {
  const data = nb.cells.find((c) => c.kind === "beepost")?.data;
  return isObject(data) ? data : {};
}

/** An env's data with `edit` applied to each variable, its own (profile "") and its profiles'; 422 when they aren't lists. */
function mapVars(data: Obj, edit: (v: Obj, profile: string) => Obj): Obj {
  const list = (value: unknown, what: string, each: (v: Obj) => Obj): Obj[] => {
    if (!Array.isArray(value) || !value.every(isObject)) throw new HubError(422, `an environment's ${what} must be a list of objects`);
    return value.map(each);
  };
  const withVars = (owner: Obj, profile: string): Obj => ({ ...owner, vars: list(owner.vars ?? [], "vars", (v) => edit(v, profile)) });
  const out = withVars(data, "");
  return out.profiles === undefined ? out : { ...out, profiles: list(out.profiles, "profiles", (p) => withVars(p, String(p.id ?? ""))) };
}

const nameOf = (v: Obj): string => String(v.key ?? v.name ?? "");

/** The secret variables of the env that is replaced, by their place. */
function secretVars(nb: NotebookFile): Map<string, Obj> {
  const data = dataOf(nb);
  const out = new Map<string, Obj>();
  for (const owner of [{ id: "", vars: data.vars }, ...objects(data.profiles)]) {
    for (const v of objects(owner.vars)) if (v.secret) out.set(refKey({ profile: String(owner.id ?? ""), name: nameOf(v) }), v);
  }
  return out;
}

/**
 * AC4: the env as its file holds it. A secret written as read_notebook shows it (`{ name, secret: true, set }`) becomes
 * the file's variable again, with what the read left out (`off`). A variable is secret by its name, as in envForFile, and
 * one the env already had stays secret. Any value on one is refused; the error names the variable, never the value.
 */
function envToSave(nb: NotebookFile, stored?: NotebookFile): NotebookFile {
  const before = stored?.kind === "env" ? secretVars(stored) : new Map<string, Obj>();
  const secret = new Set([...before.values()].map(nameOf));
  const asFile = mapVars(dataOf(nb), (v, profile) => {
    let out = v;
    if (v.key === undefined && typeof v.name === "string" && v.secret === true) {
      const { name, set: _set, ...rest } = v;
      out = { ...(before.get(refKey({ profile, name: v.name })) ?? { key: name }), value: "", ...rest };
    }
    if (out.secret) secret.add(nameOf(out));
    return out;
  });
  const refused: string[] = [];
  const data = mapVars(asFile, (v, profile) => {
    const name = nameOf(v);
    if (!secret.has(name)) return v;
    if (v.value !== undefined && v.value !== null && v.value !== "") refused.push(refLabel({ profile, name }));
    return { ...v, value: "", secret: true };
  });
  if (refused.length) {
    throw new HubError(422, `a secret variable must have the value "": ${refused.join(", ")}. Its value is set on the hub by a person, never here`);
  }
  return { ...nb, cells: nb.cells.map((c) => (c.kind === "beepost" ? { ...c, data } : c)) };
}

export function notebookTools({ store, search, envSetup }: NotebookDeps): Tool[] {
  return [
    tool({
      name: "create_collection",
      description: "Creates an empty collection, a folder for notebooks, in the workspace (API-COLLECTION-CREATE). Fails with \"already exists\" when the name is taken.",
      apiId: "API-COLLECTION-CREATE",
      input: { name: z.string().describe("1-64 letters, digits, '.', '_' or '-', starting with a letter or digit; not guides") },
      target: (a) => a.name,
      handler: async (a, { ws }) => store.createCollection(ws, a.name),
    }),
    tool({
      name: "create_notebook",
      description: `Writes a new request, flow or env notebook (API-NOTEBOOK-SAVE). Read notebook_format first. Fails with the reason when the notebook is invalid, and with "already exists" when the path is taken: use update_notebook then. ${SECRETS}`,
      apiId: "API-NOTEBOOK-SAVE",
      input: {
        collection: COLLECTION,
        file: z.string().describe("The new notebook's path in the collection, ending in .json, e.g. auth/login.json; its folders are made when missing"),
        kind: z.enum(["request", "flow", "env"]).describe("What the notebook holds; the same as its own kind"),
        notebook: NOTEBOOK,
      },
      target: (a) => `${a.collection}/${a.file}`,
      handler: async (a, { ws, principal }) => {
        let nb = checked(a.notebook);
        if (nb.kind !== a.kind) throw new HubError(422, `kind is ${a.kind}, but the notebook's own kind is ${nb.kind}`);
        if (nb.kind === "env") {
          // HUB_ENV_SETUP_ROLE, as on the route.
          await envSetup.check({ principal }, ws);
          nb = envToSave(nb);
        }
        const saved = await store.importNotebook(ws, a.collection, a.file, bytesOf(nb), principal.user.id);
        // As on the route: a save never fails because the index did.
        await search.notebook(ws, a.collection, saved.file).catch(() => undefined);
        return saved;
      },
    }),
    tool({
      name: "update_notebook",
      description: `Replaces a whole notebook (API-NOTEBOOK-SAVE). Needs the version from read_notebook; when the notebook has changed since, nothing is written and the error has the current version: read it again first. ${SECRETS} A secret may be sent back as read_notebook shows it, and one already set keeps its value.`,
      apiId: "API-NOTEBOOK-SAVE",
      input: {
        collection: COLLECTION,
        file: z.string().describe("The notebook's path in the collection, e.g. auth/login.json"),
        version: z.string().min(1).describe("The version read_notebook gave"),
        notebook: NOTEBOOK,
      },
      target: (a) => `${a.collection}/${a.file}`,
      handler: async (a, { ws, principal }) => {
        let nb = checked(a.notebook);
        await envSetup.checkNotebook({ principal }, ws, a.collection, a.file, bytesOf(nb));
        const { file, bytes, version } = await store.exportNotebook(ws, a.collection, a.file);
        // Before the secrets are looked at: they are the current version's. The save checks it again.
        if (version !== tagOf(a.version)) throw new HubError(409, `${file} has changed since version ${a.version}`, { version });
        // Reads empty an env's secret values; replacing a file that still holds them would lose them.
        if (versionOf(bytes) !== version) {
          throw new HubError(422, `${file} holds secret values in the file itself: set one of its secrets on the hub first, which moves them to the secret store`);
        }
        if (nb.kind === "env") nb = envToSave(nb, (await store.getNotebook(ws, a.collection, a.file)).notebook);
        const saved = await store.saveNotebook(ws, a.collection, a.file, bytesOf(nb), a.version, principal.user.id);
        await search.notebook(ws, a.collection, saved.file).catch(() => undefined);
        return saved;
      },
    }),
  ];
}
