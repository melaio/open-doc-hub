// {{variables}} in Beequest's editors (URL, params, headers, body, auth): marked by what they'll be (defined,
// filled when it runs, not defined) and, after 300ms on one, a card with the value it resolves to, the scope that
// wins and a field to change it there (US-P114.3.1). Secrets stay masked until Show. The card closes on leaving it,
// Esc or a click outside; it never takes the focus, and typing in the field closes it.
import { RangeSetBuilder, StateEffect } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, closeHoverTooltips, hoverTooltip, type DecorationSet, type TooltipView, type ViewUpdate } from "@codemirror/view";
import { iconPath } from "../../components/Icon";
import { api } from "../ipc";
import { SCOPE_LABEL, type VarScope } from "./varhome";

/** What a {{name}} is right now. later: known only when it runs (steps, dynamic values, the Vault). */
export interface VarInfo {
  name: string; state: "ok" | "later" | "missing"; value?: string; secret?: boolean; source: string;
  /** the scope whose value wins */ scope?: VarScope;
  /** its own text, before the {{variables}} in it are filled: what the card's field starts from */ raw?: string;
  /** writes a new value into that scope (unset: not from here — the Vault, a step's result, a dynamic value) */ set?(value: string): void;
  /** not defined: opens the environment in use to define it */ define?: { label: string; run(): void };
}

/** How long the pointer rests on a {{variable}} before its card opens. */
export const HOVER_MS = 300;

/** Dispatched when the environment or its values change: the marks are redone. */
export const refreshVars = StateEffect.define<null>();

const RE = /\{\{\s*([^{}]+?)\s*\}\}/g;
const MARK = { ok: Decoration.mark({ class: "bq-var" }), later: Decoration.mark({ class: "bq-var later" }), missing: Decoration.mark({ class: "bq-var missing" }) };

function build(view: EditorView, info: (name: string) => VarInfo): DecorationSet {
  const b = new RangeSetBuilder<Decoration>();
  for (const { from, to } of view.visibleRanges) {
    const text = view.state.doc.sliceString(from, to);
    for (const m of text.matchAll(RE)) {
      const s = from + (m.index ?? 0);
      b.add(s, s + m[0].length, MARK[info(m[1]).state]);
    }
  }
  return b.finish();
}

function button(label: string, run: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "btn ghost xs";
  b.textContent = label;
  b.onmousedown = (e) => e.preventDefault();
  b.onclick = run;
  return b;
}

