// US-H6.6/AC2: the commented passages of a page, highlighted, and the Comment button of a selection. The highlights are boxes
// laid over the page (document.body), so React's own nodes stay as they are; a click goes through them to the page, which
// tells which one was hit, and the keyboard reaches each as a button.
import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { CommentIcon } from "../../Icon";
import type { CommentAnchor, CommentThread } from "../api";
import { anchorFor, rangeOf, renderedText, type Rendered } from "./anchor";

/** A page's Markdown, or a notebook's doc cells by index, each shown in an element with that `data-cell`. */
export type PageSource = string | (string | undefined)[];

interface Box { top: number; left: number; width: number; height: number }
interface Mark { id: string; quote: string; boxes: Box[] }

const SELECT_MS = 120;
const CONTROLS = "a, button, input, select, textarea, summary";

/** The element an anchor's text is in: the page, or its doc cell. */
export const rootOf = (article: Element, source: PageSource, anchor: CommentAnchor): Element | null =>
  typeof source === "string" ? article : article.querySelector(`[data-cell="${anchor.cell}"]`);

/** In the document's coordinates, so the boxes scroll with the page. */
const boxOf = (r: DOMRect): Box => ({ top: r.top + window.scrollY, left: r.left + window.scrollX, width: r.width, height: r.height });

function marksOf(article: Element, source: PageSource, threads: CommentThread[]): Mark[] {
  const texts = new Map<Element, Rendered>();
  return threads.flatMap((t) => {
    const root = t.anchor && rootOf(article, source, t.anchor);
    if (!t.anchor || !root) return [];
    const text = texts.get(root) ?? renderedText(root);
    texts.set(root, text);
    const boxes = [...(rangeOf(text, t.anchor)?.getClientRects() ?? [])].filter((r) => r.width > 0).map(boxOf);
    return boxes.length ? [{ id: t.id, quote: t.anchor.quote, boxes }] : [];
  });
}

/** The anchor of the selected text; undefined when nothing is selected, or not in one page's or one doc cell's text. */
function selectedIn(article: Element, source: PageSource): { anchor: CommentAnchor; box: Box } | undefined {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return undefined;
  const range = selection.getRangeAt(0);
  const start = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
  const root = typeof source === "string" ? article : start?.closest("[data-cell]");
  if (!root || !article.contains(root) || !root.contains(start)) return undefined;
  const cell = typeof source === "string" ? undefined : Number(root.getAttribute("data-cell"));
  const markdown = typeof source === "string" ? source : source[cell!];
  if (markdown === undefined) return undefined;
  const picked = range.cloneRange();
  if (!root.contains(range.endContainer)) {
    // A triple click on the last paragraph ends in what follows the page; a selection of more than that isn't this page's.
    picked.setEnd(root, root.childNodes.length);
    if (picked.toString().trim() !== range.toString().trim()) return undefined;
  }
  const before = document.createRange();
  before.selectNodeContents(root);
  before.setEnd(picked.startContainer, picked.startOffset);
  const after = document.createRange();
  after.selectNodeContents(root);
  after.setStart(picked.endContainer, picked.endOffset);
  const anchor = anchorFor(markdown, { text: picked.toString(), before: before.toString(), after: after.toString() });
  // Found again elsewhere: the selected words aren't the page's text (a guide's title, a button), only like a part of it.
  const there = anchor && rangeOf(renderedText(root), anchor);
  if (!there || picked.comparePoint(there.startContainer, there.startOffset) !== 0) return undefined;
  return { anchor: cell === undefined ? anchor : { ...anchor, cell }, box: boxOf(picked.getBoundingClientRect()) };
}

export function Highlights({ article, source, threads, focused, onPick, onComment }: {
  article: RefObject<HTMLElement | null>;
  source: PageSource;
  threads: CommentThread[];
  /** The thread in focus: highlighted too when it is resolved. */
  focused?: string;
  onPick(thread: string): void;
  onComment(anchor: CommentAnchor): void;
}) {
  const [marks, setMarks] = useState<Mark[]>([]);
  const [selected, setSelected] = useState<{ anchor: CommentAnchor; box: Box }>();
  const text = JSON.stringify(source);
  const states = new Map(threads.map((t) => [t.id, t.state]));
  const shown = marks.filter((m) => states.get(m.id) === "open" || m.id === focused);
  const now = useRef({ source, shown, onPick });
  now.current = { source, shown, onPick };

  // Laid out again when the page's text, size or place changes.
  useEffect(() => {
    const root = article.current;
    if (!root) return;
    let frame = 0;
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setMarks(marksOf(root, now.current.source, threads)));
    };
    later();
    const sized = new ResizeObserver(later);
    sized.observe(root);
    // The page moves sideways when the panel opens beside it.
    if (root.parentElement) sized.observe(root.parentElement);
    const changed = new MutationObserver(later);
    changed.observe(root, { childList: true, characterData: true, subtree: true });
    root.addEventListener("scroll", later, true);
    window.addEventListener("resize", later);
    return () => {
      cancelAnimationFrame(frame);
      sized.disconnect();
      changed.disconnect();
      root.removeEventListener("scroll", later, true);
      window.removeEventListener("resize", later);
    };
  }, [article, text, threads]);

  useEffect(() => {
    const root = article.current;
    if (!root) return;
    const onClick = (e: MouseEvent) => {
      if (window.getSelection()?.isCollapsed === false || (e.target as Element).closest(CONTROLS)) return;
      const x = e.clientX + window.scrollX;
      const y = e.clientY + window.scrollY;
      const hit = now.current.shown.filter((m) => m.boxes.some((b) => x >= b.left && x <= b.left + b.width && y >= b.top && y <= b.top + b.height)).at(-1);
      if (hit) now.current.onPick(hit.id);
    };
    root.addEventListener("click", onClick);
    return () => root.removeEventListener("click", onClick);
  }, [article, text]);

  useEffect(() => {
    let timer = 0;
    const onSelection = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setSelected(article.current ? selectedIn(article.current, now.current.source) : undefined), SELECT_MS);
    };
    document.addEventListener("selectionchange", onSelection);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("selectionchange", onSelection);
    };
  }, [article]);

  return createPortal(
    <div className="cm-marks">
      {shown.flatMap((m) => m.boxes.map((b, i) => {
        const className = m.id === focused ? "cm-mark on" : "cm-mark";
        return i === 0
          ? <button key={m.id} type="button" className={className} style={b} aria-label={`Thread on “${m.quote}”`} onClick={() => onPick(m.id)} />
          : <span key={`${m.id} ${i}`} className={className} style={b} />;
      }))}
      {selected && (
        <button
          type="button"
          className="btn small cm-add"
          style={{ top: selected.box.top + selected.box.height + 6, left: selected.box.left }}
          // The selection stays until the click is done.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => { setSelected(undefined); onComment(selected.anchor); }}
        >
          <CommentIcon />Comment
        </button>
      )}
    </div>,
    document.body,
  );
}
