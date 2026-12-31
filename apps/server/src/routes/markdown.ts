// US-H2.4 — every docs page as Markdown, llms.txt, the Copy page menu's settings and Open in Melaio.
// A page's Markdown view is its URL plus `.md` (AC2): a guide `/w/<ws>/guides/<path>.md`, an API overview
// `/w/<ws>/c/<col>/api.md`, an endpoint `/w/<ws>/c/<col>/api/<METHOD>/<path>.md`. Fastify rewrites those URLs
// (markdownUrl, app.ts) to `/api/workspaces/<ws>/markdown/<rest>`, so the access check (auth/roles.ts) gives them the
// page's own rule: a non-member 404, no session 401. Guides answer their file; API Reference pages the Markdown
// packages/openapi builds (US-H2.3), the same text API-APIREF-GET carries.
// Open in Melaio (AC4): the hub keeps the page's request notebooks behind a one-time ticket (5 minutes) and answers a
// melaio://beepost/hub?src=<that ticket's URL> link; Melaio fetches it without a hub token and opens the requests.
import { randomBytes } from "node:crypto";
import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import type { RefNode } from "@beepost-hub/openapi";
import { principalOf, sharedWith, sightOf } from "../auth/hook";
import type { AuthService } from "../auth/service";
import type { ApiRefStore } from "../storage/apiref";
import { ALL, type AudienceStore, type Sight } from "../storage/audience";
import { HubError } from "../storage/errors";
import { endpointPath, pagesOf, type GuideNode, type GuideStore } from "../storage/guides";
import type { HubStore } from "../storage/store";

const MD_TYPE = "text/markdown; charset=utf-8";
/** How long an Open in Melaio link can be opened (once). */
export const TICKET_MS = 5 * 60_000;

/** `/w/<ws>/<rest>.md?q` → `/api/workspaces/<ws>/markdown/<rest>?q` (AC2); any other URL as it is, a spec page's too (US-H11.4: `/w/<ws>/specs/…/spec.md`). */
export function markdownUrl(url: string): string {
  const q = url.indexOf("?");
  const path = q < 0 ? url : url.slice(0, q);
  const m = /^\/w\/([^/]+)\/(?!specs\/)(.+)\.md$/.exec(path);
  return m ? `/api/workspaces/${m[1]}/markdown/${m[2]}${q < 0 ? "" : url.slice(q)}` : url;
}

/** A docs page, from its URL's tail after `/w/<ws>/`. */
export type PageRef = { kind: "guide"; path: string } | { kind: "api"; col: string; endpoint?: string };

/** "guides/a/b" · "c/<col>/api" · "c/<col>/api/<METHOD>/<path>"; 404 for anything else. */
export function pageOf(rest: string): PageRef {
  const parts = rest.replace(/^\/+/, "").split("/");
  if (parts[0] === "guides" && parts.length > 1 && parts[1]) return { kind: "guide", path: parts.slice(1).join("/") };
  if (parts[0] === "c" && parts[1] && parts[2] === "api") {
    const tail = parts.slice(3);
    if (!tail.length) return { kind: "api", col: parts[1] };
    if (tail[0]) return { kind: "api", col: parts[1], endpoint: `${tail[0]} /${tail.slice(1).join("/")}` };
  }
  throw new HubError(404, `no docs page ${rest}`);
}

const API_LINK = /api:([A-Za-z]+)(?:\s+|%20)(\/[^\s)>\]]*)/g;

/** The endpoints a guide's `api:` links name (US-H2.1/AC7), as "METHOD /path". */
export function apiKeysOf(markdown: string): Set<string> {
  const out = new Set<string>();
  for (const m of markdown.matchAll(API_LINK)) {
    const path = endpointPath(m[2]!);
    if (path) out.add(`${m[1]!.toUpperCase()} ${path}`);
  }
  return out;
}

const enc = encodeURIComponent;
export const segments = (path: string): string => path.split("/").map(enc).join("/");
/** The web UI's page URLs (apps/web: guideUrl, apiUrl, endpointUrl). */
const guideUrl = (ws: string, path: string): string => `/w/${enc(ws)}/guides/${segments(path)}`;
const apiUrl = (ws: string, col: string): string => `/w/${enc(ws)}/c/${enc(col)}/api`;
const endpointUrl = (ws: string, col: string, method: string, path: string): string => `${apiUrl(ws, col)}/${method.toUpperCase()}${segments(path)}`;
/** A title as a Markdown link's text. */
export const label = (s: string): string => s.replace(/\s+/g, " ").trim().replace(/[[\]\\]/g, "\\$&");

export const guidePages = (nodes: GuideNode[]): { path: string; title: string }[] => pagesOf(nodes).map(({ path, title }) => ({ path, title }));

