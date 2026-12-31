// Copied from Melaio by scripts/port-docs-editor.mjs: do not edit by hand.
/**
 * Patch a single label inside Mermaid source text without rewriting the rest of
 * the diagram. Used by inline label editing on rendered Mermaid diagrams in
 * Docs (`CodeBlockView`) and Pages (`DiagramView`).
 */

export interface MermaidLabelTarget {
  kind: 'node' | 'group' | 'edge' | 'text';
  /** Node or subgraph id extracted from the SVG, when available. */
  id?: string;
  /** Current visible label text (trimmed). */
  oldText: string;
  /** 0-based index when multiple elements of the same kind share `oldText`. */
  occurrence?: number;
}

/** Normalise whitespace and `<br>` tags so SVG text matches source text. */
export function normalizeLabel(text: string): string {
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

const escapeReg = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Build a regex that matches `oldText` whether lines are separated by `<br>`, `<br/>`, or whitespace. */
function labelPattern(oldText: string): string {
  const parts = normalizeLabel(oldText).split('\n').filter(Boolean);
  if (!parts.length) return '';
  return parts
    .map((p) => p.split(/\s+/).map(escapeReg).join('\\s+'))
    .join('(?:\\s*<br\\s*\\/?>\\s*|\\s*\\\\n\\s*|\\s+)');
}

/** Format a replacement inside node/subgraph brackets: quote when it holds Mermaid syntax characters. */
function formatBracketLabel(next: string, wasQuoted: boolean, hadBr: boolean): string {
  const body = hadBr ? next.replace(/\n/g, '<br/>') : next.replace(/\n/g, ' ');
  const needsQuote = wasQuoted || /[\[\](){}|"`;#<>]/.test(body);
  if (!needsQuote) return body;
  return `"${body.replace(/"/g, '&quot;')}"`;
}

/** Format a replacement inside `|...|` edge labels. */
function formatPipeLabel(next: string, wasQuoted: boolean, hadBr: boolean): string {
  const body = hadBr ? next.replace(/\n/g, '<br/>') : next.replace(/\n/g, ' ');
  const needsQuote = wasQuoted || /[|"#]/.test(body);
  if (!needsQuote) return body;
  return `"${body.replace(/"/g, '&quot;')}"`;
}

/** Format a replacement inside `"..."` string literals. */
function formatQuotedBody(next: string, hadBr: boolean): string {
  const body = hadBr ? next.replace(/\n/g, '<br/>') : next.replace(/\n/g, ' ');
  return body.replace(/"/g, '&quot;');
}

const isSkipLine = (line: string): boolean => {
  const t = line.trim();
  return !t || t.startsWith('%%') || /^(?:classDef|style|linkStyle|click)\s+/i.test(t);
};

/** Node shape opener/closer pairs in Mermaid flowcharts (longest openers first). */
const NODE_SHAPES: [string, string][] = [
  ['(((', ')))'],
  ['([', '])'],
  ['[[', ']]'],
  ['[(', ')]'],
  ['((', '))'],
  ['{{', '}}'],
  ['[/', '/]'],
  ['[\\', '\\]'],
  ['[/', '\\]'],
  ['[\\', '/]'],
  ['[', ']'],
  ['(', ')'],
  ['{', '}'],
  ['>', ']'],
];

function patchNodeById(lines: string[], id: string, oldNorm: string, next: string): string | null {
  const idEsc = escapeReg(id);
  const pat = labelPattern(oldNorm);

  // 1. Flowchart shaped node: `id[old]`, `id["old"]`, `id((old))`, etc.
  if (pat) {
    for (let i = 0; i < lines.length; i++) {
      if (isSkipLine(lines[i])) continue;
      for (const [open, close] of NODE_SHAPES) {
        const re = new RegExp(
          `((?:^|[^A-Za-z0-9_-])${idEsc}${escapeReg(open)})("?)(${pat})\\2(${escapeReg(close)})`,
        );
        const m = re.exec(lines[i]);
        if (m) {
          const quoted = m[2] === '"';
          const hadBr = /<br\s*\/?>/i.test(m[3]);
          const formatted = formatBracketLabel(next, quoted, hadBr);
          const out = lines.slice();
          out[i] = lines[i].slice(0, m.index) + m[1] + formatted + m[4] + lines[i].slice(m.index + m[0].length);
          return out.join('\n');
        }
      }
      // Flowchart v11 shape syntax: `id@{ ... label: "old" ... }`
      const shapeRe = new RegExp(`((?:^|[^A-Za-z0-9_-])${idEsc}@\\{[^}]*?\blabel\\s*:\\s*")(${pat})(")`);
      const sm = shapeRe.exec(lines[i]);
      if (sm) {
        const out = lines.slice();
        out[i] = lines[i].slice(0, sm.index) + sm[1] + formatQuotedBody(next, /<br\s*\/?>/i.test(sm[2])) + sm[3] + lines[i].slice(sm.index + sm[0].length);
        return out.join('\n');
      }
      // Sequence diagram: `participant id as old` / `actor id as old`
      const seqAs = new RegExp(`^(\\s*(?:participant|actor)\\s+${idEsc}\\s+as\\s+)(${pat})(\\s*)$`);
      const qm = seqAs.exec(lines[i]);
      if (qm) {
        const out = lines.slice();
        out[i] = qm[1] + next.replace(/\n/g, '<br/>') + qm[3];
        return out.join('\n');
      }
      // State diagram: `state "old" as id` or `id : old`
      const stateAs = new RegExp(`^(\\s*state\\s+")(${pat})("\\s+as\\s+${idEsc}\\b)`);
      const stm = stateAs.exec(lines[i]);
      if (stm) {
        const out = lines.slice();
        out[i] = lines[i].slice(0, stm.index) + stm[1] + formatQuotedBody(next, /<br\s*\/?>/i.test(stm[2])) + stm[3] + lines[i].slice(stm.index + stm[0].length);
        return out.join('\n');
      }
      const stateColon = new RegExp(`^(\\s*${idEsc}\\s*:\\s*)(${pat})(\\s*)$`);
      const scm = stateColon.exec(lines[i]);
      if (scm) {
        const out = lines.slice();
        out[i] = scm[1] + next.replace(/\n/g, ' ') + scm[3];
        return out.join('\n');
      }
    }
  }

  // 2. Bare sequence participant/actor without `as`: `participant A` -> `participant A as New`
  for (let i = 0; i < lines.length; i++) {
    if (isSkipLine(lines[i])) continue;
    const bareSeq = new RegExp(`^(\\s*(?:participant|actor)\\s+${idEsc})(\\s*)$`);
    const m = bareSeq.exec(lines[i]);
    if (m) {
      const out = lines.slice();
      out[i] = `${m[1]} as ${next.replace(/\n/g, '<br/>')}${m[2]}`;
      return out.join('\n');
    }
  }

  // 3. Bare flowchart node where label defaulted to its id (`A --> B` -> `A[New] --> B`)
  if (oldNorm === id) {
    const bareRe = new RegExp(`(^|[^A-Za-z0-9_-])(${idEsc})(?=$|[\\s;&]|-->|---|-.|==|<--)`);
    for (let i = 0; i < lines.length; i++) {
      if (isSkipLine(lines[i]) || /^\s*(?:flowchart|graph|subgraph|end|direction|sequenceDiagram|stateDiagram|classDiagram|erDiagram)\b/i.test(lines[i])) continue;
      const m = bareRe.exec(lines[i]);
      if (m) {
        const formatted = formatBracketLabel(next, false, false);
        const out = lines.slice();
        out[i] = lines[i].slice(0, m.index) + m[1] + m[2] + `[${formatted}]` + lines[i].slice(m.index + m[0].length);
        return out.join('\n');
      }
    }
  }

  return null;
}

function patchSubgraph(lines: string[], id: string | undefined, oldNorm: string, next: string, occurrence: number): string | null {
  const pat = labelPattern(oldNorm);
  let seen = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!/^\s*subgraph\b/.test(line)) continue;
    // `subgraph id [Title]` or `subgraph id ["Title"]`
    if (pat) {
      const bracket = new RegExp(`^(\\s*subgraph\\s+(?:${id ? escapeReg(id) : '[A-Za-z0-9_-]+'})\\s*\\[)("?)(${pat})\\2(\\]\\s*)$`);
      const bm = bracket.exec(line);
      if (bm) {
        if (id || seen === occurrence) {
          const out = lines.slice();
          out[i] = bm[1] + formatBracketLabel(next, bm[2] === '"', /<br\s*\/?>/i.test(bm[3])) + bm[4];
          return out.join('\n');
        }
        seen++;
        continue;
      }
      // `subgraph "Title"`
      const quoted = new RegExp(`^(\\s*subgraph\\s+")(${pat})("\\s*)$`);
      const qm = quoted.exec(line);
      if (qm) {
        if (seen === occurrence) {
          const out = lines.slice();
          out[i] = qm[1] + formatQuotedBody(next, /<br\s*\/?>/i.test(qm[2])) + qm[3];
          return out.join('\n');
        }
        seen++;
        continue;
      }
      // `subgraph Title` (bare id or bare title): keep id and attach `[New Title]` when id is a single token
      const bare = new RegExp(`^(\\s*subgraph\\s+)(${pat})(\\s*)$`);
      const m = bare.exec(line);
      if (m) {
        if (seen === occurrence) {
          const out = lines.slice();
          const singleId = /^[A-Za-z0-9_-]+$/.test(m[2]);
          out[i] = singleId
            ? `${m[1]}${m[2]} [${formatBracketLabel(next, false, false)}]${m[3]}`
            : `${m[1]}${formatBracketLabel(next, /[\[\]"']/.test(next), false)}${m[3]}`;
          return out.join('\n');
        }
        seen++;
      }
    }
  }
  return null;
}

function patchEdge(lines: string[], oldNorm: string, next: string, occurrence: number): string | null {
  const pat = labelPattern(oldNorm);
  if (!pat) return null;
  let seen = 0;
  const pipeRe = new RegExp(`\\|("?)(${pat})\\1\\|`, 'g');
  const inlineArrowRe = new RegExp(`(--|==|-\\.)\\s+("?)(${pat})\\2\\s+(-->|---|==>|===|\\.->|\\.-)`, 'g');
  const colonRe = new RegExp(`(:\\s*)(${pat})(\\s*)$`);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isSkipLine(line)) continue;

    // 1. `A -->|label| B` or `A -->|"label"| B`
    pipeRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = pipeRe.exec(line)) !== null) {
      if (seen === occurrence) {
        const out = lines.slice();
        const rep = next ? `|${formatPipeLabel(next, m[1] === '"', /<br\s*\/?>/i.test(m[2]))}|` : '';
        out[i] = line.slice(0, m.index) + rep + line.slice(m.index + m[0].length);
        return out.join('\n');
      }
      seen++;
    }

    // 2. `A -- label --> B`, `A -. label .-> B`, `A == label ==> B`
    inlineArrowRe.lastIndex = 0;
    while ((m = inlineArrowRe.exec(line)) !== null) {
      if (seen === occurrence) {
        const out = lines.slice();
        const rep = next
          ? `${m[1]} ${formatPipeLabel(next, m[2] === '"', /<br\s*\/?>/i.test(m[3]))} ${m[4]}`
          : m[4];
        out[i] = line.slice(0, m.index) + rep + line.slice(m.index + m[0].length);
        return out.join('\n');
      }
      seen++;
    }

    // 3. Sequence / State / Class / ER message or transition: `A->>B: label`, `S1 --> S2 : label`
    if (/(?:->|-->|->>|-->>|-x|--x|-\)|--\)|\.\.>|\|\|--|--\|\||\}o--|o\{--)/i.test(line)) {
      const cm = colonRe.exec(line);
      if (cm) {
        if (seen === occurrence) {
          const out = lines.slice();
          const rep = next ? `${cm[1]}${next.replace(/\n/g, '<br/>')}${cm[3]}` : '';
          out[i] = line.slice(0, cm.index) + rep;
          return out.join('\n');
        }
        seen++;
      }
    }
  }
  return null;
}

