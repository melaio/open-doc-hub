// Copied from Melaio by scripts/port-docs-editor.mjs: do not edit by hand.
/**
 * Heading slugs — the TypeScript half of a two-language algorithm.
 *
 * Must stay byte-identical to `src-tauri/crates/engine/src/slug.rs`. The Rust
 * indexer stores slugs for the outline and for `#fragment` links; the renderer
 * puts ids on the actual DOM. If the two disagree, clicking an outline entry
 * silently does nothing.
 */

export function slugify(text: string): string {
  let out = '';
  for (const ch of text) {
    if (isAlphanumeric(ch) || ch === '-' || ch === '_') {
      out += ch.toLowerCase();
    } else if (/\s/.test(ch) || ch === '-') {
      out += '-';
    }
  }
  return out.replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '');
}

function isAlphanumeric(ch: string): boolean {
  // Matches Rust's `char::is_alphanumeric`, which is Unicode-aware.
  return /[\p{L}\p{Nd}\p{Nl}\p{No}]/u.test(ch);
}

/** Stateful slugger that disambiguates repeats as `x`, `x-1`, `x-2`. */
export class Slugger {
  private seen = new Map<string, number>();

  slug(text: string): string {
    const base = slugify(text) || 'section';
    const n = this.seen.get(base);
    if (n === undefined) {
      this.seen.set(base, 0);
      return base;
    }
    const next = n + 1;
    this.seen.set(base, next);
    return `${base}-${next}`;
  }

  reset() {
    this.seen.clear();
  }
}
