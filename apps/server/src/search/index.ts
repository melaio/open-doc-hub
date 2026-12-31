// US-H2.5: the hub's built-in search, one interface over two databases. A document is one section of a guide, one API
// Reference endpoint or one notebook; SQLite answers with FTS5 (bm25), Postgres with tsvector and ts_rank. Both index the
// text's `words` (no accents, `đ` as `d`), which a query is cut into too, so `mật khẩu` and `mat khau` find the same
// pages; the highlights and snippets are made here, on the text as written. Every query is filtered to the caller's
// workspaces in SQL, never after it (AC7).
import { headingIds, plainLetters, plainOf, type NotebookFile } from '@beepost-hub/format';
import type { EndpointPage, Reference, RefNode } from '@beepost-hub/openapi';
import type { Database } from '../db';
import type { ApiRefStore } from '../storage/apiref';
import type { SavedPage } from '../storage/comments';
import { HubError } from '../storage/errors';
import { pagesOf, type GuideNode, type GuideRead, type GuideStore } from '../storage/guides';
import type { HubStore } from '../storage/store';

export type SearchKind = 'guide' | 'endpoint' | 'notebook';
export const SCOPES = ['all', 'guides', 'api', 'collections'] as const;
export type SearchScope = (typeof SCOPES)[number];
export const KINDS_OF: Record<SearchScope, SearchKind[]> = {
  all: ['guide', 'endpoint', 'notebook'],
  guides: ['guide'],
  api: ['endpoint'],
  collections: ['notebook'],
};
export const KIND_LABEL: Record<SearchKind, string> = { guide: 'Guides', endpoint: 'API Reference', notebook: 'Collections' };

export interface SearchPreview {
  text?: string;
  method?: string;
  path?: string;
  parameters?: { name: string; in: string; required: boolean }[];
  responses?: { status: string; description: string }[];
}

export interface SearchDoc {
  id: string;
  workspace: string;
  kind: SearchKind;
  title: string;
  heading: string;
  body: string;
  breadcrumb: string;
  route: string;
  method: string;
  path: string;
  url: string;
  section: string;
  collection: string;
  file: string;
  version: string;
  preview: SearchPreview;
}

export interface SearchHit {
  id: string;
  kind: SearchKind;
  workspace: string;
  title: string;
  titleHtml: string;
  snippet: string;
  snippetHtml: string;
  breadcrumb: string;
  breadcrumbHtml: string;
  url: string;
  collection?: string;
  file?: string;
  section?: string;
  method?: string;
  path?: string;
  preview?: SearchPreview;
}

export interface SearchGroup { kind: SearchKind; label: string; count: number; hits: SearchHit[] }
export interface SearchAnswer {
  query: string;
  scope: SearchScope;
  terms: string[];
  total: number;
  groups: SearchGroup[];
  suggestion?: string;
  tookMs: number;
}

/**
 * US-H5.3/AC3: what a group reader's query reaches outside their own workspaces: guide pages (`docKey(ws, path)`) and
 * endpoints (`docKey(ws, col, "METHOD /path")`) the audiences share with them; never a notebook.
 */
export interface SharedDocs { guides: string[]; endpoints: string[] }
export const docKey = (...parts: string[]): string => parts.join('\u001f');

/**
 * Whole workspaces (a member's) and the shared pages and endpoints: the query's filter, in SQL (AC7, US-H5.3/AC3).
 * US-H12.1/AC3: without the guides in the top folders `except`, a public site's other languages.
 */
interface Reach { workspaces: string[]; shared?: SharedDocs; except?: string[] }
const reaches = (q: Reach): boolean => q.workspaces.length > 0 || !!q.shared?.guides.length || !!q.shared?.endpoints.length;

export interface SearchQuery extends Reach {
  raw: string;
  terms: string[];
  kinds: SearchKind[];
  limit: number;
}

export interface SearchBackend {
  init(): Promise<void>;
  replaceAll(docs: SearchDoc[]): Promise<void>;
  upsert(docs: SearchDoc[]): Promise<void>;
  remove(filter: { workspace: string; kind?: SearchKind; collection?: string; file?: string }): Promise<void>;
  search(q: SearchQuery): Promise<{ counts: Partial<Record<SearchKind, number>>; hits: SearchHit[] }>;
  suggest(q: Reach & { terms: string[]; kinds: SearchKind[] }): Promise<string | undefined>;
}

// ---------- text ----------

const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** A text's words as the index and the queries hold them: lower case, without accents, `đ` as `d`. */
export function tokens(text: string): string[] {
  return plainLetters(text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()).match(/[\p{L}\p{N}]+/gu) ?? [];
}
const words = (text: string): string => tokens(text).join(' ');

/** A word as written, its combining accents included. */
const WORD = /[\p{L}\p{N}\p{M}]+/gu;
const isHit = (word: string, terms: string[]): boolean => tokens(word).some((w) => terms.some((t) => w.startsWith(t)));