function patchFallback(lines: string[], oldNorm: string, next: string, occurrence: number): string | null {
  const pat = labelPattern(oldNorm);
  if (!pat) return null;
  let seen = 0;
  const quotedRe = new RegExp(`"(${pat})"`, 'g');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isSkipLine(line)) continue;
    quotedRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = quotedRe.exec(line)) !== null) {
      if (seen === occurrence) {
        const out = lines.slice();
        out[i] = line.slice(0, m.index) + `"${formatQuotedBody(next, /<br\s*\/?>/i.test(m[1]))}"` + line.slice(m.index + m[0].length);
        return out.join('\n');
      }
      seen++;
    }
  }

  // Unquoted occurrence (notes, loops, bare labels, colon labels)
  seen = 0;
  const rawRe = new RegExp(`(${pat})`, 'g');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isSkipLine(line)) continue;
    rawRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = rawRe.exec(line)) !== null) {
      if (seen === occurrence) {
        const out = lines.slice();
        const hadBr = /<br\s*\/?>/i.test(m[1]);
        const body = hadBr ? next.replace(/\n/g, '<br/>') : next.replace(/\n/g, ' ');
        out[i] = line.slice(0, m.index) + body + line.slice(m.index + m[0].length);
        return out.join('\n');
      }
      seen++;
    }
  }
  return null;
}

