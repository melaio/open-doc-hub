// US-H9.3/AC1: counts a view of a guide or API Reference page (API-INSIGHT-VIEW) once each time another page is shown.
// A failed count is not the reader's concern: it is dropped.
import { useEffect, useRef } from "react";
import { recordView, type FeedbackTarget } from "../api";

export function usePageView(ws: string, target: FeedbackTarget | undefined): void {
  const key = ws && target ? `${ws}\n${target.kind}\n${target.path}` : "";
  const last = useRef("");
  useEffect(() => {
    // StrictMode runs an effect twice in dev; the ref keeps that to one count.
    if (!key || !target || key === last.current) return;
    last.current = key;
    recordView(ws, target).catch(() => undefined);
  }, [key]);
}