/** `text` escaped, with `<mark>` around each word that starts with one of `terms`. */
export function highlight(text: string, terms: string[]): string {
  let out = '';
  let last = 0;
  for (const m of text.matchAll(WORD)) {
    if (!isHit(m[0], terms)) continue;
    out += `${escapeHtml(text.slice(last, m.index))}<mark>${escapeHtml(m[0])}</mark>`;
    last = m.index + m[0].length;
  }
  return out + escapeHtml(text.slice(last));
}

/** 28 words of `body` around its first word that `terms` match; its start when none does. */
export function snippetOf(body: string, terms: string[]): string {
  const found = [...body.matchAll(WORD)];
  const from = Math.max(0, found.findIndex((m) => isHit(m[0], terms)) - 8);
  const to = from + 28;
  const start = from > 0 ? found[from]!.index : 0;
  const end = to < found.length ? found[to - 1]!.index + found[to - 1]![0].length : body.length;
  return `${start > 0 ? '…' : ''}${body.slice(start, end)}${end < body.length ? '…' : ''}`;
}

// US-H6.2: in packages/format, so the web UI's anchors count in the same text.
export { plainOf };

function trigrams(s: string): Set<string> {
  const padded = `  ${s}  `;
  const out = new Set<string>();
  for (let i = 0; i + 3 <= padded.length; i++) out.add(padded.slice(i, i + 3));
  return out;
}

function similarity(a: string, b: string): number {
  const x = trigrams(a);
  const y = trigrams(b);
  let hit = 0;
  for (const t of x) if (y.has(t)) hit++;
  return hit / Math.max(1, x.size + y.size - hit);
}

/** A close spelling among the visible words, or undefined; never called with terms from another workspace (AC7). */
export function suggestWord(terms: string[], candidates: Iterable<string>): string | undefined {
  const tried = terms.filter((t) => t.length > 2);
  let best: string | undefined;
  let score = 0.5;
  const seen = new Set<string>();
  for (const raw of candidates) {
    const word = raw.toLowerCase();
    if (word.length < 3 || seen.has(word) || tried.includes(word)) continue;
    seen.add(word);
    for (const term of tried) {
      const s = similarity(term, word);
      if (s > score) { score = s; best = word; }
    }
  }
  return best;
}

export function scopeOf(value: unknown): SearchScope | undefined {
  return typeof value === 'string' && (SCOPES as readonly string[]).includes(value) ? (value as SearchScope) : undefined;
}

export function parseQuery(text: string): { raw: string; terms: string[]; scope?: SearchScope } {
  let scope: SearchScope | undefined;
  const kept: string[] = [];
  for (const part of text.trim().split(/\s+/).filter(Boolean)) {
    const m = /^in:(guides|api|collections)$/i.exec(part);
    if (m) scope = m[1]!.toLowerCase() as SearchScope;
    else kept.push(part);
  }
  const raw = kept.join(' ');
  return { raw, terms: tokens(raw), ...(scope ? { scope } : {}) };
}

// ---------- extraction ----------

const enc = (s: string): string => encodeURIComponent(s);
const seg = (p: string): string => p.split('/').map(enc).join('/');
const guideUrl = (ws: string, path: string, anchor: string): string => `/w/${enc(ws)}/guides/${seg(path)}${anchor ? `#${enc(anchor)}` : ''}`;
const endpointUrl = (ws: string, col: string, method: string, path: string): string => `/w/${enc(ws)}/c/${enc(col)}/api/${method.toUpperCase()}${seg(path)}`;
const notebookUrl = (ws: string, col: string, file: string): string => `/w/${enc(ws)}/c/${enc(col)}/n/${seg(file)}`;

function base(ws: string, kind: SearchKind, id: string, title: string, body: string, breadcrumb: string, url: string, extra: Partial<SearchDoc> = {}): SearchDoc {
  return {
    id, workspace: ws, kind, title, heading: '', body, breadcrumb, route: '', method: '', path: '', url,
    section: '', collection: '', file: '', version: '', preview: { text: body.slice(0, 800) }, ...extra,
  };
}

/** One doc per guide page and one per heading section, at the same anchor ids the page gives its headings (AC3). */
export function guideDocs(ws: string, guide: GuideRead, trail: string[]): SearchDoc[] {
  const lines = guide.body.split(/\r?\n/);
  const found: { depth: number; text: string; line: number }[] = [];
  let fenced = false;
  lines.forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; return; }
    if (fenced) return;
    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) found.push({ depth: m[1]!.length, text: m[2]!, line: i });
  });
  const ids = headingIds(found.map((h) => ({ depth: h.depth, text: h.text })));
  const crumb = [ws, 'Guides', ...trail, guide.title].join(' › ');
  const intro = found.length ? lines.slice(0, found[0]!.line).join('\n') : lines.join('\n');
  const docs: SearchDoc[] = [
    base(ws, 'guide', `guide:${ws}:${guide.path}:page`, guide.title, plainOf(intro), crumb, guideUrl(ws, guide.path, ''), {
      file: guide.path, version: guide.version, preview: { text: plainOf(guide.body).slice(0, 800) },
    }),
  ];
  found.forEach((h, i) => {
    const body = plainOf(lines.slice(h.line + 1, found[i + 1]?.line ?? lines.length).join('\n'));
    docs.push(base(ws, 'guide', `guide:${ws}:${guide.path}:h:${i}`, h.text, body, crumb, guideUrl(ws, guide.path, ids[i]!), {
      heading: h.text, section: ids[i]!, file: guide.path, version: guide.version,
      preview: { text: body.slice(0, 800) },
    }));
  });
  return docs;
}

