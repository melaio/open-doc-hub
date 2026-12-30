// US-H2.2: an OpenAPI document imported into a collection, and imported again when the API changes. The document is
// read (fetched from its URL through the runner's SSRF guard, AC1, or sent as text) and validated before anything is
// written (AC6). Each operation is one request notebook, found again by the operation's key in its beepost cell: a
// changed one gets a new beepost cell, its Markdown and test cells untouched (AC4); a removed one is deleted only when
// ticked, else kept and marked "not in the API" (AC5). The document is stored unchanged beside the notebooks with a
// hidden sync record (its source URL and sync time): files, so the database schema stays as it is.
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { editBeepostData, type NotebookFile } from "@beepost-hub/format";
import {
  countOf, goneData, MAX_DOCUMENT_BYTES, notebookFor, OpenApiError, operationsOf, parseDocument, planSync, serverCount, syncedData,
  type ApiDocument, type Existing, type Operation, type OpState, type PlanRow,
} from "@beepost-hub/openapi";
import { BlockedError, LimitError, send, type NetGuard, type RunResponse } from "@beepost-hub/runner";
import { HubError } from "./errors";
import { Locks, readIfExists, writeAtomic } from "./files";
import type { AudienceStore } from "./audience";
import type { HubStore } from "./store";

/** The collection's sync record: hidden, so neither the notebook API nor the start-up scan sees it. */
export const SYNC_FILE = ".openapi.json";
/** AC6: where the document is stored, as it came. */
export const DOC_FILES = { json: "openapi.json", yaml: "openapi.yaml" } as const;
const FETCH_MS = 30_000;

/** category (US-H2.3/AC1): where the API picker lists the API; null or absent: none. */
export interface SyncRecord { document: string; source: string | null; syncedAt: string; title: string; version: string; spec: string; category?: string | null }
export interface PreviewOp { key: string; state: OpState; method: string; path: string; name: string; folder: string; file: string; gone?: boolean }
export interface Preview {
  api: { title: string; version: string; spec: string; operations: number; servers: number };
  operations: PreviewOp[];
  counts: Record<OpState, number>;
  /** the last import, if any */
  synced: SyncRecord | null;
}
export interface Applied { created: number; updated: number; deleted: number; kept: number; unchanged: number; synced: SyncRecord }

interface Read { api: ApiDocument; ops: Operation[]; source: string | null }

const beepostData = (nb: NotebookFile): Record<string, unknown> => (nb.cells.find((c) => c.kind === "beepost")?.data ?? {}) as Record<string, unknown>;
const bytesOf = (nb: NotebookFile): Buffer => Buffer.from(JSON.stringify(nb, null, 2) + "\n");
const view = (r: PlanRow): PreviewOp => ({
  key: r.key, state: r.state, method: r.method, path: r.path, name: r.name, folder: r.folder, file: r.file, ...(r.gone ? { gone: true } : {}),
});

/** AC5: the operation keys the user ticked to delete. */
function removeList(body: Record<string, unknown>): Set<string> {
  const v = body.remove;
  if (v === undefined || v === null) return new Set();
  if (!Array.isArray(v) || v.some((k) => typeof k !== "string")) throw new HubError(400, "remove is a list of operation keys");
  return new Set(v as string[]);
}

/** US-H2.3/AC1: the API picker's category sent with an apply. undefined: not sent, the collection keeps its own. */
function categoryOf(body: Record<string, unknown>): string | null | undefined {
  const v = body.category;
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "string" || v.trim().length > 64) throw new HubError(400, "category is a text of at most 64 characters");
  return v.trim() || null;
}

export class OpenApiSync {
  private readonly locks = new Locks();

  /** US-H5.2/AC4: `audiences` keeps each endpoint's audience across a re-sync. */
  constructor(private readonly store: HubStore, private readonly net: NetGuard, private readonly audiences?: AudienceStore) {}

  /** API-OPENAPI-PREVIEW (AC2): the API and each operation against the collection; nothing is written. */
  async preview(ws: unknown, col: unknown, body: Record<string, unknown>): Promise<Preview> {
    const dir = await this.store.collectionDir(ws, col);
    const read = await this.read(body);
    const rows = planSync(read.ops, await this.existing(ws, col));
    return { api: this.apiOf(read), operations: rows.map(view), counts: countOf(rows), synced: await this.record(dir) };
  }

  /** API-OPENAPI-APPLY (AC3-AC6): the notebooks written, then the document and the sync record. */
  async apply(ws: unknown, col: unknown, body: Record<string, unknown>, user?: string): Promise<Applied> {
    const dir = await this.store.collectionDir(ws, col);
    const remove = removeList(body);
    const category = categoryOf(body);
    const read = await this.read(body);
    return this.locks.run(dir, async () => {
      const existing = await this.existing(ws, col);
      const name = DOC_FILES[read.api.format];
      if (existing.some((e) => e.file === name)) throw new HubError(409, `${name} is a notebook of this collection: rename it to store the OpenAPI document`);
      const out = { created: 0, updated: 0, deleted: 0, kept: 0, unchanged: 0 };
      for (const r of planSync(read.ops, existing)) {
        if (r.state === "new") {
          await this.store.importNotebook(ws, col, r.file, bytesOf(notebookFor(r.op!)), user);
          out.created++;
        } else if (r.state === "changed") {
          await this.edit(ws, col, r.file, (d) => syncedData(d, r.op!), user);
          out.updated++;
        } else if (r.state === "removed") {
          if (remove.has(r.key)) {
            await this.store.deleteNotebook(ws, col, r.file);
            out.deleted++;
          } else {
            if (!r.gone) await this.edit(ws, col, r.file, goneData, user);
            out.kept++;
          }
        } else {
          out.unchanged++;
        }
      }
      const synced = await this.keep(dir, read, category);
      // US-H5.2/AC4: endpoint audiences follow their operation; those of removed endpoints go.
      await this.audiences?.resynced(String(ws), String(col), read.ops);
      return { ...out, synced };
    });
  }

