// Copied from Melaio by scripts/port-docs-editor.mjs: do not edit by hand.
/**
 * A list item that is a checkbox.
 *
 * `- [ ]` is structure, not text, so it gets a real checkbox that a click
 * toggles — and toggling writes `- [x]` back into the file. A checklist you
 * cannot tick is the kind of detail that makes an editor feel like a preview.
 *
 * The checkbox lives outside `contentDOM`, so ProseMirror never treats it as
 * document content and the caret cannot land inside it.
 */

import type { Node as PMNode } from 'prosemirror-model';
import type { EditorView, NodeView } from 'prosemirror-view';

export class TaskItemView implements NodeView {
  dom: HTMLLIElement;
  contentDOM: HTMLElement;
  private box: HTMLInputElement;

  constructor(
    private node: PMNode,
    private view: EditorView,
    private getPos: () => number | undefined,
  ) {
    this.dom = document.createElement('li');
    this.dom.className = 'task-item';

    this.box = document.createElement('input');
    this.box.type = 'checkbox';
    this.box.className = 'task-item__box';
    this.box.checked = node.attrs.checked === true;
    this.box.contentEditable = 'false';
    this.box.addEventListener('mousedown', (e) => e.preventDefault());
    this.box.addEventListener('change', () => this.toggle());

    this.contentDOM = document.createElement('div');
    this.contentDOM.className = 'task-item__content';

    this.dom.append(this.box, this.contentDOM);
  }

  private toggle() {
    const pos = this.getPos();
    if (pos === undefined) return;
    const tr = this.view.state.tr.setNodeMarkup(pos, undefined, {
      ...this.node.attrs,
      checked: !this.node.attrs.checked,
    });
    this.view.dispatch(tr);
  }

  update(node: PMNode) {
    if (node.type !== this.node.type || node.attrs.checked === null) return false;
    this.node = node;
    this.box.checked = node.attrs.checked === true;
    return true;
  }

  /** The checkbox is ours; its mutations are not document changes. */
  ignoreMutation(mutation: { target: globalThis.Node }) {
    return this.box.contains(mutation.target);
  }

  stopEvent(e: Event) {
    return e.target === this.box;
  }
}