export function notebookDoc(ws: string, col: string, file: string, version: string, nb: NotebookFile): SearchDoc {
  const beepost = nb.cells.find((c) => c.kind === 'beepost')?.data as Record<string, unknown> | undefined;
  const url = beepost && typeof beepost.url === 'string' ? beepost.url : '';
  const method = beepost && typeof beepost.method === 'string' ? beepost.method : '';
  const markdown = nb.cells.filter((c) => c.kind === 'markdown').map((c) => c.text ?? '').join('\n\n');
  const body = plainOf([file, url, method, markdown].filter(Boolean).join('\n'));
  return base(ws, 'notebook', `notebook:${ws}:${col}:${file}`, nb.name, body, [ws, 'Collections', col].join(' › '), notebookUrl(ws, col, file), {
    collection: col, file, version, route: url, path: url, preview: { text: body.slice(0, 800) },
  });
}

export function endpointDocs(ws: string, col: string, apiTitle: string, ref: Reference, version: string): SearchDoc[] {
  const docs: SearchDoc[] = [];
  const walk = (nodes: RefNode[]): void => {
    for (const node of nodes) {
      if (node.kind === 'group') { walk(node.children); continue; }
      const p = ref.endpoint(node.id);
      if (p) docs.push(endpointDoc(ws, col, apiTitle, p, version));
    }
  };
  walk(ref.tree);
  return docs;
}

function endpointDoc(ws: string, col: string, apiTitle: string, p: EndpointPage, version: string): SearchDoc {
  const params = Object.values(p.parameters).flat();
  const body = [
    `${p.method} ${p.path}`, p.name, p.description ?? '',
    `Parameters: ${params.map((x) => `${x.name} ${x.in}${x.description ? ` — ${x.description}` : ''}`).join('; ')}`,
    `Responses: ${p.responses.map((r) => `${r.status} ${r.description}`).join('; ')}`,
    p.body?.schema?.label ? `Body: ${p.body.schema.label}` : '',
  ].filter(Boolean).join('\n');
  return base(ws, 'endpoint', `endpoint:${ws}:${col}:${p.method}:${p.path}`, p.name, body, [ws, 'API Reference', apiTitle, ...p.folder].join(' › '), endpointUrl(ws, col, p.method, p.path), {
    route: `${p.method} ${p.path}`, method: p.method, path: p.path, collection: col, version,
    preview: {
      method: p.method, path: p.path,
      parameters: params.map((x) => ({ name: x.name, in: x.in, required: x.required })),
      responses: p.responses.map((r) => ({ status: r.status, description: r.description })),
    },
  });
}

// ---------- rows ----------

type Row = Record<string, unknown>;
const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v));
const num = (v: unknown): number => Number(v ?? 0) || 0;

function previewOf(value: unknown): SearchPreview | undefined {
  if (typeof value !== 'string' || !value) return undefined;
  try {
    const v = JSON.parse(value) as SearchPreview;
    return v && typeof v === 'object' ? v : undefined;
  } catch {
    return undefined;
  }
}

function rowHit(r: Row, terms: string[]): SearchHit {
  const title = str(r.title);
  const breadcrumb = str(r.breadcrumb);
  const snippet = snippetOf(str(r.body), terms);
  const collection = str(r.collection);
  const file = str(r.file);
  const section = str(r.section);
  const method = str(r.method);
  const path = str(r.path);
  return {
    id: str(r.doc_id), kind: str(r.kind) as SearchKind, workspace: str(r.workspace),
    title, titleHtml: highlight(title, terms),
    snippet, snippetHtml: highlight(snippet, terms),
    breadcrumb, breadcrumbHtml: highlight(breadcrumb, terms),
    url: str(r.url),
    ...(collection ? { collection } : {}), ...(file ? { file } : {}), ...(section ? { section } : {}),
    ...(method ? { method } : {}), ...(path ? { path } : {}),
    ...(previewOf(r.preview) ? { preview: previewOf(r.preview) } : {}),
  };
}

const valuesOf = (d: SearchDoc): unknown[] => [
  d.id, d.workspace, d.kind, d.title, d.heading, d.body, d.breadcrumb, d.route, d.method, d.path, d.url, d.section,
  d.collection, d.file, d.version, JSON.stringify(d.preview),
];
const COLUMNS = 'doc_id, workspace, kind, title, heading, body, breadcrumb, route, method, path, url, section, collection, file, version, preview';
/** What the queries match, beside the text as written: the words of the title, heading, body and breadcrumb. */
const wordsOf = (d: SearchDoc): string[] => [d.title, d.heading, d.body, d.breadcrumb].map(words);

