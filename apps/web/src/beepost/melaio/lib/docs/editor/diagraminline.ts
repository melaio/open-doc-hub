// Copied from Melaio by scripts/port-docs-editor.mjs: do not edit by hand.
/**
 * Inline label editing overlay for rendered diagrams in Docs (`CodeBlockView`)
 * and Pages (`DiagramView`). Works on both Beegram D2 SVGs (`svg.bd`) and
 * Mermaid SVGs without importing D2, ELK, or Mermaid (keeps NFR-P2.4 / P2.5).
 */

import { normalizeLabel, patchMermaidLabel, type MermaidLabelTarget } from './mermaidpatch';

export interface InlineEditor {
  close(): void;
  readonly open: boolean;
}

export interface D2InlineTarget {
  kind: 'node' | 'group' | 'edge';
  id: string;
  anchor: Element;
}

export interface MermaidInlineTarget extends MermaidLabelTarget {
  anchor: Element;
}

/** Read visible text from an SVG/HTML label element, preserving line breaks. */
function readElementText(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
  // SVG <text> with multiple <tspan> children: separate lines with spaces/newlines.
  const tspans = Array.from(clone.querySelectorAll('tspan'));
  if (tspans.length > 1) {
    return normalizeLabel(tspans.map((t) => t.textContent ?? '').join('\n'));
  }
  return normalizeLabel(clone.textContent ?? '');
}

/** Read node label from a Beegram `.bd-node` (combining name and sub-lines). */
function readBdNodeText(g: Element): string {
  const parts: string[] = [];
  const name = g.querySelector('text.bd-name');
  if (name?.textContent?.trim()) parts.push(name.textContent.trim());
  for (const sub of Array.from(g.querySelectorAll('text.bd-sub'))) {
    if (sub.textContent?.trim()) parts.push(sub.textContent.trim());
  }
  return parts.length ? parts.join('\n') : readElementText(g);
}

/** Extract Mermaid node/state/class id from SVG element attributes. */
function mermaidIdOf(el: Element): string | undefined {
  const dataId = el.getAttribute('data-id');
  if (dataId) return dataId;
  const raw = el.getAttribute('id') ?? '';
  if (!raw) return undefined;
  const flow = /^flowchart-(.+)-\d+$/.exec(raw);
  if (flow) return flow[1];
  const state = /^state-(.+)-\d+$/.exec(raw);
  if (state) return state[1];
  const cls = /^classId-(.+)-\d+$/.exec(raw);
  if (cls) return cls[1];
  return undefined;
}

/** Find the D2 node, group title, or edge under `target` on a Beegram SVG. */
export function pickD2Target(target: EventTarget | null): D2InlineTarget | null {
  const el = target instanceof Element ? target : null;
  if (!el) return null;
  const node = el.closest('g.bd-node[data-id]');
  if (node) return { kind: 'node', id: node.getAttribute('data-id')!, anchor: node };
  const title = el.closest('g.bd-gtitle[data-id]');
  if (title) return { kind: 'group', id: title.getAttribute('data-id')!, anchor: title };
  const edgeLabel = el.closest('g.bd-elabel[data-id]');
  if (edgeLabel) return { kind: 'edge', id: edgeLabel.getAttribute('data-id')!, anchor: edgeLabel };
  const edge = el.closest('path.bd-edge[data-id]');
  if (edge) return { kind: 'edge', id: edge.getAttribute('data-id')!, anchor: edge };
  return null;
}

/** Count how many earlier elements in `list` have the same normalized text. */
function occurrenceOf(list: Element[], current: Element, textOf: (el: Element) => string, norm: string): number {
  let n = 0;
  for (const item of list) {
    if (item === current) return n;
    if (textOf(item) === norm) n++;
  }
  return 0;
}

