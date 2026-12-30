// The request page's layout (US-P114.1.1): the editor above the response ("rows") or beside it
// ("cols"), the drag edge between them, and the size each direction keeps of its own.
import type { BeepostLayout } from "../types";

export type SplitDir = "rows" | "cols";

// Where the layout was kept before Settings.beepost.layout (US-P114.1.3): read once to move it there, then removed.
export const SPLIT_KEY = "melaio:beepost-split";
export const EDIT_H_KEY = "melaio:beepost-edit-h";
export const EDIT_W_KEY = "melaio:beepost-edit-w";

/** The edge between the panels: a grid track of its own, in the direction dragged. */
export const HANDLE = 10;
/** How small the editor and the response may get, however far the edge is dragged (AC4). */
export const MIN_REQUEST = 220;
export const MIN_RESPONSE = 280;
/** The editor's share when it was never dragged: 42% above the response, 50% beside it (AC3). */
export const DEFAULT_PCT: Record<SplitDir, number> = { rows: 42, cols: 50 };

/** The direction a stored value names: only "cols" is side by side, anything else is rows. */
export const dirOf = (stored: string | null | undefined): SplitDir => (stored === "cols" ? "cols" : "rows");

/** The editor's smallest and largest size for a split `total` long (its width in cols, its height in rows). */
export function bounds(total: number): { min: number; max: number } {
  return { min: MIN_REQUEST, max: Math.max(MIN_REQUEST, Math.round(total - HANDLE - MIN_RESPONSE)) };
}

/** A size brought inside the bounds; what a drag stops at. */
export function clampSize(size: number, total: number): number {
  const { min, max } = bounds(total);
  return Math.round(Math.min(max, Math.max(min, size)));
}

/** The direction's default size for a split `total` long: 42% in rows, 50% in cols, within the bounds. */
export const defaultSize = (dir: SplitDir, total: number): number => clampSize((total * DEFAULT_PCT[dir]) / 100, total);

/** The size as the grid takes it — the default share when none was dragged, and the bounds even when the window shrinks later. */
export function cssSize(dir: SplitDir, size?: number): string {
  return `clamp(${MIN_REQUEST}px, ${size ? `${Math.round(size)}px` : `${DEFAULT_PCT[dir]}%`}, calc(100% - ${HANDLE + MIN_RESPONSE}px))`;
}

/** The split's inside length in the direction dragged: its width in cols, its height in rows, padding left out. */
export function innerSize(el: HTMLElement | null, dir: SplitDir): number {
  if (!el) return 0;
  const cs = getComputedStyle(el);
  return dir === "cols"
    ? el.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0)
    : el.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0);
}

// Code snippet's on / off and its width, kept in the webview's localStorage before US-P114.1.3 too.
export const CURL_KEY = "melaio:beepost-curl";
export const CURL_W_KEY = "melaio:beepost-curl-w";
/** Every key Beepost's layout had before Settings.beepost.layout (US-P114.1.3/AC2). */
export const LEGACY_KEYS = [SPLIT_KEY, EDIT_H_KEY, EDIT_W_KEY, CURL_KEY, CURL_W_KEY] as const;

/** A size as Settings keep it: whole pixels above 0, or nothing. */
export const px = (v: unknown): number | undefined => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.round(n) : undefined; };

type KeyStore = Pick<Storage, "getItem" | "removeItem">;

/** What the old keys held, as Settings.beepost.layout fields (Code snippet off and missing sizes left out). */
export function legacyLayout(s: KeyStore): BeepostLayout {
  const out: BeepostLayout = {};
  const dir = s.getItem(SPLIT_KEY);
  if (dir === "rows" || dir === "cols") out.dir = dir;
  const editH = px(s.getItem(EDIT_H_KEY)), editW = px(s.getItem(EDIT_W_KEY)), curlW = px(s.getItem(CURL_W_KEY));
  if (editH) out.editH = editH;
  if (editW) out.editW = editW;
  if (s.getItem(CURL_KEY) === "1") out.curl = true;
  if (curlW) out.curlW = curlW;
  return out;
}

export type LegacyMove = "none" | "moved" | "failed";

/** AC2: the old keys' values go into Settings (a field Settings already hold stays as it is), then the keys are removed.
 *  A refused save keeps them, for the next app run. */
export async function migrateLegacyLayout(cur: BeepostLayout | undefined, s: KeyStore, save: (layout: BeepostLayout) => Promise<boolean>): Promise<LegacyMove> {
  const kept = LEGACY_KEYS.filter((k) => s.getItem(k) !== null);
  if (!kept.length) return "none";
  const patch = Object.fromEntries(Object.entries(legacyLayout(s)).filter(([k]) => cur?.[k as keyof BeepostLayout] === undefined)) as BeepostLayout;
  if (Object.keys(patch).length && !(await save(patch))) return "failed";
  for (const k of kept) s.removeItem(k);
  return "moved";
}

let moving: Promise<LegacyMove> | undefined;
/** migrateLegacyLayout once per app run, for whichever asks first: Beepost's request page or Settings › Beepost. */
export function moveLegacyLayout(...a: Parameters<typeof migrateLegacyLayout>): Promise<LegacyMove> {
  return (moving ??= migrateLegacyLayout(...a).catch((): LegacyMove => "failed"));
}
