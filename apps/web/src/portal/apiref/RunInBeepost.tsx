// Run in Beepost (US-H2.3/AC5): the endpoint's method and path line is one menu button. Run opens the endpoint's
// request notebook in SCR-BEEPOST-TOOL, the hub's Beepost on the web, where it runs on the hub with one of the
// collection's environments; Open with Beepost opens it in the desktop app through its melaio:// link
// (API-MELAIO-OPEN). On SCR-APIREF-ENDPOINT.
import { Fragment, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { toolUrl } from "../../beepost/url";
import { ChevronDownIcon, ExternalLinkIcon } from "../../Icon";
import { MelaioLogo } from "../../MelaioLogo";
import { messageOf } from "../../util";
import { openInMelaio } from "../api";
import { go } from "../CopyPage";

const Play = () => <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.5v9l7.5-4.5z" fill="currentColor" /></svg>;
const UpDown = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M5 6l3-3 3 3M5 10l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export interface Server { url: string; description?: string }

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
/** Beyond about this many characters the host no longer fits its slot: it is cut and fades on the left. */
const HOST_FITS = 26;

/** A server URL as the line shows it: "https://api.shop.test/v2/" → host "api.shop.test", base "/v2"; "/v2" → no host. */
export function serverParts(url: string): { host: string; base: string } {
  const rest = url.replace(SCHEME, "");
  if (rest === url) return { host: "", base: url.replace(/\/+$/, "") };
  const slash = rest.indexOf("/");
  return slash < 0 ? { host: rest, base: "" } : { host: rest.slice(0, slash), base: rest.slice(slash).replace(/\/+$/, "") };
}

/** The path, segment by segment between light slashes; its {params} as chips. */
function PathParts({ path }: { path: string }) {
  const segs = path.split("/").filter(Boolean);
  if (!segs.length) return <span className="ep-sep">/</span>;
  return (
    <>
      {segs.map((seg, i) => (
        <Fragment key={i}>
          <span className="ep-sep">/</span>
          <span className="ep-seg">
            {seg.split(/(\{[^}]+\})/).filter(Boolean).map((p, j) => (/^\{[^}]+\}$/.test(p) ? <span key={j} className="ep-param">{p}</span> : p))}
          </span>
        </Fragment>
      ))}
    </>
  );
}

/** Method, server host (a picker when the API has several servers) and path, as on Algolia's endpoint pages. */
function UrlLine({ method, path, servers }: { method: string; path: string; servers: Server[] }) {
  const [at, setAt] = useState(0);
  const server = servers[at] ?? servers[0];
  const { host, base } = server ? serverParts(server.url) : { host: "", base: "" };
  const many = servers.length > 1;
  return (
    <span className="ep-line endpoint-line">
      <span className={`mb ${method.toLowerCase()}`}>{method}</span>
      {host && (
        <span className={`ep-host${many ? " picker" : ""}`} title={server!.url}>
          <span className={`ep-host-text${host.length > HOST_FITS ? " cut" : ""}`}><bdi>{host}</bdi></span>
          {many && (
            <>
              <UpDown />
              <select aria-label="Server" value={servers[at] ? at : 0} onChange={(e) => setAt(Number(e.target.value))}>
                {servers.map((s, i) => <option key={`${i}:${s.url}`} value={i}>{s.description ? `${s.url} — ${s.description}` : s.url}</option>)}
              </select>
            </>
          )}
        </span>
      )}
      <code className="ep-path"><PathParts path={`${base}${path}`} /></code>
    </span>
  );
}

/** canRun false (US-H5.3/AC4, a group reader): the method and path line only, without Run and Open with Beepost. */
export function RunInBeepost({ ws, col, notebook, method, path, servers = [], canRun = true }: { ws: string; col: string; notebook?: string | null; method: string; path: string; servers?: Server[]; canRun?: boolean }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const box = useRef<HTMLDivElement>(null);

  // A click outside the line, or Escape, closes the menu.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  /** The endpoint's request in the desktop app, through a one-time melaio:// link (page as API-MELAIO-OPEN reads it). */
  async function desktop() {
    setBusy(true);
    setError(undefined);
    try {
      const { link } = await openInMelaio(ws, `c/${col}/api/${method}${path}`);
      go.to(link);
      setOpen(false);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  if (!canRun) {
    return (
      <div className="ep-run">
        <div className="ep-url"><UrlLine method={method} path={path} servers={servers} /></div>
      </div>
    );
  }

  return (
    <div className="ep-run" ref={box}>
      <div className={`ep-url ep-split${open ? " open" : ""}`}>
        {/* The line holds the server picker, so it is not inside the Run link. */}
        <UrlLine method={method} path={path} servers={servers} />
        {notebook ? (
          <Link className="ep-go" to={toolUrl(ws, col, notebook)} title="Run this request in Beepost on the web">
            <span className="ep-run-tag"><Play />Run</span>
          </Link>
        ) : (
          <span className="ep-go" aria-disabled="true" title="No request for this endpoint: import the OpenAPI document again">
            <span className="ep-run-tag"><Play />Run</span>
          </span>
        )}
        <button
          type="button"
          className="ep-caret"
          aria-label="More ways to run this request"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          <ChevronDownIcon />
        </button>
      </div>
      {open && (
        <div className="cpmenu ep-menu" role="menu" aria-label="Run">
          {notebook ? (
            <Link role="menuitem" className="cpi" to={toolUrl(ws, col, notebook)} onClick={() => setOpen(false)}>
              <span className="ic" style={{ color: "var(--brand)" }}><Play /></span>
              <div><b>Run</b><small>Run this request on the hub, in Beepost on the web</small></div>
            </Link>
          ) : (
            <button type="button" role="menuitem" className="cpi" disabled>
              <span className="ic"><Play /></span>
              <div><b>Run</b><small>No request for this endpoint: import the OpenAPI document again</small></div>
            </button>
          )}
          <div className="cpsep" role="separator" />
          <button type="button" role="menuitem" className="cpi" disabled={busy} onClick={() => void desktop()}>
            <span className="ic" style={{ color: "var(--brand)" }}><MelaioLogo /></span>
            <div><b>Open with Beepost <ExternalLinkIcon className="icon ext" /></b><small>Open this request in the Melaio desktop app</small></div>
          </button>
        </div>
      )}
      {error && <p className="cp-error error small" role="alert">{error}</p>}
    </div>
  );
}
