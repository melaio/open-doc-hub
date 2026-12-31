// SCR-DOC-SEARCH — ⌘K/Ctrl+K search over Guides and API Reference (US-H2.5; the hub shows no notebook page, so the
// server's notebook group is left out): results grouped with their counts as you type (150 ms), scope tabs and in:
// prefixes, a workspace picker, ↑/↓/↵/⌘↵, ←/→ between scopes, a preview, recent searches (localStorage only) and a "Did you mean" hint.
// The dialog renders into document.body: the portal's top bar has a backdrop-filter, which would otherwise become the
// containing block of the fixed overlay and clip it to the bar.
// SCR-PUBLIC-DOCS opens the same dialog on its site: its own search and links, and no workspace picker.
// Calls: API-SEARCH-QUERY, API-WORKSPACE-LIST; on a public site API-PUBLIC-SEARCH instead.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useParams } from "react-router-dom";
import { enc, listWorkspaces, type Workspace } from "../../api";
import { ChevronRightIcon, CodeIcon, FileTextIcon, SearchIcon, XIcon } from "../../Icon";
import { MelaioLogo } from "../../MelaioLogo";
import { Screen } from "../../Screen";
import { messageOf } from "../../util";
import "../portal.css";
import { searchDocs, type SearchAnswer, type SearchHit, type SearchKind, type SearchScope } from "./api";

const DEBOUNCE_MS = 150;
const RECENT_KEY = "beepost-hub.recent-searches";
const SCOPES: { id: SearchScope; label: string }[] = [
  { id: "all", label: "All" },
  { id: "guides", label: "Guides" },
  { id: "api", label: "API Reference" },
];

/** The docs only: the notebook group's hits would open a page the hub no longer has. */
const docsOnly = (found: SearchAnswer): SearchAnswer => {
  const groups = found.groups.filter((g) => g.kind !== "notebook");
  return { ...found, groups, total: groups.reduce((n, g) => n + g.count, 0) };
};
const KIND: Record<SearchKind, string> = { guide: "Guide", endpoint: "API endpoint", notebook: "Notebook" };

const readRecent = (): string[] => {
  try {
    const value = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as unknown;
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string").slice(0, 5) : [];
  } catch {
    return [];
  }
};
const writeRecent = (terms: string[]): void => {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(terms)); } catch { /* a browser without storage */ }
};
const typing = (target: EventTarget | null): boolean => {
  const el = target as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
};

/** A public site for the dialog: how it searches, and where its quick links lead (api: only with a public API). */
export interface SearchSite { search(q: string, scope: SearchScope): Promise<SearchAnswer>; guides: string; api?: string }

