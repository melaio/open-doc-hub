// Copied from Melaio by scripts/port-docs-editor.mjs: do not edit by hand.
/**
 * Code blocks coloured while editing, as the reader colours them: highlight.js, its `hljs-*` classes, docs.css's
 * colours. A block's tokens are cached by its node, so a keystroke re-highlights only the block it changed.
 */

import hljs from 'highlight.js/lib/common';
import type { Node as PMNode } from 'prosemirror-model';
import { Plugin } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { editorSchema as s } from './schema';

type Token = [from: number, to: number, cls: string];

/** Longer blocks stay plain: highlighting them on each keystroke would slow typing. */
const MAX_CHARS = 100_000;
const cache = new WeakMap<PMNode, Token[]>();

function tokens(node: PMNode): Token[] {
  const hit = cache.get(node);
  if (hit) return hit;
  const lang = String(node.attrs.params ?? '').trim().split(/\s+/)[0] ?? '';
  const text = node.textContent;
  let out: Token[] = [];
  if (lang && text && text.length <= MAX_CHARS && hljs.getLanguage(lang)) {
    try {
      const tpl = document.createElement('template');
      tpl.innerHTML = hljs.highlight(text, { language: lang, ignoreIllegals: true }).value;
      let at = 0;
      const walk = (el: Node, cls: string) => {
        for (const c of Array.from(el.childNodes)) {
          if (c.nodeType === Node.TEXT_NODE) {
            const n = (c.textContent ?? '').length;
            if (cls && n) out.push([at, at + n, cls]);
            at += n;
          } else if (c instanceof Element) walk(c, `${cls} ${c.getAttribute('class') ?? ''}`.trim());
        }
      };
      walk(tpl.content, '');
      if (at !== text.length) out = []; // the tokens don't line up with the text: leave it plain
    } catch {
      out = [];
    }
  }
  cache.set(node, out);
  return out;
}

function build(doc: PMNode): DecorationSet {
  const decos: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type !== s.nodes.code_block) return true;
    for (const [from, to, cls] of tokens(node)) decos.push(Decoration.inline(pos + 1 + from, pos + 1 + to, { class: cls }));
    return false;
  });
  return DecorationSet.create(doc, decos);
}

export function codeHighlightPlugin(): Plugin {
  return new Plugin({
    state: {
      init: (_c, st) => build(st.doc),
      apply: (tr, old) => (tr.docChanged ? build(tr.doc) : old),
    },
    props: { decorations(st) { return this.getState(st); } },
  });
}
