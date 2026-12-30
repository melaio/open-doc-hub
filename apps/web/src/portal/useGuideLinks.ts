// US-H7.3/AC5: where the links of a guide lead, asked of the hub, which resolves them by ODF. In the editor the text
// changes as it is typed, so a page's later questions wait for a pause.
// Calls: API-GUIDE-LINKS.
import { useEffect, useMemo, useRef, useState } from "react";
import { resolveGuideLinks, type GuideLink } from "./api";
import { linksToResolve } from "./markdown";

const NONE: ReadonlyMap<string, GuideLink> = new Map();
const PAUSE_MS = 300;

/** `endpoints`: the workspace's (endpointKey), whose links need no answer; undefined while they load. */
export function useGuideLinks(ws: string, page: string, text: string, endpoints: ReadonlySet<string> | undefined): ReadonlyMap<string, GuideLink> {
  const hrefs = useMemo(() => JSON.stringify(endpoints ? linksToResolve(text, endpoints) : []), [text, endpoints]);
  const at = `${ws}/${page}`;
  const [found, setFound] = useState<{ at: string; links: ReadonlyMap<string, GuideLink> }>();
  const asked = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (hrefs === "[]") return;
    let live = true;
    const timer = setTimeout(() => {
      asked.current = at;
      resolveGuideLinks(ws, page, JSON.parse(hrefs) as string[]).then(
        (links) => { if (live) setFound({ at, links: new Map(Object.entries(links)) }); },
        () => undefined, // the links stay as they are written
      );
    }, asked.current === at ? PAUSE_MS : 0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [ws, page, at, hrefs]);

  return found?.at === at ? found.links : NONE;
}