/** Find an editable label under `target` inside a Mermaid SVG (or a Beegram `.bd-doc` flowchart SVG). */
export function pickMermaidTarget(svg: SVGSVGElement, target: EventTarget | null): MermaidInlineTarget | null {
  const el = target instanceof Element ? target : null;
  if (!el || !svg.contains(el)) return null;

  // 1. Beegram `.bd-doc` flowchart rendered for Mermaid in DocEditor
  if (svg.classList.contains('bd-doc') || svg.classList.contains('bd')) {
    const bd = pickD2Target(el);
    if (!bd) return null;
    const leafId = bd.id.includes('.') ? bd.id.slice(bd.id.lastIndexOf('.') + 1) : bd.id;
    if (bd.kind === 'node') {
      const oldText = readBdNodeText(bd.anchor);
      return oldText ? { kind: 'node', id: leafId, oldText, anchor: bd.anchor } : null;
    }
    if (bd.kind === 'group') {
      const oldText = readElementText(bd.anchor);
      const all = Array.from(svg.querySelectorAll('g.bd-gtitle[data-id]'));
      return oldText ? { kind: 'group', id: leafId, oldText, occurrence: occurrenceOf(all, bd.anchor, readElementText, oldText), anchor: bd.anchor } : null;
    }
    const oldText = readElementText(bd.anchor);
    const all = Array.from(svg.querySelectorAll('g.bd-elabel[data-id]'));
    return oldText ? { kind: 'edge', oldText, occurrence: occurrenceOf(all, bd.anchor, readElementText, oldText), anchor: bd.anchor } : null;
  }

  // 2. Native Mermaid SVG
  const edgeLabel = el.closest('g.edgeLabel, .edgeLabel, text.messageText, text.relationshipLabel, g.relationshipLabel');
  if (edgeLabel && svg.contains(edgeLabel)) {
    const oldText = readElementText(edgeLabel);
    if (oldText) {
      const all = Array.from(svg.querySelectorAll('g.edgeLabel, text.messageText, g.relationshipLabel'));
      const ref = edgeLabel.closest('g.edgeLabel, g.relationshipLabel') ?? edgeLabel;
      return { kind: 'edge', oldText, occurrence: occurrenceOf(all, ref, readElementText, oldText), anchor: ref };
    }
  }

  const clusterLabel = el.closest('.cluster-label');
  if (clusterLabel && svg.contains(clusterLabel)) {
    const cluster = clusterLabel.closest('g.cluster');
    const oldText = readElementText(clusterLabel);
    if (oldText) {
      const rawId = cluster?.getAttribute('id') ?? undefined;
      const id = rawId && !/^subGraph\d+$/.test(rawId) ? rawId : undefined;
      const all = Array.from(svg.querySelectorAll('.cluster-label'));
      return { kind: 'group', id, oldText, occurrence: occurrenceOf(all, clusterLabel, readElementText, oldText), anchor: clusterLabel };
    }
  }

  const node = el.closest('g.node, g.statediagram-state');
  if (node && svg.contains(node)) {
    const labelEl = node.querySelector('.nodeLabel, .label') ?? node;
    const oldText = readElementText(labelEl);
    if (oldText) {
      const all = Array.from(svg.querySelectorAll('g.node, g.statediagram-state'));
      return {
        kind: 'node',
        id: mermaidIdOf(node),
        oldText,
        occurrence: occurrenceOf(all, node, (n) => readElementText(n.querySelector('.nodeLabel, .label') ?? n), oldText),
        anchor: node,
      };
    }
  }

  const actorText = el.closest('text.actor, text.actor-box');
  if (actorText && svg.contains(actorText)) {
    const oldText = readElementText(actorText);
    if (oldText) {
      const all = Array.from(svg.querySelectorAll('text.actor, text.actor-box'));
      return { kind: 'node', oldText, occurrence: occurrenceOf(all, actorText, readElementText, oldText), anchor: actorText };
    }
  }

  const textEl = el.closest('text.noteText, text.loopText, text.entityLabel, text, foreignObject');
  if (textEl && svg.contains(textEl)) {
    const oldText = readElementText(textEl);
    if (oldText) {
      const all = Array.from(svg.querySelectorAll('text, foreignObject'));
      return { kind: 'text', oldText, occurrence: occurrenceOf(all, textEl, readElementText, oldText), anchor: textEl };
    }
  }

  return null;
}

/** True when `target` is over an editable label on the rendered diagram. */
export function hasInlineTarget(target: EventTarget | null, mermaid: boolean): boolean {
  const el = target instanceof Element ? target : null;
  const svg = el?.closest<SVGSVGElement>('svg') ?? null;
  if (!svg) return false;
  return mermaid ? pickMermaidTarget(svg, el) !== null : pickD2Target(el) !== null;
}

