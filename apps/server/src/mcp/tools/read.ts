// The MCP tools that read (US-H4.2): collections, notebooks, guides, the API Reference and search, through the stores the
// HTTP routes use. A member's token reads the whole workspace; a shared-only one (H13) gets the `shared` tools, which answer
// only what its sight reads, as the routes do for a group reader.
import { NOTEBOOK_DESCRIPTION, notebookJsonSchema } from "@beepost-hub/format";
import { z } from "zod";
import { SCOPES, type SearchHit, type SearchService } from "../../search";
import { refKey, type SecretInfo } from "../../secrets/env";
import type { ApiRefStore } from "../../storage/apiref";
import type { AudienceStore } from "../../storage/audience";
import type { GuideStore } from "../../storage/guides";
import type { HubStore, NotebookRead } from "../../storage/store";
import { tool, type Tool } from "../tools";

export interface ReadDeps { store: HubStore; guides: GuideStore; apiref: ApiRefStore; search: SearchService; audiences: AudienceStore }

const COLLECTION = z.string().describe("The collection's name, from list_collections");

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** AC2: an env's data with each secret variable, its own and its profiles', as `{ name, secret: true, set }`. */
function withSecretsShown(data: Record<string, unknown>, secrets: SecretInfo[]): Record<string, unknown> {
  const names = new Set(secrets.map((s) => s.name));
  const stored = new Set(secrets.filter((s) => s.set).map((s) => refKey({ profile: s.profile ?? "", name: s.name })));
  const shown = (vars: unknown, profile: string): unknown => {
    if (!Array.isArray(vars)) return vars;
    return vars.map((v: unknown) => {
      if (!isObject(v)) return v;
      const name = String(v.key ?? "");
      return v.secret || names.has(name) ? { name, secret: true, set: stored.has(refKey({ profile, name })) } : v;
    });
  };
  return {
    ...data,
    vars: shown(data.vars, ""),
    ...(Array.isArray(data.profiles)
      ? { profiles: data.profiles.map((p: unknown) => (isObject(p) ? { ...p, vars: shown(p.vars, String(p.id ?? "")) } : p)) }
      : {}),
  };
}

async function readNotebook(store: HubStore, ws: string, col: string, file: string): Promise<NotebookRead> {
  const nb = await store.getNotebook(ws, col, file);
  if (nb.kind !== "env") return nb;
  const secrets = await store.listSecrets(ws, col, file);
  const cells = nb.notebook.cells.map((c) => (c.kind === "beepost" && isObject(c.data) ? { ...c, data: withSecretsShown(c.data, secrets) } : c));
  return { ...nb, notebook: { ...nb.notebook, cells } };
}

/** AC5: a hit with what the read tools take: path is the guide's, the notebook's file or the endpoint's. */
const hitOf = (h: SearchHit) => ({
  kind: h.kind,
  title: h.title,
  path: (h.kind === "endpoint" ? h.path : h.file) ?? "",
  ...(h.collection ? { collection: h.collection } : {}),
  ...(h.method ? { method: h.method } : {}),
  ...(h.section ? { section: h.section } : {}),
  snippet: h.snippet,
});

