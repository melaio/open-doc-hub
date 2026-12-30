// US-H2.3: the API Reference of a collection, built from the OpenAPI document US-H2.2 stored beside its notebooks, never
// from the notebooks, so a team's edits to a request don't change it (AC7). A document is parsed again only when its
// bytes change. The picker lists the APIs of the workspaces it is given (AC1).
import { join } from "node:path";
import {
  endpointMarkdown, markOf, OpenApiError, overviewMarkdown, parseDocument, referenceOf, restrictDocument,
  type ApiDocument, type ApiOverview, type EndpointPage, type Reference, type RefNode,
} from "@beepost-hub/openapi";
import { HubError } from "./errors";
import { readIfExists, versionOf } from "./files";
import { DOC_FILES, readSyncRecord, type SyncRecord } from "./openapi";
import type { HubStore } from "./store";

/** An API of the picker: a collection that has an OpenAPI document. category null: none set. */
export interface ApiListed { workspace: string; collection: string; title: string; version: string; spec: string; category: string | null; syncedAt: string }
export interface ApiInfo extends ApiListed { document: string; source: string | null }
export type ApiPageContent = ({ kind: "overview" } & ApiOverview) | ({ kind: "endpoint"; notebook: string | null } & EndpointPage);
/** API-APIREF-GET: the API, the sidebar tree, the page and the page as Markdown. */
export interface ApiPage { api: ApiInfo; tree: RefNode[]; page: ApiPageContent; markdown: string }

const TYPES: Record<string, string> = { [DOC_FILES.json]: "application/json; charset=utf-8", [DOC_FILES.yaml]: "application/yaml; charset=utf-8" };

/** "post /v1/carts" → "POST /v1/carts"; 400 when it isn't METHOD /path. US-H5.2: audiences name endpoints the same way. */
export function endpointId(raw: string): string {
  const m = /^\s*([A-Za-z]+)\s+(\/\S*)\s*$/.exec(raw);
  if (!m) throw new HubError(400, "endpoint is METHOD /path, e.g. POST /v1/carts");
  return `${m[1]!.toUpperCase()} ${m[2]}`;
}

/** By category (none last), then title. */
const byCategory = (a: ApiListed, b: ApiListed): number =>
  (a.category === null) !== (b.category === null)
    ? (a.category === null ? 1 : -1)
    : (a.category ?? "").localeCompare(b.category ?? "") || a.title.localeCompare(b.title) || a.workspace.localeCompare(b.workspace) || a.collection.localeCompare(b.collection);

export class ApiRefStore {
  /** Each collection's parsed document and reference, by its folder, with the version of the bytes they come from. */
  private readonly built = new Map<string, { version: string; api: ApiDocument; ref: Reference }>();

  constructor(private readonly store: HubStore) {}

  /** API-APIREF-LIST (AC1): the APIs of these workspaces, by category (none last), then title. */
  async list(workspaces: string[]): Promise<ApiListed[]> {
    const out: ApiListed[] = [];
    for (const ws of workspaces) {
      for (const c of await this.store.listCollections(ws)) {
        const r = await readSyncRecord(await this.store.collectionDir(ws, c.name));
        if (r) out.push({ workspace: ws, collection: c.name, title: r.title, version: r.version, spec: r.spec, category: r.category ?? null, syncedAt: r.syncedAt });
      }
    }
    return out.sort(byCategory);
  }

  /**
   * API-APIREF-GET: the overview (AC2), or the page of `endpoint` (AC3-AC5), from the stored document (AC7). US-H5.3:
   * with `keep`, from the document reduced to the operations it names, so a hidden endpoint is a missing one.
   */
  async page(ws: unknown, col: unknown, endpoint?: string, keep?: (id: string) => boolean): Promise<ApiPage> {
    const doc = await this.document(ws, col);
    const ref = keep ? referenceOf(restrictDocument((await this.parsed(doc.dir, doc.bytes)).api, keep)) : await this.reference(doc.dir, doc.bytes);
    const { title, version, spec } = ref.overview;
    const r = doc.record;
    const api: ApiInfo = {
      workspace: String(ws), collection: String(col), title, version, spec, category: r.category ?? null,
      document: r.document, source: r.source, syncedAt: r.syncedAt,
    };
    if (!endpoint) return { api, tree: ref.tree, page: { kind: "overview", ...ref.overview }, markdown: overviewMarkdown(ref.overview, ref.tree) };
    const id = endpointId(endpoint);
    const p = ref.endpoint(id);
    if (!p) throw new HubError(404, `${title} has no endpoint ${id}`);
    return { api, tree: ref.tree, page: { kind: "endpoint", ...p, notebook: await this.notebookOf(ws, col, p.key) }, markdown: endpointMarkdown(p) };
  }

