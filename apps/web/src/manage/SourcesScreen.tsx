// SCR-MANAGE-SOURCES — where a workspace's docs come from (US-H7.1): its git repository, which owners attach, test and
// detach here (US-H7.5; editors and viewers see it read-only), and its API sources (collections), which editors add and
// whose OpenAPI document they import (SCR-COLLECTION-IMPORT-OPENAPI). US-H7.6: editors pull the repository now, owners
// copy its webhook, everyone sees its last sync events. H14.7: everyone sees every repository of the workspace, the one at
// the root and those in folders, and owners attach, pull and detach each (UC-002/1, UC-002/3a). H14.8: owners attach a list of them at once. (API-SOURCE-LIST, API-SOURCE-SET-MANY, API-SOURCE-GET, API-SOURCE-KEY, API-SOURCE-TEST, API-SOURCE-SET,
// API-SOURCE-DELETE, API-SOURCE-PULL, API-SOURCE-WEBHOOK-GET, API-SOURCE-EVENTS, API-WORKSPACE-LIST, API-COLLECTION-LIST,
// API-COLLECTION-CREATE) US-H12.4/AC1: owners make the repository read only in the hub, when attaching it and later.
import { useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import * as api from "../api";
import { CodeIcon } from "../Icon";
import { Screen } from "../Screen";
import { atLeast, messageOf, useLoad, useWorkspace } from "../util";
import { ApiSourceForm } from "../WorkspaceNav";

export const CREDENTIAL_LABEL: Record<api.GitCredential, string> = { none: "None (a public repository)", token: "HTTPS token", ssh: "SSH deploy key" };
export const when = (at: string | null): string => (at ? new Date(at).toLocaleString() : "never");
const KIND_LABEL: Record<api.SyncKind, string> = { attach: "Attach", manual: "Pull now", webhook: "Webhook", schedule: "Schedule" };
const RESULT_LABEL: Record<api.SyncResult, string> = { updated: "Updated", unchanged: "Unchanged", rebased: "Rebased", failed: "Failed" };

const RESULT_PILL: Record<api.SyncResult, string> = { updated: "ok-pill", unchanged: "", rebased: "warn-pill", failed: "bad-pill" };

/** US-H7.5/AC3: what API-SOURCE-GET answers; never a token or a private key. */
function SourceDetails({ source }: { source: api.GitSource }) {
  return (
    <dl className="kv-grid" aria-label="Attached repository">
      <div className="kv-item full">
        <dt>URL</dt>
        <dd><code>{source.url}</code></dd>
      </div>
      <div className="kv-item">
        <dt>Branch</dt>
        <dd>{source.branch}</dd>
      </div>
      <div className="kv-item">
        <dt>Folder</dt>
        <dd>{source.folder ?? "the whole repository"}</dd>
      </div>
      <div className="kv-item">
        <dt>Credential</dt>
        <dd>{CREDENTIAL_LABEL[source.credential]}</dd>
      </div>
      <div className="kv-item">
        <dt>Head commit</dt>
        <dd><code>{source.head ? source.head.slice(0, 12) : "none"}</code></dd>
      </div>
      <div className="kv-item">
        <dt>Last pull</dt>
        <dd>{when(source.lastPullAt)}</dd>
      </div>
      <div className="kv-item">
        <dt>Last push</dt>
        <dd>{when(source.lastPushAt)}</dd>
      </div>
      {source.publicKey && (
        <div className="kv-item full">
          <dt>Deploy key</dt>
          <dd><code>{source.publicKey}</code></dd>
        </div>
      )}
      <div className="kv-item">
        <dt>Editing</dt>
        <dd>{source.readOnly ? "in the repository only" : "in the hub and in the repository"}</dd>
      </div>
      {source.lastError && (
        <div className="kv-item full">
          <dt>Last error</dt>
          <dd className="error">{source.lastError}</dd>
        </div>
      )}
    </dl>
  );
}

/** US-H12.4/AC1: the setting, in the attach form and on the attached repository. */
function ReadOnlyBox({ checked, disabled, onChange }: { checked: boolean; disabled?: boolean; onChange(on: boolean): void }) {
  return (
    <div>
      <label>
        <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
        Read only in the hub
      </label>
      <p className="muted small">Nobody edits the pages here: they change in the repository, for example through pull requests.</p>
    </div>
  );
}

/** US-H7.6/AC6: the webhook's URL and secret, to copy into the git host (owners only: API-SOURCE-WEBHOOK-GET). */
function Webhook({ ws, id }: { ws: string; id?: string }) {
  const hook = useLoad(() => api.getWebhook(ws, id), [ws, id]);
  const [shown, setShown] = useState(false);
  if (hook.error) return <p className="error small" role="alert">{hook.error}</p>;
  if (!hook.data) return null;
  const url = `${window.location.origin}${hook.data.path}`;
  const { secret } = hook.data;
  return (
    <section className="sub-card" aria-label="Webhook">
      <h3>Webhook</h3>
      <p className="muted small">
        Add a push webhook in the git host with this URL and secret (GitHub and Gitea: the secret; GitLab: the secret token): a push is then pulled at once.
      </p>
      <dl className="kv-grid">
        <div className="kv-item full">
          <dt>URL</dt>
          <dd className="code-row">
            <code>{url}</code>
            <button type="button" className="btn small" onClick={() => void navigator.clipboard?.writeText(url)}>Copy URL</button>
          </dd>
        </div>
        <div className="kv-item full">
          <dt>Secret</dt>
          <dd className="code-row">
            <code>{shown ? secret : "•".repeat(16)}</code>
            <button type="button" className="btn small" onClick={() => setShown(!shown)}>{shown ? "Hide secret" : "Show secret"}</button>
            <button type="button" className="btn small" onClick={() => void navigator.clipboard?.writeText(secret)}>Copy secret</button>
          </dd>
        </div>
      </dl>
    </section>
  );
}

/** US-H7.6/AC6: the last 20 sync events, newest first, with time, kind, commit and result (API-SOURCE-EVENTS). */
function SyncEvents({ events }: { events: api.SyncEvent[] }) {
  if (!events.length) return <p className="muted small">No sync events yet.</p>;
  return (
    <div className="table-wrap">
      <table aria-label="Sync events">
        <thead>
          <tr><th>Time</th><th>Kind</th><th>Commit</th><th>Result</th></tr>
        </thead>
        <tbody>
          {events.map((e, i) => (
            <tr key={`${e.at}-${i}`}>
              <td>{when(e.at)}</td>
              <td>{KIND_LABEL[e.kind] ?? e.kind}</td>
              <td><code>{e.commit ? e.commit.slice(0, 12) : "none"}</code></td>
              <td className={e.result === "failed" ? "error" : undefined}><span className={`pill ${RESULT_PILL[e.result] ?? ""}`}>{RESULT_LABEL[e.result] ?? e.result}</span>{e.error ? `: ${e.error}` : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * US-H7.5/AC5: an owner detaches the repository; its files stay as plain guides. US-H7.6/AC6: editors pull it now (a
 * failed pull shows its error, AC5), owners copy its webhook, everyone sees the last sync events. H14: `at` is the
 * repository in a folder; none for the one at the root.
 */
function AttachedSource({ ws, source, at, owner, editor, onChanged }: { ws: string; source: api.GitSource; at?: api.GitSourceListed; owner: boolean; editor: boolean; onChanged(): void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [note, setNote] = useState<string>();
  const events = useLoad(() => api.getSyncEvents(ws, at?.id), [ws, at?.id]);

  async function pullNow() {
    setBusy(true);
    setError(undefined);
    setNote(undefined);
    try {
      const r = await api.pullSource(ws, at?.id);
      setNote(r.result === "unchanged"
        ? `Already up to date at ${r.head.slice(0, 12)}.`
        : `Pulled ${r.head.slice(0, 12)}: ${r.changed.length} page(s) changed.`);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
      onChanged();
      events.reload();
    }
  }

  /** US-H12.4/AC5: refused, with how many, while the hub has commits that aren't pushed. */
  async function setReadOnly(on: boolean) {
    setBusy(true);
    setError(undefined);
    setNote(undefined);
    try {
      await api.setSourceReadOnly(ws, on, at?.mount);
      onChanged();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function detach() {
    const trash = at?.onDetach === "trash";
    const pages = trash ? `The pages at ${at.mount} go to the trash` : "Its files stay as plain guides";
    if (!window.confirm(`Detach this repository? ${pages}; the hub no longer pulls or pushes.`)) return;
    setBusy(true);
    setError(undefined);
    try {
      if (at) await api.removeSource(ws, at.id, trash);
      else await api.deleteSource(ws);
      onChanged();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <SourceDetails source={source} />
      {owner && <ReadOnlyBox checked={source.readOnly} disabled={busy} onChange={(on) => void setReadOnly(on)} />}
      {(editor || owner) && (
        <div className="inline">
          {editor && <button type="button" className="btn primary" disabled={busy} onClick={() => void pullNow()}>Pull now</button>}
          {owner && <button type="button" className="btn danger" disabled={busy} onClick={() => void detach()}>Detach repository</button>}
        </div>
      )}
      {note && <p className="ok-banner small" role="status">{note}</p>}
      {error && <p className="error small" role="alert">{error}</p>}
      {owner && <Webhook ws={ws} id={at?.id} />}
      <section className="sub-card" aria-label="Last sync events">
        <h3>Last sync events</h3>
        {events.error && <p className="error small" role="alert">{events.error}</p>}
        {events.data && <SyncEvents events={events.data.events} />}
      </section>
    </>
  );
}

/**
 * US-H7.5/AC1, AC2: an owner enters the repository and its credential, tests access and attaches it. H14.2: at the root or
 * at a folder; only at a folder once the root has a repository (`rooted`).
 */
function AttachForm({ ws, rooted, rootKey, onKey, onAttached }: { ws: string; rooted: boolean; rootKey: string | null; onKey(): void; onAttached(): void }) {
  const [mount, setMount] = useState("");
  const [folderKey, setFolderKey] = useState<{ at: string; publicKey: string }>();
  const [url, setUrl] = useState("");
  const [branch, setBranch] = useState("");
  const [folder, setFolder] = useState("");
  const [credential, setCredential] = useState<api.GitCredential>("none");
  const [token, setToken] = useState("");
  const [readOnly, setReadOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [note, setNote] = useState<string>();
  /** What the owner must confirm: the pages it takes the place of, and who reads a shared folder (UC-002/E2, UC-002/E4). */
  const [held, setHeld] = useState<{ pages?: number; files: number; audience?: string }>();
  const at = mount.trim().replace(/^\/+|\/+$/g, "");
  const deployKey = at ? (folderKey?.at === at ? folderKey.publicKey : null) : rootKey;
  const ready = Boolean(url.trim() && (at || !rooted));

  const input = (confirmed?: typeof held): api.GitSourceInput => ({
    url: url.trim(),
    credential,
    ...(branch.trim() ? { branch: branch.trim() } : {}),
    ...(folder.trim() ? { folder: folder.trim() } : {}),
    ...(credential === "token" && token ? { token } : {}),
    ...(at ? { mount: at } : {}),
    ...(confirmed?.pages !== undefined ? { confirm: true } : {}),
    ...(confirmed?.audience ? { confirmAudience: true } : {}),
    ...(readOnly ? { readOnly: true } : {}),
  });

  async function step(task: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    setNote(undefined);
    try {
      await task();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  const test = () => step(async () => {
    const r = await api.testSource(ws, input());
    setNote(`Access works: ${r.branch} is at ${r.head.slice(0, 12)}.`);
  });

  const attach = (confirmed?: typeof held) => step(async () => {
    try {
      await api.setSource(ws, input(confirmed));
    } catch (e) {
      if (e instanceof api.ApiError && e.status === 409 && (typeof e.body.pages === "number" || e.body.audience)) {
        setHeld({
          pages: typeof e.body.pages === "number" ? e.body.pages : undefined,
          files: typeof e.body.files === "number" ? e.body.files : 0,
          audience: e.body.audience ? e.message : undefined,
        });
        return;
      }
      throw e;
    }
    setHeld(undefined);
    setToken("");
    setUrl("");
    setMount("");
    onAttached();
  });

  const newKey = () => step(async () => {
    const { publicKey } = await api.newDeployKey(ws, at);
    if (at) setFolderKey({ at, publicKey });
    else onKey();
  });

  return (
    <form className="form-stack" aria-label="Attach a git repository" onSubmit={(e: FormEvent) => { e.preventDefault(); void attach(); }}>
      <label className="field-col">
        Repository URL
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://git.example.com/acme/docs.git" required />
      </label>
      <label className="field-col">
        Branch
        <input value={branch} onChange={(e) => setBranch(e.target.value)} placeholder="the remote's default branch" />
      </label>
      <label className="field-col">
        Shown at
        <input value={mount} onChange={(e) => { setMount(e.target.value); setHeld(undefined); }} placeholder={rooted ? "services/billing" : "services/billing (optional: the root)"} required={rooted} />
      </label>
      <label className="field-col">
        Folder
        <input value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="docs/ (optional: the whole repository)" />
      </label>
      <fieldset>
        <legend>Credential</legend>
        <div className="radio-cards">
          {(["none", "token", "ssh"] as const).map((c) => (
            <label key={c} className="radio-card">
              <input type="radio" name="credential" value={c} checked={credential === c} onChange={() => setCredential(c)} />
              <span>{CREDENTIAL_LABEL[c]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {credential === "token" && (
        <label className="field-col">
          Token
          <input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder="the token, or user:token" />
        </label>
      )}
      {credential === "ssh" && (
        <div className="sub-card">
          {deployKey ? (
            <>
              <p className="muted small">Add this public key to the repository as a deploy key; give it write access for saves to be pushed.</p>
              <pre><code>{deployKey}</code></pre>
            </>
          ) : <p className="muted small">No deploy key yet.</p>}
          <div className="inline">
            {deployKey && <button type="button" className="btn small" onClick={() => void navigator.clipboard?.writeText(deployKey)}>Copy public key</button>}
            <button type="button" className="btn small" disabled={busy || (rooted && !at)} onClick={() => void newKey()}>{deployKey ? "Generate a new key" : "Generate a deploy key"}</button>
          </div>
        </div>
      )}
      <ReadOnlyBox checked={readOnly} onChange={setReadOnly} />
      <div className="inline">
        <button type="button" className="btn" disabled={busy || !ready} onClick={() => void test()}>Test access</button>
        <button className="btn primary" disabled={busy || !ready}>Attach repository</button>
      </div>
      {note && <p className="ok-banner small" role="status">{note}</p>}
      {error && <p className="error small" role="alert">{error}</p>}
      {held && (
        <div className="banner warn" role="alertdialog" aria-label={held.audience ? "Confirm the attach" : "Guides already in this workspace"}>
          <p style={{ margin: 0 }}>
            {held.audience ?? <>{at || "This workspace"} already has {held.pages} page(s){held.files ? ` and ${held.files} other file(s)` : ""}. Attaching moves the pages
            to the trash{held.files ? " and removes the other files" : ""}; the repository's pages take their place.</>}
          </p>
          <div className="inline">
            <button type="button" className="btn small danger" disabled={busy} onClick={() => void attach(held)}>{held.pages === undefined ? "Attach anyway" : "Move them to the trash and attach"}</button>
            <button type="button" className="btn small" onClick={() => setHeld(undefined)}>Cancel</button>
          </div>
        </div>
      )}
    </form>
  );
}

/**
 * H14.8 (UC-002/1a): an owner pastes the addresses of repositories that share a token; the answer says for each one where it
 * goes or why it is refused. They are fetched after it, so the list above is read again on request.
 */
function AttachListForm({ ws, onChanged }: { ws: string; onChanged(): void }) {
  const [text, setText] = useState("");
  const [parent, setParent] = useState("");
  const [token, setToken] = useState("");
  const [branch, setBranch] = useState("");
  const [folder, setFolder] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [results, setResults] = useState<Awaited<ReturnType<typeof api.attachSources>>["results"]>();
  const urls = text.split(/\s+/).filter(Boolean);

  async function attach(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    setResults(undefined);
    try {
      const r = await api.attachSources(ws, {
        parent: parent.trim(),
        urls,
        ...(token ? { token } : {}),
        ...(branch.trim() ? { branch: branch.trim() } : {}),
        ...(folder.trim() ? { folder: folder.trim() } : {}),
      });
      setResults(r.results);
      setToken("");
      onChanged();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="form-stack" aria-label="Attach a list of repositories" onSubmit={(e) => void attach(e)}>
      <h3>Attach a list of repositories</h3>
      <label className="field-col">
        Addresses, one per line (100 at most)
        <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder="https://git.example.com/acme/billing.git" required />
      </label>
      <label className="field-col">
        Parent folder
        <input value={parent} onChange={(e) => setParent(e.target.value)} placeholder="services (each is shown at services/its name)" />
      </label>
      <label className="field-col">
        Shared token
        <input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder="empty for public repositories" />
      </label>
      <label className="field-col">
        Branch of each
        <input value={branch} onChange={(e) => setBranch(e.target.value)} placeholder="each one's default branch" />
      </label>
      <label className="field-col">
        Docs folder in each
        <input value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="docs/ (optional: the whole repository)" />
      </label>
      <div><button className="btn primary" disabled={busy || !urls.length}>Attach the list</button></div>
      {error && <p className="error small" role="alert">{error}</p>}
      {results && (
        <div role="status">
          <ul aria-label="Results">
            {results.map((r, i) => (
              <li key={i}><code>{r.url}</code>: {r.error ? <span className="error">{r.error}</span> : <>being fetched, to be shown at {r.mount}</>}</li>
            ))}
          </ul>
          <button type="button" className="btn" onClick={onChanged}>Refresh the repositories</button>
        </div>
      )}
    </form>
  );
}

/**
 * H14.7 (UC-002/AC13): every repository of the workspace, a failing one marked in words and colour (API-SOURCE-LIST).
 * Details opens one in a folder; the root's is below the table. H14.8: owners remove one that was never attached, its
 * clone having failed (API-SOURCE-DELETE).
 */
function Repositories({ ws, sources, owner, editor, onChanged }: { ws: string; sources: api.GitSourceListed[]; owner: boolean; editor: boolean; onChanged(): void }) {
  const [error, setError] = useState<string>();
  const [openId, setOpenId] = useState<string>();
  const opened = sources.find((s) => s.id === openId && s.attachedAt);
  const remove = (id: string) => api.removeSource(ws, id).then(() => { setError(undefined); onChanged(); }, (e) => setError(messageOf(e)));
  return (
    <>
      {error && <p className="error small" role="alert">{error}</p>}
      <div className="table-wrap">
        <table aria-label="Repositories">
          <thead>
            <tr><th>Folder</th><th>Repository</th><th>Last pull</th><th>Last error</th><th>Details</th></tr>
          </thead>
          <tbody>
            {sources.map((s) => (
              <tr key={s.id}>
                <td>{s.mount || "the root"}</td>
                <td><code>{s.url}</code></td>
                <td>{when(s.lastPullAt)}</td>
                {s.lastError ? (
                  <td className="error">
                    <span className="pill bad-pill">Failing</span> {s.lastError}
                    {owner && !s.attachedAt && <> <button type="button" className="btn" aria-label={`Remove ${s.mount}`} onClick={() => void remove(s.id)}>Remove</button></>}
                  </td>
                ) : <td>none</td>}
                <td>
                  {s.mount && s.attachedAt && (
                    <button type="button" className="btn small" aria-label={`Details of ${s.mount}`} aria-expanded={s === opened} onClick={() => setOpenId(s === opened ? undefined : s.id)}>
                      {s === opened ? "Hide" : "Show"}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {opened && (
        <section className="sub-card" aria-label={`Repository at ${opened.mount}`}>
          <h3>At {opened.mount}</h3>
          <AttachedSource key={opened.id} ws={ws} source={opened} at={opened} owner={owner} editor={editor} onChanged={onChanged} />
        </section>
      )}
    </>
  );
}

export function SourcesScreen() {
  const { ws = "" } = useParams();
  const workspace = useWorkspace(ws);
  const collections = useLoad(() => api.listCollections(ws), [ws]);
  const git = useLoad(() => api.getSource(ws), [ws]);
  const sources = useLoad(() => api.listSources(ws), [ws]);
  const listed = sources.data?.sources ?? [];
  const [adding, setAdding] = useState(false);
  const rooted = Boolean(git.data?.source);
  const reloadGit = () => { git.reload(); sources.reload(); };
  const role = workspace.data?.role;
  const canEdit = atLeast(role, "editor");
  const isOwner = role === "owner";
  const shown = workspace.error ?? collections.error;
  return (
    <Screen id="SCR-MANAGE-SOURCES">
      <div className="head">
        <div>
          <h1>Sources</h1>
          <p className="muted">Where this workspace's docs come from.</p>
        </div>
      </div>
      {shown && <p className="error" role="alert">{shown}</p>}
      <div className="section-stack">
        <section className="section-card" aria-label="Git repository">
          <div className="section-card-head">
            <div>
              <h2>Git repository</h2>
              <p>Keep guides in sync with a Git repository via pull, push and webhooks.</p>
            </div>
            {listed.some((s) => s.attachedAt) && <span className="pill ok-pill">Connected</span>}
          </div>
          <div className="section-card-body">
            {sources.error && <p className="error small" role="alert">{sources.error}</p>}
            {sources.data && listed.length === 0 && <p className="muted">No git repository is attached to this workspace.</p>}
            {listed.length > 0 && <Repositories ws={ws} sources={listed} owner={isOwner} editor={canEdit} onChanged={sources.reload} />}
            {listed.some((s) => s.mount) && (git.data?.source || isOwner) && <h3>At the root</h3>}
            {git.error && <p className="error small" role="alert">{git.error}</p>}
            {git.data?.source && <AttachedSource ws={ws} source={git.data.source} owner={isOwner} editor={canEdit} onChanged={reloadGit} />}
            {workspace.data && !isOwner && <p className="muted small">Read-only: only owners of this workspace manage its git repository.</p>}
            {isOwner && rooted && !adding && <div><button type="button" className="btn" onClick={() => setAdding(true)}>Attach a repository at a folder</button></div>}
            {isOwner && git.data && (!rooted || adding) && (
              <AttachForm ws={ws} rooted={rooted} rootKey={git.data.deployKey} onKey={git.reload} onAttached={() => { setAdding(false); reloadGit(); }} />
            )}
            {isOwner && <AttachListForm ws={ws} onChanged={sources.reload} />}
          </div>
        </section>
        <section className="section-card" aria-label="API sources">
          <div className="section-card-head">
            <div>
              <h2>API sources</h2>
              <p>Collections whose OpenAPI documents build the API Reference.</p>
            </div>
            {!!collections.data?.length && <span className="pill">{collections.data.length}</span>}
          </div>
          <div className="section-card-body">
            {collections.data?.length === 0 && (
              <div className="empty-state">
                <p className="muted">No API sources yet.</p>
              </div>
            )}
            {!!collections.data?.length && (
              <ul className="api-source-list">
                {collections.data.map((c) => (
                  <li key={c.name} className="api-source-row">
                    <span className="api-source-name">
                      <CodeIcon />
                      {canEdit
                        ? <Link to={`/w/${api.enc(ws)}/c/${api.enc(c.name)}/openapi`} title="Import or re-sync its OpenAPI document">{c.name}</Link>
                        : c.name}
                    </span>
                    {canEdit && <span className="muted small">Import OpenAPI</span>}
                  </li>
                ))}
              </ul>
            )}
            {canEdit && <ApiSourceForm ws={ws} onCreated={collections.reload} />}
          </div>
        </section>
      </div>
    </Screen>
  );
}