  // Helpers

  private apiOf(read: Read): Preview["api"] {
    const { title, version, spec, doc } = read.api;
    return { title, version, spec, operations: read.ops.length, servers: serverCount(doc) };
  }

  /** AC1, AC6: the document from `url` or `text`, parsed and validated; 422 with the parser's path and message. */
  private async read(body: Record<string, unknown>): Promise<Read> {
    const url = typeof body.url === "string" ? body.url.trim() : "";
    const text = typeof body.text === "string" ? body.text : "";
    if (Boolean(url) === Boolean(text)) throw new HubError(400, "send the OpenAPI document as text, or its url");
    const source = url ? await this.fetch(url) : text;
    if (Buffer.byteLength(source, "utf8") > MAX_DOCUMENT_BYTES) throw new HubError(413, "an OpenAPI document is at most 10 MB");
    let api: ApiDocument;
    try {
      api = await parseDocument(source);
    } catch (e) {
      if (e instanceof OpenApiError) throw new HubError(422, `${e.path}: ${e.message}`, { path: e.path, message: e.message });
      throw e;
    }
    let ops: Operation[];
    try {
      ops = operationsOf(api.doc);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      throw new HubError(422, `/: ${message}`, { path: "/", message });
    }
    return { api, ops, source: url ? new URL(url).href : null };
  }

  /** AC1: a GET through the runner's NetGuard (HUB_RUN_ALLOW, HUB_RUN_DENY_PUBLIC; every redirect checked), 10 MB at most. */
  private async fetch(raw: string): Promise<string> {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new HubError(400, `not a URL: ${raw}`);
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new HubError(400, "the document's URL must be http or https");
    let res: RunResponse;
    try {
      res = await send(
        { method: "GET", url: url.href, headers: [{ name: "Accept", value: "application/yaml, application/json, text/yaml, */*" }] },
        { net: this.net, timeoutMs: FETCH_MS, maxBodyBytes: MAX_DOCUMENT_BYTES },
      );
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (e instanceof LimitError && /size/.test(m)) throw new HubError(413, `${url.href}: an OpenAPI document is at most 10 MB`);
      if (e instanceof BlockedError) throw new HubError(422, `${url.href} was not fetched: ${m}`);
      throw new HubError(422, `${url.href} could not be fetched: ${m}`);
    }
    if (res.status < 200 || res.status > 299) throw new HubError(422, `${url.href} answered ${res.status}`);
    if (res.base64) throw new HubError(422, `${url.href} is not UTF-8 text`);
    return res.body;
  }

  /** The collection's notebooks with their beepost data (requests only; the others keep their file names taken). */
  private async existing(ws: unknown, col: unknown): Promise<Existing[]> {
    const out: Existing[] = [];
    for (const n of await this.store.listNotebooks(ws, col)) {
      let data: Record<string, unknown> = {};
      if (n.kind === "request") {
        try {
          data = beepostData((await this.store.getNotebook(ws, col, n.file)).notebook);
        } catch {
          // not readable now: not matched to an operation
        }
      }
      out.push({ file: n.file, name: n.name, data });
    }
    return out;
  }

  /** AC4, AC5: only the beepost cell's data object changes; every other byte of the file stays as it was. */
  private async edit(ws: unknown, col: unknown, file: string, change: (d: Record<string, unknown>) => Record<string, unknown>, user?: string): Promise<void> {
    const current = await this.store.exportNotebook(ws, col, file);
    const text = editBeepostData(current.bytes.toString("utf8"), change);
    await this.store.saveNotebook(ws, col, file, Buffer.from(text, "utf8"), current.version, user);
  }

  /** AC6: the document as it came, and the sync record; a document stored before in the other format goes. A category
   *  not sent keeps the one the record had (US-H2.3/AC1). */
  private async keep(dir: string, read: Read, category: string | null | undefined): Promise<SyncRecord> {
    const before = await this.record(dir);
    const document = DOC_FILES[read.api.format];
    await writeAtomic(join(dir, document), Buffer.from(read.api.text, "utf8"));
    if (before && before.document !== document && Object.values(DOC_FILES).includes(before.document as never)) {
      await rm(join(dir, before.document), { force: true });
    }
    const { title, version, spec } = read.api;
    const record: SyncRecord = {
      document, source: read.source, syncedAt: new Date().toISOString(), title, version, spec,
      category: category === undefined ? (before?.category ?? null) : category,
    };
    await writeAtomic(join(dir, SYNC_FILE), Buffer.from(JSON.stringify(record, null, 2) + "\n"));
    return record;
  }

  private record(dir: string): Promise<SyncRecord | null> {
    return readSyncRecord(dir);
  }
}

/** A collection's sync record (US-H2.3 reads it too); null when it has none or it can't be read. */
export async function readSyncRecord(dir: string): Promise<SyncRecord | null> {
  const bytes = await readIfExists(join(dir, SYNC_FILE));
  if (!bytes) return null;
  try {
    return JSON.parse(bytes.toString("utf8")) as SyncRecord;
  } catch {
    return null;
  }
}