export function endpointsOf(nodes: RefNode[], seen = new Set<string>(), out: { method: string; path: string; name: string }[] = []) {
  for (const n of nodes) {
    if (n.kind === "group") endpointsOf(n.children, seen, out);
    else if (!seen.has(n.id)) {
      seen.add(n.id);
      out.push({ method: n.method, path: n.path, name: n.name });
    }
  }
  return out;
}

interface NotebookRef { collection: string; file: string }
interface Ticket { ws: string; title: string; hub: string; files: NotebookRef[]; until: number }

/** Open in Melaio's tickets: in memory, 32 random bytes each, opened once within `ttl`. */
export class Tickets {
  private readonly open = new Map<string, Ticket>();

  constructor(private readonly ttl = TICKET_MS, private readonly now: () => number = Date.now) {}

  add(t: Omit<Ticket, "until">): { id: string; until: number } {
    this.sweep();
    const id = randomBytes(32).toString("base64url");
    const until = this.now() + this.ttl;
    this.open.set(id, { ...t, until });
    return { id, until };
  }

  /** The ticket, once: a second call, or one after it expired, gets undefined. */
  take(id: string): Ticket | undefined {
    this.sweep();
    const t = this.open.get(id);
    this.open.delete(id);
    return t;
  }

  private sweep(): void {
    const now = this.now();
    for (const [id, t] of this.open) if (t.until <= now) this.open.delete(id);
  }
}

export interface MarkdownOptions {
  guides: GuideStore;
  apiref: ApiRefStore;
  store: HubStore;
  auth: AuthService;
  /** AC6: HUB_AI_LINKS — false hides Open in ChatGPT, Claude and Perplexity. */
  aiLinks: boolean;
  /** HUB_PUBLIC_URL: the base of llms.txt's links and of Open in Melaio's source; else the request's origin. */
  publicUrl?: string;
  /** HUB_ENV_SETUP_ROLE, for SCR-BEEPOST-TOOL. */
  envSetupRole?: import("../auth/roles").Role;
  tickets?: Tickets;
  /** US-H5.3: a group reader's Markdown and llms.txt hold only what the audiences share with them. */
  audiences?: AudienceStore;
}

