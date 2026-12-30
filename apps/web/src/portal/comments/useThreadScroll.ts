// US-H6.5/AC5: a page opened with `?thread=<id>` (SCR-NOTIFY-BELL's links) scrolls to the passage that thread is about. A
// thread on the whole page, or whose passage is gone, opens it at its top; a #heading in the URL wins.
// Calls: API-COMMENT-LIST.
import { useEffect, type RefObject } from "react";
import { useLocation } from "react-router-dom";
import { listComments, type CommentTarget } from "../api";
import { placeOf } from "./anchor";

/** shown: what `article` shows of `target`, changing with it; undefined until it is rendered. */
export function useThreadScroll(ws: string, target: CommentTarget, article: RefObject<HTMLElement | null>, shown: unknown): void {
  // key: the same link followed again scrolls again.
  const { search, hash, key } = useLocation();
  const thread = new URLSearchParams(search).get("thread");
  useEffect(() => {
    if (!thread || hash || !shown) return;
    let live = true;
    listComments(ws, target, true).then(
      (threads) => {
        if (!live) return;
        const anchor = threads.find((t) => t.id === thread)?.anchor;
        const place = anchor && article.current ? placeOf(article.current, anchor) : undefined;
        if (place) place.scrollIntoView({ block: "center" });
        else window.scrollTo({ top: 0 });
      },
      // The page itself is shown; it only isn't scrolled.
      () => undefined,
    );
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ws, thread, hash, key, shown]);
}