/** SQLite: the reach as one condition beside MATCH. */
function sqliteScope(q: Reach): { sql: string; params: unknown[] } {
  const parts: string[] = [];
  const params: unknown[] = [];
  if (q.workspaces.length) {
    parts.push(`workspace IN (${q.workspaces.map(() => '?').join(',')})`);
    params.push(...q.workspaces);
  }
  if (q.shared?.guides.length) {
    parts.push(`(kind = 'guide' AND (workspace || char(31) || file) IN (SELECT value FROM json_each(?)))`);
    params.push(JSON.stringify(q.shared.guides));
  }
  if (q.shared?.endpoints.length) {
    parts.push(`(kind = 'endpoint' AND (workspace || char(31) || collection || char(31) || route) IN (SELECT value FROM json_each(?)))`);
    params.push(JSON.stringify(q.shared.endpoints));
  }
  let sql = parts.length ? `(${parts.join(' OR ')})` : '0';
  if (q.except?.length) {
    sql += ` AND NOT (kind = 'guide' AND (${q.except.map(() => 'file LIKE ?').join(' OR ')}))`;
    params.push(...q.except.map((folder) => `${folder}/%`));
  }
  return { sql, params };
}

/** Postgres: the reach as one condition on parameters $at to $at+3. */
function pgScope(q: Reach, at: number): { sql: string; params: unknown[] } {
  return {
    sql: `(workspace = ANY($${at}::text[])
      OR (kind = 'guide' AND (workspace || chr(31) || file) = ANY($${at + 1}::text[]))
      OR (kind = 'endpoint' AND (workspace || chr(31) || collection || chr(31) || route) = ANY($${at + 2}::text[])))
      AND NOT (kind = 'guide' AND file LIKE ANY($${at + 3}::text[]))`,
    params: [q.workspaces, q.shared?.guides ?? [], q.shared?.endpoints ?? [], (q.except ?? []).map((folder) => `${folder}/%`)],
  };
}

function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

// ---------- SQLite FTS5 ----------

export class SqliteSearch implements SearchBackend {
  constructor(private readonly db: Database) {}

  async init(): Promise<void> {
    // Made anew: a virtual table can't get new columns, and the whole index is rewritten at start-up anyway.
    await this.db.exec('DROP TABLE IF EXISTS search_docs');
    await this.db.exec(`CREATE VIRTUAL TABLE search_docs USING fts5(
      doc_id UNINDEXED, workspace UNINDEXED, kind UNINDEXED, title UNINDEXED, heading UNINDEXED, body UNINDEXED,
      breadcrumb UNINDEXED, route, method UNINDEXED, path UNINDEXED, url UNINDEXED, section UNINDEXED,
      collection UNINDEXED, file UNINDEXED, version UNINDEXED, preview UNINDEXED,
      title_text, heading_text, body_text, breadcrumb_text, tokenize = 'unicode61 remove_diacritics 2')`);
  }

  async replaceAll(docs: SearchDoc[]): Promise<void> {
    await this.db.exec('DELETE FROM search_docs');
    await this.upsert(docs);
  }

  async upsert(docs: SearchDoc[]): Promise<void> {
    // 40 rows × 20 columns stays inside SQLite's 999 bound variables.
    for (const part of chunks(docs, 40)) {
      const ids = part.map((d) => d.id);
      await this.db.query(`DELETE FROM search_docs WHERE doc_id IN (${ids.map(() => '?').join(',')})`, ids);
      const rows = part.map(() => `(${Array.from({ length: 20 }, () => '?').join(',')})`).join(',');
      await this.db.query(
        `INSERT INTO search_docs (${COLUMNS}, title_text, heading_text, body_text, breadcrumb_text) VALUES ${rows}`,
        part.flatMap((d) => [...valuesOf(d), ...wordsOf(d)]),
      );
    }
  }

  async remove(filter: { workspace: string; kind?: SearchKind; collection?: string; file?: string }): Promise<void> {
    const where = ['workspace = ?'];
    const params: unknown[] = [filter.workspace];
    if (filter.kind) { where.push('kind = ?'); params.push(filter.kind); }
    if (filter.collection !== undefined) { where.push('collection = ?'); params.push(filter.collection); }
    if (filter.file !== undefined) { where.push('file = ?'); params.push(filter.file); }
    await this.db.query(`DELETE FROM search_docs WHERE ${where.join(' AND ')}`, params);
  }

  private where(q: SearchQuery): { sql: string; params: unknown[] } {
    const match = q.terms.map((t) => `"${t.replace(/"/g, '')}"*`).join(' AND ');
    const scope = sqliteScope(q);
    const sql = ['search_docs MATCH ?', scope.sql, `kind IN (${q.kinds.map(() => '?').join(',')})`];
    return { sql: sql.join(' AND '), params: [match, ...scope.params, ...q.kinds] };
  }

