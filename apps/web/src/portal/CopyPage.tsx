// The Copy page split button and its menu (US-H2.4), in the head of SCR-GUIDE-DETAIL, SCR-APIREF-OVERVIEW and
// SCR-APIREF-ENDPOINT, as drawn in SCR-GUIDE-DETAIL. The left part copies the page as Markdown (also ⌘⇧C) and shows
// "✓ Copied" for 2 s; the right part opens the menu (AC1). View as Markdown opens <page url>.md (API-PAGE-MARKDOWN, AC2).
// Open in ChatGPT, Claude or Perplexity copies the page first, then opens the assistant with a prompt that says the page
// is in the clipboard, since the hub is private (AC3); HUB_AI_LINKS=off hides them (API-HUB-CONFIG, AC6). Open in
// Melaio opens the page's requests in Melaio through its melaio://beepost/hub link (API-MELAIO-OPEN, AC4).
// Calls: API-HUB-CONFIG, API-MELAIO-OPEN, API-PAGE-MARKDOWN (a link).
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { CheckIcon, ChevronDownIcon, CopyIcon, ExternalLinkIcon, FileTextIcon } from "../Icon";
import { MelaioLogo } from "../MelaioLogo";
import { messageOf } from "../util";
import { getHubConfig, openInMelaio } from "./api";

export const COPIED_MS = 2000;

/** Where the browser goes for Open in Melaio (a seam for tests: jsdom can't follow a melaio:// link). */
export const go = {
  to(url: string): void {
    window.location.assign(url);
  },
};

// The vendors' marks (path data as in the Lexical website's CopyPageButton, MIT).
const ChatGptIcon = () => (
  <svg width="18" height="18" fill="currentColor" viewBox="-0.17090198558635983 0.482230148717937 41.14235318283891 40.0339509076386" aria-hidden="true">
    <path d="M37.532 16.87a9.963 9.963 0 0 0-.856-8.184 10.078 10.078 0 0 0-10.855-4.835A9.964 9.964 0 0 0 18.306.5a10.079 10.079 0 0 0-9.614 6.977 9.967 9.967 0 0 0-6.664 4.834 10.08 10.08 0 0 0 1.24 11.817 9.965 9.965 0 0 0 .856 8.185 10.079 10.079 0 0 0 10.855 4.835 9.965 9.965 0 0 0 7.516 3.35 10.078 10.078 0 0 0 9.617-6.981 9.967 9.967 0 0 0 6.663-4.834 10.079 10.079 0 0 0-1.243-11.813zM22.498 37.886a7.474 7.474 0 0 1-4.799-1.735c.061-.033.168-.091.237-.134l7.964-4.6a1.294 1.294 0 0 0 .655-1.134V19.054l3.366 1.944a.12.12 0 0 1 .066.092v9.299a7.505 7.505 0 0 1-7.49 7.496zM6.392 31.006a7.471 7.471 0 0 1-.894-5.023c.06.036.162.099.237.141l7.964 4.6a1.297 1.297 0 0 0 1.308 0l9.724-5.614v3.888a.12.12 0 0 1-.048.103l-8.051 4.649a7.504 7.504 0 0 1-10.24-2.744zM4.297 13.62A7.469 7.469 0 0 1 8.2 10.333c0 .068-.004.19-.004.274v9.201a1.294 1.294 0 0 0 .654 1.132l9.723 5.614-3.366 1.944a.12.12 0 0 1-.114.01L7.04 23.856a7.504 7.504 0 0 1-2.743-10.237zm27.658 6.437l-9.724-5.615 3.367-1.943a.121.121 0 0 1 .113-.01l8.052 4.648a7.498 7.498 0 0 1-1.158 13.528v-9.476a1.293 1.293 0 0 0-.65-1.132zm3.35-5.043c-.059-.037-.162-.099-.236-.141l-7.965-4.6a1.298 1.298 0 0 0-1.308 0l-9.723 5.614v-3.888a.12.12 0 0 1 .048-.103l8.05-4.645a7.497 7.497 0 0 1 11.135 7.763zm-21.063 6.929l-3.367-1.944a.12.12 0 0 1-.065-.092v-9.299a7.497 7.497 0 0 1 12.293-5.756 6.94 6.94 0 0 0-.236.134l-7.965 4.6a1.294 1.294 0 0 0-.654 1.132l-.006 11.225zm1.829-3.943l4.33-2.501 4.332 2.5v5l-4.331 2.5-4.331-2.5V18z" />
  </svg>
);

const ClaudeIcon = () => (
  <svg width="18" height="18" fill="currentColor" fillRule="evenodd" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z" />
  </svg>
);

const PerplexityIcon = () => (
  <svg width="18" height="18" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M22 12.2H13.4V3.7l-1.4 1.2V12.2H3.4l8.6 7.5V22h1.4v-2.3l8.6-7.5zM12 18.3 5.7 13H12v5.3zm1.4 0V13h5.9l-5.9 5.3zM12 10.7V5.6l5.7 5.1H12zm-1.4 0H4.3L10 5.6v5.1z" />
  </svg>
);

export interface Assistant { name: string; color: string; icon: ReactNode; url: (prompt: string) => string }

const enc = encodeURIComponent;

/** AC3: the assistants, each opened with its prompt in `q`. */
export const ASSISTANTS: Assistant[] = [
  { name: "ChatGPT", color: "#10a37f", icon: <ChatGptIcon />, url: (q) => `https://chatgpt.com/?q=${enc(q)}` },
  { name: "Claude", color: "#d97757", icon: <ClaudeIcon />, url: (q) => `https://claude.ai/new?q=${enc(q)}` },
  { name: "Perplexity", color: "#20808d", icon: <PerplexityIcon />, url: (q) => `https://www.perplexity.ai/search?q=${enc(q)}` },
];

