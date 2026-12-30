// US-H6.6/AC4: the open threads of each page of a tree, for the sidebars' counts. Read again once SCR-COMMENT-PANEL changed
// a thread. Calls: API-COMMENT-COUNTS.
import { useEffect } from "react";
import { useLoad } from "../../util";
import { getCommentCounts, type CommentTree } from "../api";

/** Sent by SCR-COMMENT-PANEL when a thread was opened, resolved, reopened or deleted. */
export const COMMENTS_CHANGED = "hub:comments";

/** By page, as API-COMMENT-COUNTS names it; none while it loads, or when the caller reads no comment there. */
export function useCommentCounts(ws: string, tree: CommentTree): Record<string, number> {
  const { data, reload } = useLoad(() => getCommentCounts(ws, tree), [ws, JSON.stringify(tree)]);
  useEffect(() => {
    window.addEventListener(COMMENTS_CHANGED, reload);
    return () => window.removeEventListener(COMMENTS_CHANGED, reload);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return data ?? {};
}