  /** One counts query, then one page of rows per kind: four queries at most, so 20 000 sections stay inside the NFR. */
  async search(q: SearchQuery): Promise<{ counts: Partial<Record<SearchKind, number>>; hits: SearchHit[] }> {
    if (!q.terms.length || !reaches(q) || !q.kinds.length) return { counts: {}, hits: [] };
    const where = this.where(q);
    const scope = sqliteScope(q);
    const counts: Partial<Record<SearchKind, number>> = {};
    for (const r of await this.db.query<Row>(`SELECT kind, count(*) AS n FROM search_docs WHERE ${where.sql} GROUP BY kind`, where.params)) {
      counts[str(r.kind) as SearchKind] = num(r.n);
    }
    // A title match beats a heading-only match, and a page (heading '') comes before its own sections.
    const order = `(CASE WHEN lower(path) = lower(?) OR lower(route) = lower(?) OR lower(method) = lower(?) THEN 0 ELSE 1 END),
      (CASE WHEN instr(title_text, ?) > 0 THEN 0 ELSE 1 END),
      (CASE WHEN heading = '' THEN 0 ELSE 1 END),
      bm25(search_docs, 0, 0, 0, 0, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 10, 5, 1, 0.5) ASC`;
    const exact = q.raw.trim();
    const stem = q.terms[0] ?? '';
    const hits: SearchHit[] = [];
    for (const kind of q.kinds) {
      if (!counts[kind]) continue;
      const rows = await this.db.query<Row>(
        `SELECT doc_id, workspace, kind, title, heading, body, breadcrumb, route, method, path, url, section, collection, file, preview
         FROM search_docs WHERE search_docs MATCH ? AND ${scope.sql} AND kind = ?
         ORDER BY ${order}
         LIMIT ?`,
        [where.params[0], ...scope.params, kind, exact, exact, exact, stem, q.limit],
      );
      hits.push(...rows.map((r) => rowHit(r, q.terms)));
    }
    return { counts, hits };
  }

  async suggest(q: Reach & { terms: string[]; kinds: SearchKind[] }): Promise<string | undefined> {
    if (!reaches(q) || !q.kinds.length) return undefined;
    const scope = sqliteScope(q);
    const rows = await this.db.query<Row>(
      `SELECT title, heading, body FROM search_docs WHERE ${scope.sql} AND kind IN (${q.kinds.map(() => '?').join(',')})`,
      [...scope.params, ...q.kinds],
    );
    const candidates = new Set<string>();
    for (const r of rows) for (const t of tokens(`${str(r.title)} ${str(r.heading)} ${str(r.body)}`)) candidates.add(t);
    return suggestWord(q.terms, candidates);
  }
}

// ---------- Postgres ----------

const pathWords = (d: SearchDoc): string => `${d.route} ${d.path}`.replace(/[^A-Za-z0-9]+/g, ' ').trim();
/** A row's 21 parameters: COLUMNS, path_text, then the words of the title (title_text), heading, body and breadcrumb. */
const PG_PARAMS = 21;
const valuesOfPg = (d: SearchDoc): unknown[] => [...valuesOf(d), pathWords(d), ...wordsOf(d)];

/**
 * Row `i` of an insert. The vector is stored on the row and indexed: ranking 20 000 candidates reads it instead of
 * building five to_tsvector()s per row. It is built from words, never from the text as written: Postgres keeps accents,
 * and `/v1/refunds` is one URL token to its parser.
 */
function pgRow(i: number): string {
  const p = (n: number): string => `$${i * PG_PARAMS + n}::text`;
  const vector = ([[18, 'A'], [19, 'B'], [17, 'A'], [21, 'C'], [20, 'D']] as const)
    .map(([n, weight]) => `setweight(to_tsvector('simple', ${p(n)}), '${weight}')`).join(' || ');
  return `(${Array.from({ length: 18 }, (_, j) => p(j + 1)).join(',')}, ${vector})`;
}

export class PostgresSearch implements SearchBackend {
  constructor(private readonly db: Database) {}