export function DocSearch({ ws: fixed, site }: { ws?: string; site?: SearchSite }) {
  const params = useParams<{ ws?: string }>();
  const ws = fixed ?? params.ws;
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<SearchScope>("all");
  const [where, setWhere] = useState("");
  const [answer, setAnswer] = useState<SearchAnswer>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const [recent, setRecent] = useState<string[]>(readRecent);
  const [spaces, setSpaces] = useState<Workspace[]>([]);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLElement | null>(null);
  const seq = useRef(0);

  const hits = useMemo(() => (answer?.groups ?? []).flatMap((g) => g.hits), [answer]);

  /** Every open starts clean: recents and quick links, no stale query from the last time (AC6). */
  function show() {
    if (!open) back.current = document.activeElement as HTMLElement | null;
    setQuery("");
    setAnswer(undefined);
    setError(undefined);
    setActive(0);
    setRecent(readRecent());
    setOpen(true);
  }

  function hide(restore = true) {
    setOpen(false);
    if (restore) back.current?.focus?.();
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (open) hide(); else show();
      } else if (e.key === "/" && !typing(e.target) && !open) {
        e.preventDefault();
        show();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    field.current?.focus();
    if (site) return;
    let live = true;
    listWorkspaces().then((found) => { if (live) setSpaces(found); }, () => undefined);
    return () => { live = false; };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const text = query.trim();
    const run = ++seq.current;
    if (!text) {
      setAnswer(undefined);
      setLoading(false);
      setError(undefined);
      setActive(0);
      return;
    }
    setLoading(true);
    const timer = window.setTimeout(() => {
      (site ? site.search(text, scope) : searchDocs(text, { scope, ws: where || undefined })).then(
        (found) => {
          if (run !== seq.current) return;
          setAnswer(docsOnly(found));
          setError(undefined);
          setActive(0);
          setLoading(false);
        },
        (e: unknown) => {
          if (run !== seq.current) return;
          setError(messageOf(e));
          setLoading(false);
        },
      );
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [open, query, scope, where]);

  // Keep the selected result in view while moving with the keyboard.
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(".search-hit.on, .search-link.on")?.scrollIntoView?.({ block: "nearest" });
  }, [active]);

  function remember() {
    const text = query.trim();
    if (!text) return;
    const next = [text, ...recent.filter((t) => t !== text)].slice(0, 5);
    setRecent(next);
    writeRecent(next);
  }

  function openHit(hit: SearchHit, blank = false) {
    remember();
    if (blank) window.open(hit.url, "_blank", "noopener");
    else navigate(hit.url);
    hide(false);
  }

  const text = query.trim();
  const current = hits[active];
  const to: { guides: string; api?: string } | undefined = site ?? (ws ? { guides: `/w/${enc(ws)}/guides`, api: `/w/${enc(ws)}/api` } : undefined);
  const quick = to ? [
    { label: "Guides", to: to.guides, icon: <FileTextIcon /> },
    ...(to.api ? [{ label: "API Reference", to: to.api, icon: <CodeIcon /> }] : []),
  ] : [];

  /** With no query, ↑ ↓ ↵ walk the recent searches, then the quick links. */
  const links: { id: string; go: (blank: boolean) => void }[] = text ? [] : [
    ...recent.map((term) => ({ id: `recent:${term}`, go: () => { setQuery(term); field.current?.focus(); } })),
    ...quick.map((link) => ({
      id: `quick:${link.to}`,
      go: (blank: boolean) => {
        if (blank) window.open(link.to, "_blank", "noopener");
        else { hide(false); navigate(link.to); }
      },
    })),
  ];

  /** The dialog's keys, wherever focus is inside it (a scope tab, a result…), not only in the input. */
  function onKey(e: ReactKeyboardEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    if (e.key === "Escape") {
      e.preventDefault();
      hide();
      return;
    }
    if (target.tagName === "SELECT") return; // the workspace picker keeps its own arrow keys
    const count = text ? hits.length : links.length;
    if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      const step = e.key === "ArrowRight" ? 1 : -1;
      // In the input the caret moves first: the scope only changes once it is at that edge of the text.
      const input = field.current;
      if (target === input && input) {
        const at = input.selectionStart ?? 0;
        if (at !== (input.selectionEnd ?? at)) return;
        if (step > 0 ? at < input.value.length : at > 0) return;
      }
      e.preventDefault();
      const i = SCOPES.findIndex((s) => s.id === scope);
      setScope(SCOPES[(i + step + SCOPES.length) % SCOPES.length].id);
      setActive(0);
      input?.focus();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((i) => (count ? (i + step + count) % count : 0));
      field.current?.focus();
    } else if (e.key === "Enter" && target === field.current) {
      e.preventDefault();
      const blank = e.metaKey || e.ctrlKey;
      if (text) {
        const hit = hits[active];
        if (hit) openHit(hit, blank);
      } else {
        links[active]?.go(blank);
      }
    } else if (e.key.length === 1 && e.key !== " " && !e.metaKey && !e.ctrlKey && !e.altKey && target !== field.current) {
      field.current?.focus(); // typing on a tab or a result goes to the search field
    }
  }

  const dialog = (
    <Screen id="SCR-DOC-SEARCH">
      <div className="search-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) hide(); }}>
        <div className={`search-dialog${current ? " has-preview" : ""}`} role="dialog" aria-modal="true" aria-label="Search docs" onKeyDown={onKey}>
          <div className="search-head">
            <SearchIcon className="icon search-head-icon" />
            <input ref={field} className="search-input" aria-label="Search docs" placeholder="Search docs or ask…" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus spellCheck={false} autoComplete="off" />
            {loading && <span className="search-spin" aria-hidden="true" />}
            <button type="button" className="search-close" aria-label="Close search" onClick={() => hide()}><XIcon className="icon" /></button>
          </div>
          <div className="search-scopes">
            <div className="search-tabs" role="group" aria-label="Scope">
              {SCOPES.map((s) => (
                <button key={s.id} type="button" className={s.id === scope ? "on" : undefined} aria-pressed={s.id === scope} onClick={() => { setScope(s.id); field.current?.focus(); }}>{s.label}</button>
              ))}
            </div>
            {spaces.length > 1 && (
              <select className="search-ws" aria-label="Workspace" value={where} onChange={(e) => setWhere(e.target.value)}>
                <option value="">All workspaces</option>
                {spaces.map((space) => <option key={space.name} value={space.name}>{space.name}</option>)}
              </select>
            )}
          </div>
          <div className="search-body">
            <div className="search-results" ref={list}>
              {!text && (
                <>
                  {recent.length > 0 && (
                    <section className="search-group">
                      <h3 className="search-group-title">Recent searches</h3>
                      {recent.map((term, r) => (
                        <button key={term} type="button" className={`search-link${r === active ? " on" : ""}`} aria-current={r === active ? "true" : undefined} onMouseMove={() => { if (r !== active) setActive(r); }} onClick={() => { setQuery(term); field.current?.focus(); }}>
                          <SearchIcon className="icon search-link-icon" />{term}
                        </button>
                      ))}
                    </section>
                  )}
                  {quick.length > 0 && (
                    <section className="search-group">
                      <h3 className="search-group-title">Quick links</h3>
                      {quick.map((link, q) => (
                        <button key={link.to} type="button" className={`search-link${recent.length + q === active ? " on" : ""}`} aria-current={recent.length + q === active ? "true" : undefined} onMouseMove={() => { if (recent.length + q !== active) setActive(recent.length + q); }} onClick={() => { hide(false); navigate(link.to); }}>
                          <span className="search-link-icon">{link.icon}</span>{link.label}
                        </button>
                      ))}
                    </section>
                  )}
                  {!recent.length && !quick.length && <p className="search-note">Type to search the docs.</p>}
                </>
              )}
              {text && loading && !answer && !error && <p className="search-note">Searching…</p>}
              {error && <p className="error search-error" role="alert">{error}</p>}
              {text && answer && answer.total === 0 && (
                <div className="search-empty">
                  <SearchIcon className="icon search-empty-icon" />
                  <p>No results for “{answer.query || text}”.</p>
                  {answer.suggestion && <button type="button" className="link" onClick={() => setQuery(answer.suggestion!)}>Did you mean <b>{answer.suggestion}</b>?</button>}
                  {scope !== "all" && <button type="button" className="btn small" onClick={() => setScope("all")}>Search all scopes</button>}
                </div>
              )}
              {text && answer && answer.total > 0 && answer.groups.filter((g) => g.hits.length > 0).map((group) => (
                <section key={group.kind} className="search-group" aria-label={group.label}>
                  <h3 className="search-group-title">{group.label} <span className="search-count">{group.count}</span></h3>
                  {group.hits.map((hit) => {
                    const i = hits.indexOf(hit);
                    return (
                      <button key={hit.id} type="button" className={`search-hit${i === active ? " on" : ""}`} aria-current={i === active ? "true" : undefined} onMouseMove={() => { if (i !== active) setActive(i); }} onClick={() => openHit(hit)}>
                        <span className="search-hit-icon">
                          {hit.kind === "endpoint" && hit.method
                            ? <span className={`mb ${hit.method.toLowerCase()}`}>{hit.method}</span>
                            : <FileTextIcon />}
                        </span>
                        <span className="search-hit-main">
                          <span className="search-hit-title" dangerouslySetInnerHTML={{ __html: hit.titleHtml }} />
                          {hit.snippetHtml && <span className="search-hit-snippet" dangerouslySetInnerHTML={{ __html: hit.snippetHtml }} />}
                          <span className="search-hit-crumb" dangerouslySetInnerHTML={{ __html: hit.breadcrumbHtml }} />
                        </span>
                        <ChevronRightIcon className="icon search-hit-go" />
                      </button>
                    );
                  })}
                </section>
              ))}
            </div>
            {current && (
              <aside className="search-preview" aria-label="Preview">
                <Preview hit={current} />
              </aside>
            )}
          </div>
          <footer className="search-foot">
            <div className="search-keys">
              <span><kbd>↓</kbd><kbd>↑</kbd> Navigate</span>
              <span><kbd>←</kbd><kbd>→</kbd> Scope</span>
              <span><kbd>↵</kbd> Select</span>
              <span><kbd>⌘↵</kbd> New tab</span>
              <span><kbd>esc</kbd> Close</span>
            </div>
            <a className="search-powered" href="https://melaio.com" target="_blank" rel="noopener noreferrer">
              Powered by <MelaioLogo className="search-powered-logo" /><b>Melaio</b>
            </a>
          </footer>
        </div>
      </div>
    </Screen>
  );

  return (
    <>
      <button type="button" className="search-btn" aria-label="Search docs" aria-haspopup="dialog" title="Search docs (⌘K)" onClick={show}>
        <SearchIcon /> Search docs <kbd>⌘K</kbd>
      </button>
      {open && createPortal(dialog, document.body)}
    </>
  );
}

