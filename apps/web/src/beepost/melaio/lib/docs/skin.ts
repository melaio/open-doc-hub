// Copied from Melaio by scripts/port-docs-editor.mjs: do not edit by hand.
// The reading layer over a rendered document: it recognises the shapes plain Markdown already has (front matter, a
// checklist, a list of dated decisions, a list of links, a status column…) and draws them as what they mean.
// Display only: it runs on the reader's DOM after the HTML was sanitised (DocView), never touches the file, and adds
// no syntax. Text goes in through textContent and existing nodes are moved, so nothing here can bring in HTML.
// Styles: styles/docskin.css. Off with Aa › Look › Plain.

type Tone = "ok" | "warn" | "bad" | "muted";

const TONES: Record<Tone, string[]> = {
  ok: ["done", "pass", "passed", "ok", "approved", "completed", "active", "stable", "xong", "đạt", "hoàn thành", "đã duyệt"],
  warn: ["doing", "in progress", "review", "in review", "draft", "partial", "pending", "wip", "đang làm", "nháp", "chờ duyệt"],
  bad: ["fail", "failed", "error", "blocked", "broken", "rejected", "lỗi", "không đạt"],
  muted: ["todo", "to do", "open", "skipped", "deprecated", "archived", "n/a", "chưa làm"],
};
const STATUS = new Map<string, Tone>((Object.keys(TONES) as Tone[]).flatMap((t) => TONES[t].map((w): [string, Tone] => [w, t])));

/** Paragraphs opening with one of these in bold ("**Done when:** …") are drawn as a callout of that kind. */
const KEYED: Record<string, string> = {
  "done when": "tip", "goal": "info", "mục tiêu": "info", "tl;dr": "info", "tóm tắt": "info",
  "note": "note", "lưu ý": "note", "ghi chú": "note", "tip": "tip", "mẹo": "tip",
  "important": "important", "quan trọng": "important", "warning": "warning", "cảnh báo": "warning",
};