  async init(): Promise<void> {
    await this.db.exec(`CREATE TABLE IF NOT EXISTS search_docs (
      doc_id text PRIMARY KEY, workspace text NOT NULL, kind text NOT NULL, title text NOT NULL, heading text NOT NULL,
      body text NOT NULL, breadcrumb text NOT NULL, route text NOT NULL, method text NOT NULL, path text NOT NULL,
      url text NOT NULL, section text NOT NULL, collection text NOT NULL, file text NOT NULL, version text NOT NULL,
      preview text NOT NULL DEFAULT '', path_text text NOT NULL DEFAULT '', title_text text NOT NULL DEFAULT '', search_vector tsvector)`);
    // An older hub's table gets the columns it lacks; the whole index is rewritten at start-up (<search.reindex/>).
    await this.db.exec("ALTER TABLE search_docs ADD COLUMN IF NOT EXISTS title_text text NOT NULL DEFAULT ''");
    await this.db.exec("ALTER TABLE search_docs ADD COLUMN IF NOT EXISTS path_text text NOT NULL DEFAULT ''");
    await this.db.exec('ALTER TABLE search_docs ADD COLUMN IF NOT EXISTS search_vector tsvector');
    await this.db.exec('CREATE INDEX IF NOT EXISTS search_docs_ws ON search_docs (workspace, kind)');
    await this.db.exec('DROP INDEX IF EXISTS search_docs_tsv');
    await this.db.exec('CREATE INDEX IF NOT EXISTS search_docs_vec ON search_docs USING gin (search_vector)');
    try { await this.db.exec('CREATE EXTENSION IF NOT EXISTS pg_trgm'); } catch { /* not allowed for this role */ }
  }

  async replaceAll(docs: SearchDoc[]): Promise<void> {
    await this.db.exec('DELETE FROM search_docs');
    await this.upsert(docs);
  }

  async upsert(docs: SearchDoc[]): Promise<void> {
    for (const part of chunks(docs, 200)) {
      // One vector build per row here, not one per candidate at query time.
      const rows = part.map((_, i) => pgRow(i)).join(',');
      await this.db.query(
        `INSERT INTO search_docs (${COLUMNS}, path_text, title_text, search_vector) VALUES ${rows} ON CONFLICT (doc_id) DO UPDATE SET
          workspace = EXCLUDED.workspace, kind = EXCLUDED.kind, title = EXCLUDED.title, heading = EXCLUDED.heading,
          body = EXCLUDED.body, breadcrumb = EXCLUDED.breadcrumb, route = EXCLUDED.route, method = EXCLUDED.method,
          path = EXCLUDED.path, url = EXCLUDED.url, section = EXCLUDED.section, collection = EXCLUDED.collection,
          file = EXCLUDED.file, version = EXCLUDED.version, preview = EXCLUDED.preview, path_text = EXCLUDED.path_text,
          title_text = EXCLUDED.title_text, search_vector = EXCLUDED.search_vector`,
        part.flatMap(valuesOfPg),
      );
    }
  }

  async remove(filter: { workspace: string; kind?: SearchKind; collection?: string; file?: string }): Promise<void> {
    const where = ['workspace = $1'];
    const params: unknown[] = [filter.workspace];
    if (filter.kind) { where.push(`kind = $${params.length + 1}`); params.push(filter.kind); }
    if (filter.collection !== undefined) { where.push(`collection = $${params.length + 1}`); params.push(filter.collection); }
    if (filter.file !== undefined) { where.push(`file = $${params.length + 1}`); params.push(filter.file); }
    await this.db.query(`DELETE FROM search_docs WHERE ${where.join(' AND ')}`, params);
  }

  /** The SQLite backend's shape: one counts query, then one page of rows per kind. */
  async search(q: SearchQuery): Promise<{ counts: Partial<Record<SearchKind, number>>; hits: SearchHit[] }> {
    if (!q.terms.length || !reaches(q) || !q.kinds.length) return { counts: {}, hits: [] };
    const query = q.terms.map((t) => `${t}:*`).join(' & ');
    const counts: Partial<Record<SearchKind, number>> = {};
    const scope = pgScope(q, 3);
    const total = await this.db.query<Row>(
      `SELECT kind, count(*)::int AS n FROM search_docs, to_tsquery('simple', $1) AS query
       WHERE query @@ search_vector AND kind = ANY($2::text[]) AND ${scope.sql} GROUP BY kind`,
      [query, q.kinds, ...scope.params],
    );
    for (const r of total) counts[str(r.kind) as SearchKind] = num(r.n);
    const exact = q.raw.trim();
    const stem = q.terms[0] ?? '';
    const hits: SearchHit[] = [];
    for (const kind of q.kinds) {
      if (!counts[kind]) continue;
      const rows = await this.db.query<Row>(
        `SELECT doc_id, workspace, kind, title, heading, body, breadcrumb, route, method, path, url, section, collection, file, preview
         FROM search_docs, to_tsquery('simple', $1) AS query
         WHERE query @@ search_vector AND kind = $2 AND ${scope.sql}
         ORDER BY (CASE WHEN lower(path) = lower($7) OR lower(route) = lower($7) OR lower(method) = lower($7) THEN 0 ELSE 1 END),
           (CASE WHEN title_text LIKE '%' || $8 || '%' THEN 0 ELSE 1 END),
           (CASE WHEN heading = '' THEN 0 ELSE 1 END),
           ts_rank(search_vector, query) DESC
         LIMIT $9`,
        [query, kind, ...scope.params, exact, stem, q.limit],
      );
      hits.push(...rows.map((r) => rowHit(r, q.terms)));
    }
    return { counts, hits };
  }