function icon(name: string): SVGSVGElement {
  const NS = "http://www.w3.org/2000/svg";
  const s = document.createElementNS(NS, "svg");
  for (const [k, v] of Object.entries({ width: 12, height: 12, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 1.75, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) s.setAttribute(k, String(v));
  const p = document.createElementNS(NS, "path");
  p.setAttribute("d", iconPath(name));
  s.appendChild(p);
  return s;
}

/** The app's clipboard first (the browser one needs focus), else the browser's. */
const writeClip = (text: string) => api.copyText(text).catch(() => false).then((ok) => { if (!ok) return navigator.clipboard.writeText(text); });

/** Copies the whole value; a secret is cleared from the clipboard after 30 s if it's still there. */
function copyButton(value: string, secret?: boolean): HTMLButtonElement {
  const b = button("", () => {
    void writeClip(value).then(() => {
      b.replaceChildren(icon("check"));
      setTimeout(() => { b.replaceChildren(icon("copy")); }, 1200);
      if (secret) setTimeout(() => { void navigator.clipboard.readText().then((c) => { if (c === value) void writeClip(""); }).catch(() => undefined); }, 30_000);
    }, () => { b.replaceChildren(icon("x")); });
  });
  b.className = "btn ghost xs icon";
  b.append(icon("copy"));
  b.title = secret ? "Copy the value — cleared from the clipboard in 30 s" : "Copy the value";
  return b;
}

function card(i: VarInfo, view: EditorView): TooltipView {
  const close = () => view.dispatch({ effects: closeHoverTooltips });
  const d = document.createElement("div");
  d.className = "bq-tip";
  const head = document.createElement("div");
  head.className = "bq-tip-head";
  const name = document.createElement("span");
  name.className = "bq-tip-name";
  name.textContent = `{{${i.name}}}`;
  const scope = document.createElement("span");
  scope.className = "bq-tip-scope " + i.state;
  scope.textContent = i.state === "missing" ? "Unresolved" : i.scope ? SCOPE_LABEL[i.scope] : "When it runs";
  head.append(name, scope);
  const src = document.createElement("div");
  src.className = "bq-tip-src " + i.state;
  src.textContent = i.source;
  d.append(head, src);
  if (i.define) {
    const def = i.define;
    const b = button(def.label, () => { close(); def.run(); });
    b.classList.add("bq-tip-define");
    d.append(b);
  }
  let field: HTMLInputElement | undefined;
  if (i.value !== undefined) {
    const text = i.value === "" ? "(empty)" : i.value.length > 600 ? i.value.slice(0, 600) + "…" : i.value;
    const val = document.createElement("div");
    val.className = "bq-tip-val";
    const row = document.createElement("div");
    row.className = "bq-tip-row";
    row.append(val);
    if (i.value !== "") row.append(copyButton(i.value, i.secret));
    d.append(row);
    if (i.secret) {
      val.textContent = "••••••••";
      const show = button("Show", () => { val.textContent = text; if (field) field.type = "text"; show.remove(); });
      d.append(show);
    } else {
      val.textContent = text;
    }
  }
  // Changed in place: written into its scope when the card closes (Enter, leaving it, a click outside), not on Esc.
  const start = i.raw ?? i.value ?? "";
  let cancelled = false;
  if (i.set) {
    field = document.createElement("input");
    field.className = "input mono bq-tip-edit";
    field.type = i.secret ? "password" : "text";
    field.value = start;
    field.spellcheck = false;
    field.autocomplete = "off";
    field.placeholder = "Its value";
    field.setAttribute("aria-label", `New value of {{${i.name}}}`);
    field.title = "Enter keeps it (so does closing the card) · Esc puts it back";
    field.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); close(); } };
    d.append(field);
  }
  const onKey = (e: KeyboardEvent) => { if (e.key !== "Escape") return; e.preventDefault(); e.stopPropagation(); cancelled = true; close(); };
  const onDown = (e: MouseEvent) => { if (!d.contains(e.target as Node)) close(); };
  return {
    dom: d,
    mount() { document.addEventListener("keydown", onKey, true); document.addEventListener("mousedown", onDown, true); },
    destroy() {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("mousedown", onDown, true);
      const v = field?.value, set = i.set;
      // After CodeMirror's update, never inside it.
      if (!cancelled && set && v !== undefined && v !== start) queueMicrotask(() => set(v));
    },
  };
}

export function varsExtension(info: (name: string) => VarInfo) {
  const marks = ViewPlugin.fromClass(class {
    decorations: DecorationSet;
    constructor(view: EditorView) { this.decorations = build(view, info); }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || u.transactions.some((t) => t.effects.some((e) => e.is(refreshVars)))) this.decorations = build(u.view, info);
    }
  }, { decorations: (p) => p.decorations });
  const hover = hoverTooltip((view, pos) => {
    const line = view.state.doc.lineAt(pos);
    for (const m of line.text.matchAll(RE)) {
      const s = line.from + (m.index ?? 0), e = s + m[0].length;
      if (pos >= s && pos <= e) return { pos: s, end: e, above: true, create: (v: EditorView) => card(info(m[1]), v) };
    }
    return null;
  }, { hoverTime: HOVER_MS, hideOnChange: true }); // typing in the field (or moving the caret) closes it
  return [marks, hover];
}
