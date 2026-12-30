// On this page (US-H2.1/AC3): the page's h2 and h3 headings (h3 indented), the heading being read highlighted as the
// window scrolls, the reading progress, then Back to top, Edit this page (editors) and who saved the page last, and
// when. It reads the headings from the rendered page, so its links are the anchors of AC4. Sticky: portal.css.
import { useEffect, useLayoutEffect, useState, type RefObject } from "react";
import { ArrowUpIcon, ListIcon, PencilIcon } from "../Icon";
import { ago } from "../util";

/** A heading whose top is above this line (px from the window's top, below the two-row top bar of 105 px) is being read. */
export const READ_LINE = 130;

interface Item { id: string; text: string; level: 2 | 3; el: HTMLElement }

export interface OutlineProps {
  article: RefObject<HTMLElement | null>;
  /** Changes whenever the page's content does, so the headings are read again. */
  content: unknown;
  updatedAt?: string;
  updatedBy?: { email: string; name: string } | null;
  onEdit?: () => void;
}

export function Outline({ article, content, updatedAt, updatedBy, onEdit }: OutlineProps) {
  const [items, setItems] = useState<Item[]>([]);
  const [active, setActive] = useState<string>();
  const [progress, setProgress] = useState(0);

  useLayoutEffect(() => {
    const found = article.current ? [...article.current.querySelectorAll<HTMLElement>("h2[id], h3[id]")] : [];
    setItems(found.map((el) => ({ id: el.id, text: el.textContent ?? "", level: el.tagName === "H3" ? 3 : 2, el })));
  }, [article, content]);

  useEffect(() => {
    function update() {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const done = max > 0 ? Math.min(100, Math.max(0, Math.round((window.scrollY / max) * 100))) : 100;
      setProgress(done);
      let on = items[0]?.id;
      for (const it of items) if (it.el.getBoundingClientRect().top <= READ_LINE) on = it.id;
      // At the very bottom the last heading may never reach the line: it is the one being read.
      if (max > 0 && done >= 100 && items.length) on = items[items.length - 1]!.id;
      setActive(on);
    }
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [items]);

  const at = items.findIndex((i) => i.id === active);
  return (
    <nav className="otl" aria-label="On this page">
      <div className="otl-h"><ListIcon />On this page</div>
      {items.length > 0 && (
        <div className="otl-bar" role="progressbar" aria-label="Reading progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
          <i style={{ width: `${progress}%` }} />
        </div>
      )}
      {items.length > 0 && <ul className="otl-list">
        {items.map((it, i) => (
          <li key={it.id}>
            <a
              href={`#${it.id}`}
              className={["otl-a", it.level === 3 ? "l3" : "", i === at ? "on" : i < at ? "seen" : ""].filter(Boolean).join(" ")}
              aria-current={i === at ? "location" : undefined}
            >
              {it.text}
            </a>
          </li>
        ))}
      </ul>}
      <div className="otl-foot">
        <button type="button" className="link" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}><ArrowUpIcon />Back to top</button>
        {onEdit && <button type="button" className="link" onClick={onEdit}><PencilIcon />Edit this page</button>}
        {updatedAt && (
          <span className="muted small">
            Updated <time dateTime={updatedAt} title={new Date(updatedAt).toLocaleString()}>{ago(updatedAt)}</time>
            {updatedBy ? ` · ${updatedBy.name || updatedBy.email}` : ""}
          </span>
        )}
      </div>
    </nav>
  );
}