export const markdownRoutes: FastifyPluginAsync<MarkdownOptions> = async (app, { guides, apiref, store, auth, aiLinks, publicUrl, envSetupRole = "editor", tickets = new Tickets(), audiences }) => {
  const baseOf = (req: FastifyRequest): string => (publicUrl || `${req.protocol}://${req.host}`).replace(/\/+$/, "");

  /**
   * A page's title and Markdown, read through the same stores as the page itself. US-H5.3/AC3: as `sight` reads it, a
   * hidden page answering the 404 of a missing one.
   */
  async function pageText(ws: string, page: PageRef, sight: Sight = ALL): Promise<{ title: string; markdown: string }> {
    if (page.kind === "guide") {
      const g = await guides.get(ws, page.path);
      if (audiences) await audiences.checkGuide(ws, g.path, sight);
      return { title: g.title, markdown: g.text };
    }
    const keep = audiences ? await audiences.apiKeep(ws, page.col, sight) : undefined;
    const p = await apiref.page(ws, page.col, page.endpoint, keep);
    return { title: p.page.kind === "endpoint" ? p.page.name : p.api.title, markdown: p.markdown };
  }

  /** AC4: an endpoint's request notebook; an API overview: its collection's requests; a guide: what its api: links name. */
  async function requestsOf(ws: string, page: PageRef): Promise<{ title: string; files: NotebookRef[] }> {
    if (page.kind === "guide") {
      const g = await guides.get(ws, page.path);
      const keys = apiKeysOf(g.body);
      const files = new Map<string, NotebookRef>();
      for (const e of await guides.endpoints(ws)) {
        if (keys.has(`${e.method} ${e.path}`)) files.set(`${e.collection}/${e.file}`, { collection: e.collection, file: e.file });
      }
      return { title: g.title, files: [...files.values()] };
    }
    const p = await apiref.page(ws, page.col, page.endpoint);
    if (p.page.kind === "endpoint") return { title: p.page.name, files: p.page.notebook ? [{ collection: page.col, file: p.page.notebook }] : [] };
    const files = (await store.listNotebooks(ws, page.col)).filter((n) => n.kind === "request").map((n) => ({ collection: page.col, file: n.file }));
    return { title: p.api.title, files };
  }

  // API-PAGE-MARKDOWN — `<page url>.md`, rewritten here: the page as text/markdown, with the page's access check (AC2)
  app.get<{ Params: { ws: string; "*": string } }>("/api/workspaces/:ws/markdown/*", { config: { apiId: "API-PAGE-MARKDOWN" } }, async (req, reply) => {
    const { markdown } = await pageText(req.params.ws, pageOf(req.params["*"]), sightOf(req));
    return reply.type(MD_TYPE).header("cache-control", "no-cache").send(markdown);
  });

  // API-LLMS-TXT — the title and .md URL of every page the signed-in user or API token can read (AC5). US-H5.3/AC3: a
  // session also gets the workspaces shared with it, with the pages and endpoints it reads there only.
  app.get("/llms.txt", { config: { apiId: "API-LLMS-TXT" } }, async (req, reply) => {
    const who = principalOf(req);
    const visible = await auth.visibleWorkspaces(who);
    const all = (await store.listWorkspaces()).map((w) => w.name);
    const sights = new Map<string, Sight>(all.filter((n) => !visible || visible.has(n)).map((n) => [n, ALL]));
    if (visible && audiences) {
      // H13: for a shared-only token, its own workspace.
      const read = await sharedWith(who, auth, audiences);
      for (const n of all) {
        if (sights.has(n) || !read.has(n)) continue;
        const sight = await audiences.readerSight(who.user.id, n);
        if (sight) sights.set(n, sight);
      }
    }
    const names = [...sights.keys()].sort();
    const base = baseOf(req);
    const lines = [
      "# Beepost Hub",
      "",
      "> The docs pages you can read on this hub: guides and API Reference, each as Markdown. Send the same session or API token to read a page.",
      "",
    ];
    for (const ws of names) {
      const sight = sights.get(ws)!;
      const all = await guides.tree(ws).catch(() => []);
      const pages = guidePages(audiences ? await audiences.visibleGuides(ws, all, sight) : all);
      if (pages.length) lines.push(`## ${ws} · Guides`, "", ...pages.map((g) => `- [${label(g.title)}](${base}${guideUrl(ws, g.path)}.md)`), "");
      for (const api of await apiref.list([ws])) {
        let tree: RefNode[];
        try {
          const keep = audiences ? await audiences.apiKeep(ws, api.collection, sight) : undefined;
          tree = (await apiref.page(ws, api.collection, undefined, keep)).tree;
        } catch {
          continue; // a stored document that no longer parses, or an API that shares nothing with a reader, has no pages
        }
        lines.push(`## ${ws} · API Reference · ${api.title}`, "", `- [${label(api.title)}](${base}${apiUrl(ws, api.collection)}.md): API overview, version ${api.version}`);
        for (const e of endpointsOf(tree)) lines.push(`- [${label(e.name)}](${base}${endpointUrl(ws, api.collection, e.method, e.path)}.md): ${e.method} ${e.path}`);
        lines.push("");
      }
    }
    return reply.type("text/plain; charset=utf-8").header("cache-control", "no-cache").send(lines.join("\n"));
  });

  // API-HUB-CONFIG — what the Copy page menu shows: aiLinks false hides the three assistants (AC6); envSetupRole: who
  // sets up an environment in SCR-BEEPOST-TOOL (HUB_ENV_SETUP_ROLE)
  app.get("/api/hub/config", { config: { apiId: "API-HUB-CONFIG" } }, async () => ({ aiLinks, envSetupRole }));

  // API-MELAIO-OPEN — { page: the page URL's tail after /w/<ws>/ }: a melaio:// link to the page's requests (AC4)
  app.post<{ Params: { ws: string } }>("/api/workspaces/:ws/melaio-open", { config: { apiId: "API-MELAIO-OPEN" } }, async (req) => {
    const raw = (req.body as { page?: unknown } | undefined)?.page;
    if (typeof raw !== "string" || !raw) throw new HubError(400, "page is the page's URL after /w/<ws>/, e.g. c/store/api/POST/v1/carts");
    const ws = req.params.ws;
    const { title, files } = await requestsOf(ws, pageOf(raw));
    if (!files.length) throw new HubError(404, "this page has no requests to open in Melaio");
    const hub = baseOf(req);
    const t = tickets.add({ ws, title, hub, files });
    const src = `${hub}/api/melaio-open/${t.id}`;
    return { link: `melaio://beepost/hub?src=${enc(src)}`, count: files.length, expiresAt: new Date(t.until).toISOString() };
  });

  // API-MELAIO-FETCH — public: the ticket is the credential (32 random bytes, 5 minutes, once). The notebooks as
  // API-NOTEBOOK-EXPORT answers them, read now; one deleted since is left out.
  app.get<{ Params: { ticket: string } }>("/api/melaio-open/:ticket", { config: { apiId: "API-MELAIO-FETCH" } }, async (req, reply) => {
    const t = tickets.take(req.params.ticket);
    if (!t) throw new HubError(404, "this Open in Melaio link has expired or was used: open it again from the page");
    const notebooks: (NotebookRef & { text: string })[] = [];
    for (const f of t.files) {
      try {
        const e = await store.exportNotebook(t.ws, f.collection, f.file);
        notebooks.push({ collection: f.collection, file: e.file, text: e.bytes.toString("utf8") });
      } catch (e) {
        if (!(e instanceof HubError && e.status === 404)) throw e;
      }
    }
    reply.header("cache-control", "no-store");
    return { hub: t.hub, workspace: t.ws, title: t.title, notebooks };
  });
};