  async suggest(q: Reach & { terms: string[]; kinds: SearchKind[] }): Promise<string | undefined> {
    const term = q.terms.find((t) => t.length > 2);
    if (!term || !reaches(q) || !q.kinds.length) return undefined;
    const scope = pgScope(q, 2);
    try {
      const rows = await this.db.query<Row>(
        `SELECT word FROM search_docs, unnest(string_to_array(title_text, ' ')) AS word
         WHERE kind = ANY($1::text[]) AND ${scope.sql} AND length(word) > 2 AND word % $6
         GROUP BY word ORDER BY max(similarity(word, $6)) DESC LIMIT 1`,
        [q.kinds, ...scope.params, term],
      );
      if (rows[0]?.word) return str(rows[0].word);
    } catch { /* pg_trgm is not installed */ }
    const rows = await this.db.query<Row>(
      `SELECT title, heading, body FROM search_docs WHERE kind = ANY($1::text[]) AND ${scope.sql}`,
      [q.kinds, ...scope.params],
    );
    const candidates = new Set<string>();
    for (const r of rows) for (const t of tokens(`${str(r.title)} ${str(r.heading)} ${str(r.body)}`)) candidates.add(t);
    return suggestWord(q.terms, candidates);
  }
}

// ---------- the service ----------

export class SearchService {
  private readonly backend: SearchBackend;

  constructor(
    private readonly database: Database, private readonly store: HubStore, private readonly guides: GuideStore, private readonly apiref: ApiRefStore,
    /** US-H6.2: told of each page write the index is refreshed for, before the refresh; it must not throw. */
    private readonly onSaved?: (ws: string, page: SavedPage) => Promise<void>,
  ) {
    this.backend = database.dialect === 'postgres' ? new PostgresSearch(database) : new SqliteSearch(database);
  }

  /** AC8: make the tables, then index what the hub has; files missing from the index are added. */
  async start(): Promise<void> {
    await this.backend.init();
    await this.reindex();
  }

  async reindex(): Promise<number> {
    const docs = await this.collect();
    await this.backend.replaceAll(docs);
    return docs.length;
  }

  /**
   * API-SEARCH-QUERY: the visible workspaces are the query's own filter (AC7), never a later one. US-H5.3/AC3: so are
   * the pages and endpoints shared with a group reader, read per query (AC5: a change shows on the next one).
   * US-H12.1/AC3: `except` names the top guide folders left out.
   */
  async answer(visible: Set<string> | undefined, params: { q?: unknown; scope?: unknown; ws?: unknown }, shared?: SharedDocs, except?: string[]): Promise<SearchAnswer> {
    const started = Date.now();
    const text = typeof params.q === 'string' ? params.q.slice(0, 500) : '';
    const parsed = parseQuery(text);
    const scope = scopeOf(params.scope) ?? parsed.scope ?? 'all';
    const workspaces = await this.names(visible, params.ws);
    const want = typeof params.ws === 'string' ? params.ws.trim() : '';
    const inWs = (key: string): boolean => !want || key.startsWith(docKey(want, ''));
    const reach: Reach = { workspaces, shared: { guides: (shared?.guides ?? []).filter(inWs), endpoints: (shared?.endpoints ?? []).filter(inWs) }, except };
    const groups: SearchGroup[] = KINDS_OF[scope].map((kind) => ({ kind, label: KIND_LABEL[kind], count: 0, hits: [] }));
    if (!parsed.terms.length || !reaches(reach)) {
      return { query: parsed.raw, scope, terms: parsed.terms, total: 0, groups, tookMs: Date.now() - started };
    }
    const found = await this.backend.search({ ...reach, raw: parsed.raw, terms: parsed.terms, kinds: KINDS_OF[scope], limit: 10 });
    for (const group of groups) {
      group.count = found.counts[group.kind] ?? 0;
      group.hits = found.hits.filter((hit) => hit.kind === group.kind);
    }
    const total = groups.reduce((n, g) => n + g.count, 0);
    const suggestion = total === 0 ? await this.backend.suggest({ ...reach, terms: parsed.terms, kinds: KINDS_OF[scope] }) : undefined;
    return { query: parsed.raw, scope, terms: parsed.terms, total, groups, ...(suggestion ? { suggestion } : {}), tookMs: Date.now() - started };
  }

  /** AC8: a saved guide's sections, at once; the page's old sections go first. */
  async guide(ws: unknown, path: unknown): Promise<void> {
    const name = String(ws);
    const rel = String(path).replace(/\.md$/, '');
    await this.onSaved?.(name, { guide: rel });
    await this.backend.remove({ workspace: name, kind: 'guide', file: rel });
    try {
      const guide = await this.guides.get(ws, path);
      const tree = await this.guides.tree(ws);
      await this.backend.upsert(guideDocs(name, guide, trailOf(tree, guide.path)));
    } catch (e) {
      if (!(e instanceof HubError && e.status === 404)) throw e;
    }
  }