/**
 * AC3: a member page's URL is private, so the assistant can't read it: the prompt says the page is in the clipboard.
 * isPublic: a page of SCR-PUBLIC-DOCS, whose URL anyone can open.
 */
export const assistantPrompt = (title: string, url: string, isPublic = false): string =>
  `I copied the docs page "${title}" (${url}) to my clipboard as Markdown. ` +
  (isPublic ? "Open that link, or I'll paste the page below. " : "That link is on a private hub you can't open, so I'll paste the page below. ") +
  "Read it, then help me with my questions about it.";

const decoded = (s: string): string => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/** A page URL's tail after /w/<ws>/, decoded, as API-MELAIO-OPEN reads it. */
export const pageTail = (pathname: string): string => pathname.replace(/\/+$/, "").split("/").slice(3).map(decoded).join("/");

function Item({ icon, color, title, about, onClick, disabled }: { icon: ReactNode; color?: string; title: ReactNode; about: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" role="menuitem" className="cpi" onClick={onClick} disabled={disabled}>
      <span className="ic" style={color ? { color } : undefined}>{icon}</span>
      <div><b>{title}</b><small>{about}</small></div>
    </button>
  );
}

/** `markdown`: the page as Markdown (a guide's file, an API page's API-APIREF-GET markdown); `title`: the page's title. */
/** canRun false (US-H5.3/AC4, a group reader): no Open in Melaio, whose route is for members. */
export function CopyPage({ ws, title, markdown, canRun = true }: { ws: string; title: string; markdown: string; canRun?: boolean }) {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [aiLinks, setAiLinks] = useState<boolean>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const box = useRef<HTMLDivElement>(null);
  const pageUrl = pathname.replace(/\/+$/, "");
  /** The page URL's tail after /w/<ws>/, as API-MELAIO-OPEN reads it. */
  const page = pageTail(pathname);

  // AC6: until the hub says otherwise (or when it can't be asked), the assistants stay hidden.
  useEffect(() => {
    let live = true;
    getHubConfig().then((c) => { if (live) setAiLinks(c.aiLinks === true); }, () => { if (live) setAiLinks(false); });
    return () => { live = false; };
  }, []);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  /** AC1: the page to the clipboard, then "✓ Copied" for 2 s. */
  const copy = useCallback((): Promise<void> => {
    setError(undefined);
    let writing: Promise<void>;
    try {
      writing = navigator.clipboard.writeText(markdown);
    } catch (e) {
      writing = Promise.reject(e);
    }
    return writing.then(
      () => {
        setCopied(true);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setCopied(false), COPIED_MS);
      },
      (e: unknown) => setError(`Could not copy the page: ${messageOf(e)}`),
    );
  }, [markdown]);

  // AC1: ⌘⇧C (Ctrl+Shift+C off macOS) copies the page.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "c") {
        e.preventDefault();
        void copy();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [copy]);

  // A click outside the button, or Escape, closes the menu.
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

  /** AC3: the copy starts first; the assistant opens while it is still a click (pop-up blockers). */
  function ask(a: Assistant) {
    void copy();
    window.open(a.url(assistantPrompt(title, `${window.location.origin}${pageUrl}`, !pageUrl.startsWith("/w/"))), "_blank", "noopener,noreferrer");
    setOpen(false);
  }

  /** AC4: the page's requests, through a one-time melaio:// link. */
  async function melaio() {
    setBusy(true);
    setError(undefined);
    try {
      const { link } = await openInMelaio(ws, page);
      go.to(link);
      setOpen(false);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="cp" ref={box}>
      <button type="button" className={`cp-btn${copied ? " done" : ""}`} title="Copy page as Markdown (⌘⇧C)" onClick={() => void copy()}>
        {copied ? <><CheckIcon />Copied</> : <><CopyIcon />Copy page</>}
      </button>
      <button
        type="button"
        className={`cp-caret${open ? " open" : ""}`}
        aria-label="More ways to use this page"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <ChevronDownIcon />
      </button>
      {open && (
        <div className="cpmenu" role="menu" aria-label="Copy page" data-config={aiLinks === undefined ? "loading" : "loaded"}>
          <Item icon={<CopyIcon />} title={<>Copy page <span className="cpkbd">⌘⇧C</span></>} about="Copy page as Markdown for LLMs" onClick={() => { void copy(); setOpen(false); }} />
          <a role="menuitem" className="cpi" href={`${pageUrl}.md`} target="_blank" rel="noopener" onClick={() => setOpen(false)}>
            <span className="ic"><FileTextIcon /></span>
            <div><b>View as Markdown <ExternalLinkIcon className="icon ext" /></b><small>Open this page as plain text (.md)</small></div>
          </a>
          {aiLinks && (
            <>
              <div className="cpsep" role="separator" />
              {ASSISTANTS.map((a) => (
                <Item key={a.name} icon={a.icon} color={a.color} title={<>Open in {a.name} <ExternalLinkIcon className="icon ext" /></>} about="Ask questions about this page" onClick={() => ask(a)} />
              ))}
            </>
          )}
          {canRun && (
            <>
              <div className="cpsep" role="separator" />
              <Item icon={<MelaioLogo />} color="var(--brand)" title={<>Open in Melaio <ExternalLinkIcon className="icon ext" /></>} about="Run this page's requests in Beepost" disabled={busy} onClick={() => void melaio()} />
            </>
          )}
        </div>
      )}
      {error && <p className="cp-error error small" role="alert">{error}</p>}
    </div>
  );
}