/**
 * Rewrite one label in Mermaid source text. Returns the updated source, or
 * `null` when the target could not be matched safely.
 */
export function patchMermaidLabel(src: string, target: MermaidLabelTarget, nextText: string): string | null {
  const oldNorm = normalizeLabel(target.oldText);
  const next = nextText.trim();
  if (!oldNorm) return null;
  if (target.kind !== 'edge' && !next) return null;
  if (next === oldNorm) return src;

  const lines = src.split('\n');
  const occ = target.occurrence ?? 0;

  if (target.kind === 'node' && target.id) {
    const hit = patchNodeById(lines, target.id, oldNorm, next);
    if (hit !== null) return hit;
  }
  if (target.kind === 'group') {
    const hit = patchSubgraph(lines, target.id, oldNorm, next, occ);
    if (hit !== null) return hit;
  }
  if (target.kind === 'edge') {
    const hit = patchEdge(lines, oldNorm, next, occ);
    if (hit !== null) return hit;
  }
  if (target.kind === 'node') {
    // Node without matched id (e.g. sequence participant label): try `as <old>` then fallback.
    const pat = labelPattern(oldNorm);
    let seen = 0;
    const seqAs = new RegExp(`^(\\s*(?:participant|actor)\\s+\\S+\\s+as\\s+)(${pat})(\\s*)$`);
    for (let i = 0; i < lines.length; i++) {
      const m = seqAs.exec(lines[i]);
      if (m) {
        if (seen === occ) {
          const out = lines.slice();
          out[i] = m[1] + next.replace(/\n/g, '<br/>') + m[3];
          return out.join('\n');
        }
        seen++;
      }
    }
  }
  return patchFallback(lines, oldNorm, next, occ);
}