export interface InlineInputOpts {
  multiline?: boolean;
  allowEmpty?: boolean;
  ariaLabel?: string;
  onCommit(next: string): void;
  onClose?(): void;
}

/** Mount an inline `<input>` or `<textarea>` right over `anchor` inside `host`. */
export function openInlineInput(host: HTMLElement, anchor: Element, value: string, opts: InlineInputOpts): InlineEditor {
  const hostRect = host.getBoundingClientRect();
  const box = anchor.getBoundingClientRect();
  const multiline = !!opts.multiline;
  const w = Math.max(box.width + 20, multiline ? 260 : 110);
  const h = multiline ? Math.max(box.height, 120) : Math.max(box.height + 6, 26);
  const cx = box.left + box.width / 2 - hostRect.left + host.scrollLeft;
  const cy = box.top + box.height / 2 - hostRect.top + host.scrollTop;
  const left = Math.max(4, Math.min(cx - w / 2, Math.max(4, host.scrollWidth - w - 4)));
  const top = Math.max(4, cy - h / 2);

  const field = document.createElement(multiline ? 'textarea' : 'input');
  if (!multiline) (field as HTMLInputElement).type = 'text';
  field.className = multiline ? 'dx-diagram__inline dx-diagram__inline--card' : 'dx-diagram__inline';
  field.value = value;
  field.setAttribute('aria-label', opts.ariaLabel ?? 'Edit diagram label');
  field.spellcheck = false;
  field.style.left = `${Math.round(left)}px`;
  field.style.top = `${Math.round(top)}px`;
  field.style.width = `${Math.round(w)}px`;
  field.style.height = `${Math.round(h)}px`;

  let active = true;
  let dropped = false;

  const close = () => {
    if (!active) return;
    active = false;
    field.remove();
    opts.onClose?.();
  };

  const commit = () => {
    if (!active) return;
    const raw = field.value;
    close();
    if (dropped) return;
    const next = multiline ? raw : raw.trim();
    if (!opts.allowEmpty && !next) return;
    if (next !== value) opts.onCommit(next);
  };

  // Prevent parent click/mousedown handlers (ProseMirror, DiagramView) from stealing focus.
  const stop = (e: Event) => e.stopPropagation();
  field.addEventListener('mousedown', stop);
  field.addEventListener('pointerdown', stop);
  field.addEventListener('click', stop);
  field.addEventListener('dblclick', stop);
  field.addEventListener('keydown', (e: Event) => {
    const ke = e as KeyboardEvent;
    ke.stopPropagation();
    if (ke.key === 'Escape') {
      ke.preventDefault();
      dropped = true;
      close();
      return;
    }
    if (multiline) {
      if (ke.key === 'Enter' && (ke.metaKey || ke.ctrlKey)) {
        ke.preventDefault();
        commit();
      }
      return;
    }
    if (ke.key === 'Enter') {
      ke.preventDefault();
      commit();
    }
  });
  field.addEventListener('blur', commit);

  host.append(field);
  field.focus();
  if (!multiline) (field as HTMLInputElement).select();

  return {
    close,
    get open() { return active; },
  };
}

/** Start inline label editing on a rendered Mermaid SVG inside `host`. */
export function startMermaidInlineEdit(
  host: HTMLElement,
  target: EventTarget | null,
  getSrc: () => string,
  onPatch: (next: string) => void,
  onFail?: (msg: string) => void,
): InlineEditor | null {
  const el = target instanceof Element ? target : null;
  const svg = el?.closest<SVGSVGElement>('svg') ?? null;
  if (!svg || !host.contains(svg)) return null;
  const hit = pickMermaidTarget(svg, el);
  if (!hit) return null;
  return openInlineInput(host, hit.anchor, hit.oldText, {
    allowEmpty: hit.kind === 'edge',
    ariaLabel: `Edit ${hit.kind} label`,
    onCommit: (next) => {
      const src = getSrc();
      const patched = patchMermaidLabel(src, hit, next);
      if (patched === null) {
        onFail?.('Could not locate this label in the Mermaid source; edit the code directly.');
        return;
      }
      if (patched !== src) onPatch(patched);
    },
  });
}