  /** US-H2.5: every endpoint of the collection's reference, with the version it was built from, for the search index. */
  async endpoints(ws: unknown, col: unknown): Promise<{ api: ApiListed; ref: Reference; version: string }> {
    const doc = await this.document(ws, col);
    const ref = await this.reference(doc.dir, doc.bytes);
    const r = doc.record;
    const api: ApiListed = {
      workspace: String(ws), collection: String(col), title: ref.overview.title, version: ref.overview.version,
      spec: ref.overview.spec, category: r.category ?? null, syncedAt: r.syncedAt,
    };
    return { api, ref, version: `${r.syncedAt}:${r.version}` };
  }

  /** The stored document, its bytes as they were imported; API-APIREF-SPEC answers them (AC6). 404 when there is none. */
  async document(ws: unknown, col: unknown): Promise<{ dir: string; record: SyncRecord; bytes: Buffer; name: string; type: string }> {
    const dir = await this.store.collectionDir(ws, col);
    const record = await readSyncRecord(dir);
    const type = record && Object.hasOwn(TYPES, record.document) ? TYPES[record.document] : undefined;
    const bytes = record && type ? await readIfExists(join(dir, record.document)) : undefined;
    if (!record || !type || !bytes) throw new HubError(404, `collection ${String(col)} has no OpenAPI document: import one first`);
    return { dir, record, bytes, name: record.document, type };
  }

  /** US-H5.3/AC1 (API-APIREF-SPEC): the stored document reduced to the operations `keep` names, in its own format. */
  async restricted(ws: unknown, col: unknown, keep: (id: string) => boolean): Promise<{ bytes: Buffer; name: string; type: string }> {
    const doc = await this.document(ws, col);
    const { api } = await this.parsed(doc.dir, doc.bytes);
    return { bytes: Buffer.from(restrictDocument(api, keep).text, "utf8"), name: doc.name, type: doc.type };
  }

  private async reference(dir: string, bytes: Buffer): Promise<Reference> {
    return (await this.parsed(dir, bytes)).ref;
  }

  private async parsed(dir: string, bytes: Buffer): Promise<{ api: ApiDocument; ref: Reference }> {
    const version = versionOf(bytes);
    const had = this.built.get(dir);
    if (had?.version === version) return had;
    let api: ApiDocument;
    let ref: Reference;
    try {
      api = await parseDocument(bytes.toString("utf8"));
      ref = referenceOf(api);
    } catch (e) {
      if (e instanceof OpenApiError) throw new HubError(422, `the stored OpenAPI document is not valid: ${e.path}: ${e.message}`, { path: e.path, message: e.message });
      throw e;
    }
    const built = { version, api, ref };
    this.built.set(dir, built);
    return built;
  }

  /** AC5: the request notebook of the operation (its mark, US-H2.2) for Try it; null when there is none. Only its file
   *  name is read from the notebooks, nothing of the page. */
  private async notebookOf(ws: unknown, col: unknown, key: string): Promise<string | null> {
    for (const n of await this.store.listNotebooks(ws, col)) {
      if (n.kind !== "request") continue;
      try {
        const nb = (await this.store.getNotebook(ws, col, n.file)).notebook;
        const mark = markOf(nb.cells.find((c) => c.kind === "beepost")?.data);
        if (mark?.op === key && !mark.gone) return n.file;
      } catch {
        // not readable now: not this one
      }
    }
    return null;
  }
}