const DATE = /^(\d{4}-\d{2}-\d{2})(?!\d)\s*[·:—–-]?\s*/;
const ID = /^(AC|FR|NFR|US|BR|ADR|REQ|TC)[-.]?[A-Z]*\d[\w.]*$/;
const NUMBER = /^[-+−]?[$€₫]?\d[\d.,\s]*(%|ms|s|KB|MB|GB|k|M)?$/;
const NOT_A_QUANTITY = /^(#|id|no\.?|stt)?$/i;
const LEAD_MAX = 320;
const CARDS_MAX = 24;

const textOf = (n: Node) => (n.textContent ?? "").trim();

function make(tag: string, cls: string, text?: string): HTMLElement {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function pill(text: string, tone: Tone) {
  return make("span", `md-pill md-pill--${tone}`, text);
}

/** Draws the layer over a host whose innerHTML was just set from `source`. */
export function decorate(host: HTMLElement, source: string) {
  head(host, source);
  for (const p of Array.from(host.querySelectorAll<HTMLElement>(":scope > p"))) keyed(p);
  for (const t of Array.from(host.querySelectorAll<HTMLTableElement>("table"))) table(t);
  for (const l of Array.from(host.querySelectorAll<HTMLElement>("ul, ol"))) list(l);
  for (const s of Array.from(host.querySelectorAll<HTMLElement>("li strong"))) {
    const id = textOf(s);
    if (ID.test(id) && textOf(s.closest("li")!).startsWith(id)) s.classList.add("md-id");
  }
}

// ---- the top of the document

/** Lines of a block scalar without their common indent, trailing blank lines dropped. */
function dedent(lines: string[]): string[] {
  const ls = [...lines];
  while (ls.length && !ls[ls.length - 1].trim()) ls.pop();
  const indent = Math.min(...ls.filter((l) => l.trim()).map((l) => /^\s*/.exec(l)![0].length));
  return ls.map((l) => l.slice(Number.isFinite(indent) ? indent : 0));
}

/** YAML folding: lines join with a space, a blank line becomes a line break. */
const fold = (lines: string[]) =>
  lines.map((l) => l.trim()).reduce((acc, l) => (!l ? acc + "\n" : acc && !acc.endsWith("\n") ? `${acc} ${l}` : acc + l), "");

/** Front matter's `key: value` entries (block scalars `>` / `|` and plain values over several lines included), and whether they are all of it. */
function parseFrontMatter(source: string): { props: [string, string][]; whole: boolean } {
  const lines = source.split(/\r?\n/);
  if (lines[0].trim() !== "---") return { props: [], whole: false };
  const end = lines.findIndex((l, i) => i > 0 && (l.trim() === "---" || l.trim() === "..."));
  if (end < 0) return { props: [], whole: false };
  const body = lines.slice(1, end);
  const props: [string, string][] = [];
  let whole = true;
  for (let i = 0; i < body.length; i += 1) {
    if (!body[i].trim()) continue;
    const m = /^([A-Za-z][\w-]*):(?:\s+(.*))?$/.exec(body[i]);
    if (!m) {
      whole = false;
      continue;
    }
    // The indented (and blank) lines that follow belong to this key.
    const more: string[] = [];
    while (i + 1 < body.length && (!body[i + 1].trim() || /^\s/.test(body[i + 1]))) more.push(body[++i]);
    let v = (m[2] ?? "").trim();
    const block = /^([|>])[+-]?\d*$/.exec(v);
    if (block) {
      const text = dedent(more);
      v = (block[1] === "|" ? text.join("\n") : fold(text)).trim();
    } else {
      const cont = more.map((l) => l.trim()).filter(Boolean);
      // A list or a nested map is not a flat value.
      if (cont.length && (!v || cont.some((l) => /^(- |-$|#|[\w-]+:(\s|$))/.test(l)))) {
        whole = false;
        continue;
      }
      v = [v, ...cont].join(" ").replace(/^\[(.*)\]$/s, "$1").replace(/^(["'])(.*)\1$/s, "$2").trim();
    }
    if (v) props.push([m[1], v]);
    else whole = false;
  }
  return { props, whole };
}

/** Front matter's flat `key: value` entries. Nested values are left out; the title and tags show elsewhere, so only `all` has them. */
export function frontMatterProps(source: string, all = false): [string, string][] {
  const { props } = parseFrontMatter(source);
  if (all) return props;
  return props.filter(([k]) => k !== "title" && k !== "tags").slice(0, 12);
}

/** The properties as the reader draws them: names, values, and statuses as pills. */
function propsList(props: [string, string][]): HTMLElement {
  const dl = make("dl", "md-props");
  for (const [k, v] of props) {
    const row = make("div", "md-prop");
    const dd = make("dd", "");
    const tone = STATUS.get(v.toLowerCase());
    dd.append(tone ? pill(v, tone) : v);
    row.append(make("dt", "", k), dd);
    dl.append(row);
  }
  return dl;
}

/** A front matter block drawn for the editor, or null when a line of it (nested value, comment) would not show. */
export function frontMatterView(source: string): HTMLElement | null {
  const { props, whole } = parseFrontMatter(source);
  return props.length && whole ? propsList(props) : null;
}

const SVG_NS = "http://www.w3.org/2000/svg";

function chevronSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", "11");
  svg.setAttribute("height", "11");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", "m9 18 6-6-6-6");
  svg.append(path);
  return svg;
}

function head(host: HTMLElement, source: string) {
  const first = host.firstElementChild;
  const h1 = first?.tagName === "H1" ? first : null;
  const next = h1?.nextElementSibling;
  if (next?.tagName === "P" && !labelOf(next) && !next.querySelector("img") && textOf(next).length <= LEAD_MAX) next.classList.add("md-lead");
  // "> [P122](spec.md) · **FR-P122.3 …**": where the page sits, not a quotation.
  else if (next?.tagName === "BLOCKQUOTE" && next.childElementCount === 1 && next.querySelector("a") && textOf(next).length <= 200) next.classList.add("md-crumb");

  const props = frontMatterProps(source);
  if (!props.length) return;
  const fold = make("details", "md-props-fold");
  const sum = make("summary", "md-props-sum");
  sum.append(chevronSvg(), document.createTextNode(`Properties · ${props.length}`));
  fold.append(sum, propsList(props));
  if (h1) h1.after(fold); else host.prepend(fold);
}

/** The bold label a paragraph opens with, lower case and without its colon. */
function labelOf(p: Element): string {
  const s = p.firstChild;
  if (!(s instanceof HTMLElement) || s.tagName !== "STRONG") return "";
  const t = textOf(s);
  if (t.endsWith(":")) return t.slice(0, -1).trim().toLowerCase();
  return (s.nextSibling?.textContent ?? "").startsWith(":") ? t.toLowerCase() : "";
}

/** The classes of a paragraph that opens with this label (lower case, no colon), or "". The editor draws them too. */
export function keyedClass(label: string): string {
  const kind = KEYED[label];
  return kind ? `callout callout--${kind} md-keyed` : "";
}

function keyed(p: HTMLElement) {
  const cls = keyedClass(labelOf(p));
  if (cls) p.classList.add(...cls.split(" "));
}

// ---- tables

function table(t: HTMLTableElement) {
  const rows = Array.from(t.tBodies).flatMap((b) => Array.from(b.rows));
  // Statuses are pills in a column of statuses (most of its cells are one), not where a single cell happens to read like one.
  const columns = Math.max(0, ...rows.map((r) => r.cells.length));
  for (let i = 0; i < columns; i++) {
    const cells = rows.map((r) => r.cells[i]).filter((c) => c && textOf(c));
    const toned = cells.flatMap((c) => {
      const text = textOf(c), tone = STATUS.get(text.toLowerCase());
      return tone ? [{ c, text, tone }] : [];
    });
    if (toned.length * 2 <= cells.length) continue;
    for (const { c, text, tone } of toned) if (!c.querySelector("a, img, input")) c.replaceChildren(pill(text, tone));
  }
  // Columns of quantities line up on the right, unless the Markdown aligned them itself.
  if (rows.length < 2) return;
  Array.from(t.tHead?.rows[0]?.cells ?? []).forEach((th, i) => {
    if (/md-al-/.test(th.className) || NOT_A_QUANTITY.test(textOf(th))) return;
    const cells = rows.map((r) => r.cells[i]).filter((c) => c && textOf(c));
    if (cells.length < 2 || !cells.every((c) => NUMBER.test(textOf(c)))) return;
    for (const c of [th, ...cells]) c.classList.add("md-num");
  });
}

// ---- lists

function list(l: HTMLElement) {
  if (l.parentElement?.closest("li, blockquote, .callout")) return;
  const items = Array.from(l.children) as HTMLElement[];
  if (!items.length) return;
  if (l.tagName === "OL") { steps(l as HTMLOListElement, items); return; }
  if (items.every((li) => li.classList.contains("task-list-item"))) { progress(l, items); return; }
  if (items.every((li) => DATE.test(openingText(li)))) { timeline(l, items); return; }
  if (items.length >= 2 && items.length <= CARDS_MAX && items.every(isLinkItem)) cards(l, items);
}

/** Where an item's own text is: its paragraph in a loose list, the item itself in a tight one. */
const boxOf = (li: HTMLElement) => li.querySelector<HTMLElement>(":scope > p") ?? li;
function openingText(li: HTMLElement) {
  const n = boxOf(li).firstChild;
  return n instanceof Text ? n.data : "";
}

function progress(l: HTMLElement, items: HTMLElement[]) {
  let done = 0;
  for (const li of items) {
    if (!li.querySelector<HTMLInputElement>("input[type='checkbox']")?.checked) continue;
    done += 1;
    li.classList.add("md-done");
  }
  if (items.length < 2) return;
  const bar = make("div", "md-progress" + (done === items.length ? " md-progress--full" : ""));
  const track = make("span", "md-progress__track");
  const fill = make("span", "md-progress__fill");
  fill.style.width = `${(done / items.length) * 100}%`;
  track.append(fill);
  bar.append(track, make("span", "md-progress__n", `${done} of ${items.length}`));
  l.before(bar);
}

/** "- 2026-12-15 · Question? → Answer.": the date, the question, then what was decided. */
function timeline(l: HTMLElement, items: HTMLElement[]) {
  l.classList.add("md-timeline");
  for (const li of items) {
    const box = boxOf(li);
    const first = box.firstChild as Text;
    const m = DATE.exec(first.data)!;
    first.data = first.data.slice(m[0].length);
    const kids = Array.from(box.childNodes);
    const at = kids.findIndex((n) => n instanceof Text && n.data.includes("→"));
    if (at >= 0) {
      const node = kids[at] as Text;
      const cut = node.data.indexOf("→");
      const before = kids.slice(0, at).map((n) => n.textContent ?? "").join("") + node.data.slice(0, cut);
      if (before.trim().endsWith("?")) {
        const rest = node.splitText(cut);
        rest.data = rest.data.replace(/^→\s*/, "");
        const q = make("span", "md-q"), a = make("span", "md-a");
        q.append(...kids.slice(0, at + 1));
        a.append(rest, ...kids.slice(at + 1));
        box.append(q, a);
      }
    }
    box.prepend(make("time", "md-date", m[1]));
  }
}

/** An item that is one link to a document, with at most a short remark after it. */
function isLinkItem(li: HTMLElement) {
  const a = li.firstChild;
  return a instanceof HTMLAnchorElement && /\.(md|markdown)(#.*)?$/i.test(a.dataset.internalLink ?? "")
    && li.querySelectorAll("a").length === 1 && !li.querySelector("ul, ol, p, pre, img, input")
    && textOf(li).length - textOf(a).length <= 160;
}

function cards(l: HTMLElement, items: HTMLElement[]) {
  l.classList.add("md-cards");
  for (const li of items) {
    li.classList.add("md-card");
    const rest = Array.from(li.childNodes).slice(1);
    const lead = rest[0];
    if (lead instanceof Text) lead.data = lead.data.replace(/^\s*[—–:-]?\s*/, "");
    if (!rest.some((n) => textOf(n))) continue;
    const sub = make("span", "md-card__sub");
    sub.append(...rest);
    li.append(sub);
  }
}

/** Numbered items that hold code or several blocks are a procedure; one-line items stay a plain list. */
function steps(l: HTMLOListElement, items: HTMLElement[]) {
  const rich = (li: HTMLElement) => !!li.querySelector(":scope > .code-block") || li.querySelectorAll(":scope > p").length > 1;
  if (items.length < 2 || !items.some(rich)) return;
  l.classList.add("md-steps");
  l.style.counterReset = `md-step ${l.start - 1}`;
}