  async notebook(ws: unknown, col: unknown, file: unknown): Promise<void> {
    const name = String(ws);
    const collection = String(col);
    const rel = String(file);
    await this.onSaved?.(name, { collection, file: rel });
    await this.backend.remove({ workspace: name, kind: 'notebook', collection, file: rel });
    try {
      const nb = await this.store.getNotebook(ws, col, rel);
      await this.backend.upsert([notebookDoc(name, collection, rel, nb.version, nb.notebook)]);
    } catch (e) {
      if (!(e instanceof HubError && e.status === 404)) throw e;
    }
  }

  async notebooksOf(ws: unknown, col: unknown): Promise<void> {
    const name = String(ws);
    const collection = String(col);
    await this.backend.remove({ workspace: name, kind: 'notebook', collection });
    for (const n of await this.store.listNotebooks(ws, col)) {
      try {
        const nb = await this.store.getNotebook(ws, col, n.file);
        await this.backend.upsert([notebookDoc(name, collection, n.file, nb.version, nb.notebook)]);
      } catch { /* not readable now */ }
    }
  }

  async endpointsOf(ws: unknown, col: unknown): Promise<void> {
    const name = String(ws);
    const collection = String(col);
    await this.backend.remove({ workspace: name, kind: 'endpoint', collection });
    try {
      const api = await this.apiref.endpoints(ws, col);
      await this.backend.upsert(endpointDocs(name, collection, api.api.title, api.ref, api.version));
    } catch (e) {
      if (!(e instanceof HubError && e.status === 404)) throw e;
    }
  }

  async collection(ws: unknown, col: unknown): Promise<void> {
    await this.onSaved?.(String(ws), { collection: String(col) });
    await this.notebooksOf(ws, col);
    await this.endpointsOf(ws, col);
  }

  /** US-H3.1/AC1: a renamed workspace's entries, under its new name only. */
  async renamedWorkspace(from: string, to: string): Promise<void> {
    await this.backend.remove({ workspace: from });
    await this.backend.remove({ workspace: to });
    await this.backend.upsert(await this.docsOf(to));
  }

  /** US-H3.2/AC1: a trashed workspace leaves the results. */
  async removedWorkspace(ws: string): Promise<void> {
    await this.backend.remove({ workspace: ws });
  }

  /** US-H3.2/AC1: a trashed collection's notebooks and endpoints leave the results. */
  async removedCollection(ws: string, col: string): Promise<void> {
    await this.backend.remove({ workspace: ws, collection: col });
  }

  /** US-H3.2/AC4: a restored workspace's entries, under the name it came back with. */
  async restoredWorkspace(ws: string): Promise<void> {
    await this.renamedWorkspace(ws, ws);
  }

  /** US-H3.1/AC3: a renamed collection's notebooks and endpoints, under its new name only. */
  async renamedCollection(ws: string, from: string, to: string): Promise<void> {
    await this.backend.remove({ workspace: ws, collection: from });
    await this.collection(ws, to);
  }

  private async names(visible: Set<string> | undefined, ws: unknown): Promise<string[]> {
    const all = visible ? [...visible] : (await this.store.listWorkspaces()).map((w) => w.name);
    const want = typeof ws === 'string' ? ws.trim() : '';
    return (want ? all.filter((n) => n === want) : all).sort();
  }

  private async collect(): Promise<SearchDoc[]> {
    const out: SearchDoc[] = [];
    for (const w of await this.store.listWorkspaces()) out.push(...(await this.docsOf(w.name)));
    return out;
  }

  /** Every entry of one workspace: its guides, and each collection's notebooks and endpoints. */
  private async docsOf(ws: string): Promise<SearchDoc[]> {
    const out: SearchDoc[] = [];
    let tree: GuideNode[] = [];
    try { tree = await this.guides.tree(ws); } catch { /* no guides */ }
    for (const { path } of pagesOf(tree)) {
      try {
        const guide = await this.guides.get(ws, path);
        out.push(...guideDocs(ws, guide, trailOf(tree, guide.path)));
      } catch { /* skipped */ }
    }
    for (const c of await this.store.listCollections(ws)) {
      for (const n of await this.store.listNotebooks(ws, c.name)) {
        try {
          const nb = await this.store.getNotebook(ws, c.name, n.file);
          out.push(notebookDoc(ws, c.name, n.file, nb.version, nb.notebook));
        } catch { /* skipped */ }
      }
      try {
        const api = await this.apiref.endpoints(ws, c.name);
        out.push(...endpointDocs(ws, c.name, api.api.title, api.ref, api.version));
      } catch { /* no OpenAPI document */ }
    }
    return out;
  }
}

/** The groups a page is in; a folder's own page is the folder, so it is not in it (US-H7.3/AC3). */
function trailOf(nodes: GuideNode[], path: string): string[] {
  for (const n of nodes) {
    if (n.kind === 'group' && (path === n.path || path.startsWith(`${n.path}/`))) return n.page === path ? [] : [n.title, ...trailOf(n.children, path)];
  }
  return [];
}
