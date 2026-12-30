// US-H10.2: a workspace's brand: its logo, site name and colour, on its docs portal and public site. One row per
// workspace; raw SQL over workspace_brand, on SQLite and Postgres alike.
import type { Database } from "../db";
import { HubError } from "./errors";
import type { HubStore } from "./store";

export const MAX_TITLE = 60;
/** A logo as a data URL: about 100 KB of image once base64. */
export const MAX_LOGO_CHARS = 140_000;
const MAX_URL = 2000;
const COLOR = /^#[0-9a-f]{6}$/i;
const DATA_LOGO = /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/]+=*$/;

export interface Brand { color: string | null; logo: string | null; title: string | null; updatedAt: string | null }
export const NO_BRAND: Brand = { color: null, logo: null, title: null, updatedAt: null };

const blank = (v: unknown): boolean => v === undefined || v === null || v === "";

export function colorOf(v: unknown): string | null {
  if (blank(v)) return null;
  if (typeof v !== "string" || !COLOR.test(v)) throw new HubError(400, "color must be #rrggbb");
  return v.toLowerCase();
}

export function titleOf(v: unknown): string | null {
  if (blank(v)) return null;
  if (typeof v !== "string") throw new HubError(400, "title must be text");
  const t = v.trim();
  if (t.length > MAX_TITLE) throw new HubError(400, `title must be at most ${MAX_TITLE} characters`);
  return t || null;
}

/** An https URL, or a PNG, JPEG, WebP or SVG image as a base64 data URL; nothing else (no javascript:, no HTML). */
export function logoOf(v: unknown): string | null {
  if (blank(v)) return null;
  if (typeof v !== "string") throw new HubError(400, "logo must be text");
  if (v.startsWith("data:")) {
    if (!DATA_LOGO.test(v)) throw new HubError(400, "logo must be a PNG, JPEG, WebP or SVG image");
    if (v.length > MAX_LOGO_CHARS) throw new HubError(400, "logo is too large (about 100 KB at most)");
    return v;
  }
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    throw new HubError(400, "logo must be an https URL or an image");
  }
  if (url.protocol !== "https:" || v.length > MAX_URL) throw new HubError(400, "logo must be an https URL or an image");
  return v;
}

interface Row { color: string | null; logo: string | null; title: string | null; updated_at: string }

export class BrandStore {
  constructor(readonly database: Database, readonly store: HubStore) {}

  private sql(text: string): string {
    if (this.database.dialect !== "postgres") return text;
    let i = 0;
    return text.replace(/\?/g, () => `$${++i}`);
  }

  /** AC1 (API-BRAND-GET, API-PUBLIC-TREE): the brand, all null until an owner sets one. */
  async get(ws: unknown): Promise<Brand> {
    const [r] = await this.database.query<Row>(this.sql("SELECT color, logo, title, updated_at FROM workspace_brand WHERE workspace_id = ?"), [await this.store.workspaceId(ws)]);
    return r ? { color: r.color, logo: r.logo, title: r.title, updatedAt: r.updated_at } : NO_BRAND;
  }

  /** AC2 (API-BRAND-SET): the whole brand at once; a field left out or empty goes back to the default. */
  async set(ws: unknown, body: Record<string, unknown> | undefined, userId: string): Promise<Brand> {
    const brand = { color: colorOf(body?.color), logo: logoOf(body?.logo), title: titleOf(body?.title) };
    const wsId = await this.store.workspaceId(ws);
    const at = new Date().toISOString();
    await this.database.batch([{
      sql: "INSERT INTO workspace_brand (workspace_id, color, logo, title, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT (workspace_id) DO UPDATE SET color = excluded.color, logo = excluded.logo, title = excluded.title, " +
        "updated_by = excluded.updated_by, updated_at = excluded.updated_at",
      params: [wsId, brand.color, brand.logo, brand.title, userId, at],
    }]);
    return { ...brand, updatedAt: at };
  }
}