function Preview({ hit }: { hit: SearchHit }) {
  const p = hit.preview;
  return (
    <div className="preview">
      <div className="preview-kind">{KIND[hit.kind]}</div>
      <h3 className="preview-title" dangerouslySetInnerHTML={{ __html: hit.titleHtml }} />
      <div className="preview-crumb" dangerouslySetInnerHTML={{ __html: hit.breadcrumbHtml }} />
      {p?.method && p.path ? (
        <>
          <p className="preview-route"><span className={`mb ${p.method.toLowerCase()}`}>{p.method}</span> <code>{p.path}</code></p>
          {p.parameters && p.parameters.length > 0 && (
            <>
              <h4>Parameters</h4>
              <ul className="preview-list">{p.parameters.map((x) => <li key={`${x.in}:${x.name}`}><code>{x.name}</code> <span className="muted">{x.in}{x.required ? " · required" : ""}</span></li>)}</ul>
            </>
          )}
          {p.responses && p.responses.length > 0 && (
            <>
              <h4>Responses</h4>
              <ul className="preview-list">{p.responses.map((r) => <li key={r.status}><b>{r.status}</b> {r.description}</li>)}</ul>
            </>
          )}
        </>
      ) : (
        <p className="preview-text" dangerouslySetInnerHTML={{ __html: hit.snippetHtml || p?.text || "" }} />
      )}
      <p className="preview-open"><kbd>↵</kbd> to open</p>
    </div>
  );
}