export function readTools({ store, guides, apiref, search, audiences }: ReadDeps): Tool[] {
  return [
    tool({
      name: "list_collections",
      description: "Lists the workspace's collections, the folders that hold its notebooks (API-COLLECTION-LIST).",
      apiId: "API-COLLECTION-LIST",
      input: {},
      handler: async (_args, { ws }) => ({ collections: await store.listCollections(ws) }),
    }),
    tool({
      name: "list_notebooks",
      description: "Lists a collection's notebooks: file (the path), name, kind (request, flow or env), version, and who saved each last and when (API-NOTEBOOK-LIST).",
      apiId: "API-NOTEBOOK-LIST",
      input: { collection: COLLECTION },
      handler: async (a, { ws }) => ({ notebooks: await store.listNotebooks(ws, a.collection) }),
    }),
    tool({
      name: "read_notebook",
      description: "Reads a notebook: its JSON and its version, which an edit must send back (API-NOTEBOOK-GET). In an env notebook a secret variable is { name, secret: true, set }: its value is never shown.",
      apiId: "API-NOTEBOOK-GET",
      input: { collection: COLLECTION, file: z.string().describe("The notebook's path in the collection, e.g. auth/login.json") },
      handler: async (a, { ws }) => readNotebook(store, ws, a.collection, a.file),
    }),
    tool({
      name: "guide_tree",
      description: "Lists the workspace's guides as nested groups and pages, each with its path and title (API-GUIDE-TREE).",
      apiId: "API-GUIDE-TREE",
      input: {},
      shared: true,
      handler: async (_args, { ws, sight }) => ({ tree: await audiences.visibleGuides(ws, await guides.tree(ws), sight) }),
    }),
    tool({
      name: "read_guide",
      description: "Reads a guide: text is its whole Markdown file, frontmatter included, and version is what an edit must send back (API-GUIDE-GET).",
      apiId: "API-GUIDE-GET",
      input: { path: z.string().describe("The guide's path from guide_tree, e.g. getting-started/install") },
      shared: true,
      handler: async (a, { ws, sight }) => {
        // body repeats text without its frontmatter.
        const { body: _body, ...guide } = await guides.get(ws, a.path);
        await audiences.checkGuide(ws, guide.path, sight);
        return guide;
      },
    }),
    tool({
      name: "list_api_reference",
      description: "Lists the workspace's APIs: the collections that have an OpenAPI document, with title, version and last sync (API-APIREF-LIST). read_api_page gives an API's overview and its endpoints.",
      apiId: "API-APIREF-LIST",
      input: {},
      shared: true,
      handler: async (_args, { ws, sight }) => {
        const apis = await apiref.list([ws]);
        if (sight.all) return { apis };
        // As API-APIREF-LIST: the APIs of which it reads at least one endpoint.
        const read = await Promise.all(apis.map((a) => audiences.visibleOps(ws, a.collection, sight).then((ops) => ops.size > 0, () => false)));
        return { apis: apis.filter((_, i) => read[i]) };
      },
    }),
    tool({
      name: "read_api_page",
      description: "Reads a page of the API Reference as Markdown: the API's overview with its endpoints, or one endpoint's page (API-PAGE-MARKDOWN).",
      apiId: "API-PAGE-MARKDOWN",
      input: {
        collection: z.string().describe("The API's collection, from list_api_reference"),
        endpoint: z.string().optional().describe("METHOD /path, e.g. POST /v1/carts; leave it out for the overview"),
      },
      shared: true,
      handler: async (a, { ws, sight }) => (await apiref.page(ws, a.collection, a.endpoint, await audiences.apiKeep(ws, a.collection, sight))).markdown,
    }),
    tool({
      name: "search",
      description: "Searches the workspace's guides, API endpoints and notebooks (API-SEARCH-QUERY): the top hits of each kind with title, path and snippet. path is what read_guide takes for a guide, read_notebook's file for a notebook; for an endpoint, read_api_page takes its method and path.",
      apiId: "API-SEARCH-QUERY",
      input: {
        query: z.string().min(1).describe("The words to find"),
        scope: z.enum(SCOPES).optional().describe("guides, api (endpoints) or collections (notebooks); all by default"),
      },
      shared: true,
      handler: async (a, { ws, sight }) => {
        const query = { q: a.query, scope: a.scope };
        const { total, groups, suggestion } = sight.all
          ? await search.answer(new Set([ws]), query)
          : await search.answer(new Set(), query, await audiences.docsIn(ws, sight));
        return { total, hits: groups.flatMap((g) => g.hits).map(hitOf), ...(suggestion ? { suggestion } : {}) };
      },
    }),
    // Wraps no endpoint of its own: whoever reads notebooks may read their format.
    tool({
      name: "notebook_format",
      description: "Describes the JSON of the notebooks API-NOTEBOOK-GET returns, with a JSON Schema of request, flow and env notebooks. Read it before writing one.",
      apiId: "API-NOTEBOOK-GET",
      input: {},
      handler: async () => ({ description: NOTEBOOK_DESCRIPTION, schema: notebookJsonSchema }),
    }),
  ];
}
