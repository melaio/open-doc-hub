// SCR-BEEPOST-TOOL — Beepost on the web: a collection's request, flow and environment notebooks as Melaio's Beepost
// shows them, run on the hub (API-RUN-START) with one of the collection's environments and profiles. Run in Beepost
// (SCR-APIREF-ENDPOINT) opens it on an endpoint's request. Anyone in the workspace runs, a request with the changes made
// here too (unsaved); saving a request needs editor, setting up an environment (variables, profiles, secrets) the hub's
// HUB_ENV_SETUP_ROLE (API-HUB-CONFIG); the hub checks both again (auth/roles.ts, auth/envsetup.ts).
// US-H6.6: the notebook's doc cells, read-only, below it: comments are on them or on the whole notebook, in
// SCR-COMMENT-PANEL (which makes its own calls); the sidebar counts open threads.
// Calls: API-WORKSPACE-LIST, API-HUB-CONFIG, API-NOTEBOOK-LIST, API-NOTEBOOK-GET, API-NOTEBOOK-EXPORT,
// API-NOTEBOOK-SAVE, API-NOTEBOOK-IMPORT (a new environment), API-SECRET-LIST, API-RUN-START, API-COMMENT-COUNTS.
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, NavLink, useNavigate, useParams } from "react-router-dom";
import { editBeepostData, fileOfItem, itemIdOf, type KV, type NotebookFile } from "@beepost-hub/format";
import * as api from "../api";
import { Markdown } from "../Markdown";
import { beepostData, envOf, type EnvData } from "../model";
import { getHubConfig, type CommentTarget } from "../portal/api";
import { PageComments } from "../portal/comments/CommentPanel";
import { useCommentCounts } from "../portal/comments/useCommentCounts";
import { useThreadScroll } from "../portal/comments/useThreadScroll";
import { PortalShell } from "../portal/PortalShell";
import { CommentCount } from "../portal/SideTree";
import { Screen } from "../Screen";
import { atLeast, messageOf, useLoad, useWorkspace } from "../util";
import { Alerts } from "./melaio/host/Alerts";
import { useKeyBridge } from "./melaio/lib/hotkeys";
import { NewEnv } from "./NewEnv";
import { toolUrl } from "./url";
import { Toasts } from "./melaio/host/Toasts";
import { FlowPage } from "./melaio/screens/beequest/Flow";
import { RequestPage } from "./melaio/screens/beequest/Request";
import { useApp } from "./melaio/store/app";
import { connectHub, useBee } from "./melaio/store/beequest";
import "./beepost.css";
import "./melaio/styles/melaio.css";

/** The role that saves a request: API-NOTEBOOK-SAVE's. */
const SAVE_ROLE: api.Role = "editor";

const KIND_LABEL = { request: "Requests", flow: "Flows", env: "Environments" } as const;

const conflict = (e: unknown, what: string): string =>
  e instanceof api.ApiError && e.status === 409 ? `Someone saved this ${what} since you opened it: reload to see their change.` : messageOf(e);

type Loaded = { file: string; kind: string; name: string; version: string; notebook: NotebookFile };

export function BeepostTool() {
  const { ws = "", col = "", "*": file = "" } = useParams();
  const workspace = useWorkspace(ws);
  const role = workspace.data?.role;
  const notebooks = useLoad(() => api.listNotebooks(ws, col), [ws, col]);
  const list = notebooks.data ?? [];
  const envs = list.filter((n) => n.kind === "env");
  // The environment and profile in use are the Melaio store's, so its Send and Run use them.
  const envId = useBee((b) => b.envId);
  const env = (envId && fileOfItem(envId)) || "";
  const profile = useBee((b) => (b.envId ? b.profileOf[b.envId] : undefined)) ?? "";
  const setProfile = (p: string) => {
    if (envId) useBee.getState().setProfile(envId, p || undefined);
  };
  const envOk = envs.some((n) => n.file === env);
  const envNb = useLoad(() => (envOk ? api.getNotebook(ws, col, env) : Promise.resolve(undefined)), [ws, col, env, envOk]);
  const profiles = envNb.data ? envOf(beepostData(envNb.data.notebook)).profiles ?? [] : [];
  const nb = useLoad<Loaded | undefined>(() => (file ? api.getNotebook(ws, col, file) : Promise.resolve(undefined)), [ws, col, file]);
  const shown = file ? nb.data : undefined;
  const hub = useLoad(() => getHubConfig(), []);
  const envRole: api.Role = hub.data?.envSetupRole ?? "editor";
  const canSave = atLeast(role, SAVE_ROLE);
  const canSetupEnv = atLeast(role, envRole);
  const navigate = useNavigate();
  // ⌘S / Ctrl+S reach Melaio's pages as their "save" hotkey.
  useKeyBridge();

  // Melaio's store on this collection, once the role is known (what it may save).
  const loadedRole = !!workspace.data && !!hub.data;
  useEffect(() => {
    if (!loadedRole) return;
    connectHub({ ws, col, canSave, canSetupEnv, envRole }).catch((e: unknown) => useApp.getState().fail(e));
  }, [ws, col, loadedRole, canSave, canSetupEnv, envRole]);

  const itemId = useMemo(() => {
    try {
      return file ? itemIdOf(file) : undefined;
    } catch {
      return undefined;
    }
  }, [file]);
  const item = useBee((b) => (itemId ? b.items.find((i) => i.id === itemId) : undefined));
  useEffect(() => {
    useBee.getState().setCurrent(item?.kind === "request" ? item.id : undefined);
  }, [item?.id, item?.kind]);

  // Melaio opening another item (Used by, a step's request…) opens it here.
  useEffect(() => {
    useApp.setState({
      onGo: (v) => {
        const f = v.kind === "beepost" && typeof v.item === "string" ? fileOfItem(v.item) : undefined;
        if (f) navigate(toolUrl(ws, col, f));
        else useApp.getState().notify("That opens in Melaio, not on the hub");
      },
    });
    return () => useApp.setState({ onGo: undefined });
  }, [ws, col, navigate]);

  function pickEnv(next: string) {
    useBee.getState().setEnv(next ? itemIdOf(next) : undefined);
  }

  function saved() {
    nb.reload();
    notebooks.reload();
    if (file === env) envNb.reload();
    useBee.getState().load().catch((e: unknown) => useApp.getState().fail(e));
  }

  /** A new environment becomes the one in use and opens, ready for its variables. */
  function envCreated(next: string) {
    notebooks.reload();
    pickEnv(next);
    useBee.getState().load().catch((e: unknown) => useApp.getState().fail(e));
    navigate(toolUrl(ws, col, next));
  }

  // US-H6.6: the last notebook stays in `shown` until the next one comes; its docs and comments don't.
  const page = shown?.file === file ? shown : undefined;
  const docs = useMemo(() => (page?.notebook.cells ?? []).map((c) => (c.kind === "markdown" ? c.text ?? "" : undefined)), [page]);
  const docsBox = useRef<HTMLDetailsElement>(null);
  const target: CommentTarget = { kind: "notebook", collection: col, file };
  useThreadScroll(ws, target, docsBox, page);
  const counts = useCommentCounts(ws, { kind: "notebook", collection: col });

  return (
    <Screen id="SCR-BEEPOST-TOOL">
      <PortalShell ws={ws} tab="api" role={role} side={<Side ws={ws} col={col} list={list} counts={counts} error={notebooks.error} onNewEnv={canSetupEnv ? envCreated : undefined} />}>
        <article className="doc bp">
          <div className="bp-bar">
            <div className="eyebrow">Beepost · {col}</div>
            <label className="bp-env">
              Environment
              <select value={envOk ? env : ""} onChange={(e) => pickEnv(e.target.value)}>
                <option value="">No environment</option>
                {envs.map((n) => <option key={n.file} value={n.file}>{n.name}</option>)}
              </select>
            </label>
            {envOk && !!profiles.length && (
              <label className="bp-env">
                Profile
                <select value={profile} onChange={(e) => setProfile(e.target.value)}>
                  <option value="">Default</option>
                  {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
            )}
            {page && <PageComments ws={ws} target={target} role={role} article={docsBox} source={docs} />}
          </div>
          {nb.error && <p className="error" role="alert">{nb.error}</p>}
          {!file && <p className="muted">Pick a request, flow or environment on the left.</p>}
          {/* A request and a flow: Melaio's own pages, on the hub's store (./melaio/store/beequest). */}
          {item && (item.kind === "request" || item.kind === "flow") && (
            <div className="melaio-bee bp-melaio">
              {item.kind === "request" ? <RequestPage key={item.id} item={item} /> : <FlowPage key={item.id} item={item} />}
              <Alerts />
            </div>
          )}
          {file && !item && shown && shown.kind !== "env" && <p className="loading">Loading…</p>}
          {shown?.kind === "env" && <EnvView key={`${ws}/${col}/${shown.file}`} ws={ws} col={col} nb={shown} canEdit={canSetupEnv} need={envRole} onSaved={saved} />}
          {docs.some((d) => d?.trim()) && (
            <details className="bp-docs" ref={docsBox} open>
              <summary>Docs</summary>
              {docs.map((d, i) => d?.trim() && <div key={i} data-cell={i}><Markdown text={d} /></div>)}
            </details>
          )}
        </article>
        <Toasts />
      </PortalShell>
    </Screen>
  );
}

/** onNewEnv: given when the user may set environments up; called with the new one's file. */
function Side({ ws, col, list, counts, error, onNewEnv }: { ws: string; col: string; list: api.NotebookListed[]; counts: Record<string, number>; error?: string; onNewEnv?: (file: string) => void }) {
  return (
    <nav className="tree bp-side" aria-label="Notebooks">
      <Link to={`/w/${api.enc(ws)}/c/${api.enc(col)}/api`} className="muted small">← API Reference</Link>
      {error && <p className="error small" role="alert">{error}</p>}
      {(["request", "flow", "env"] as const).map((kind) => {
        const items = list.filter((n) => n.kind === kind);
        const adds = kind === "env" && onNewEnv;
        if (!items.length && !adds) return null;
        return (
          <section key={kind}>
            <h4>{KIND_LABEL[kind]}</h4>
            <ul>
              {items.map((n) => <li key={n.file}><NavLink to={toolUrl(ws, col, n.file)} end>{n.name}<CommentCount count={counts[n.file]} /></NavLink></li>)}
            </ul>
            {adds && <NewEnv key={`${ws}/${col}`} ws={ws} cols={[col]} onCreated={(_col, f) => adds(f)} />}
          </section>
        );
      })}
    </nav>
  );
}

/** A key/value list (params, headers, form fields, env variables); editable when onChange is given. */
function KvTable({ label, rows, onChange, secrets, isSet }: {
  label: string;
  rows: KV[];
  onChange?: (rows: KV[]) => void;
  /** env variables: a Secret column, and a secret's value never shown */
  secrets?: boolean;
  isSet?: (key: string) => boolean | undefined;
}) {
  const edit = !!onChange;
  const shown: KV[] = edit ? [...rows, { key: "", value: "" }] : rows;
  const put = (i: number, patch: Partial<KV>) => {
    const next = [...rows];
    if (i === rows.length) next.push({ key: "", value: "", ...patch });
    else next[i] = { ...next[i], ...patch };
    onChange?.(next);
  };
  const remove = (i: number) => onChange?.(rows.filter((_, j) => j !== i));
  if (!shown.length) return <p className="muted small">None.</p>;
  return (
    <table className="kv" aria-label={label}>
      <tbody>
        {shown.map((r, i) => {
          const last = edit && i === rows.length;
          const hidden = secrets && r.secret;
          return (
            <tr key={i} className={r.off ? "off" : undefined}>
              <td className="kv-on">
                {!last && <input type="checkbox" checked={!r.off} disabled={!edit} aria-label={`Use ${r.key}`} onChange={(e) => put(i, { off: e.target.checked ? undefined : true })} />}
              </td>
              <td><input value={r.key} readOnly={!edit} placeholder={last ? "Add a key" : ""} aria-label="Key" spellCheck={false} onChange={(e) => put(i, { key: e.target.value })} /></td>
              <td>
                {hidden ? (
                  <input type="password" value={r.value} readOnly={!edit} aria-label={`Value of ${r.key}`} autoComplete="new-password"
                    placeholder={isSet?.(r.key) ? "•••• set" + (edit ? " (type to replace)" : "") : "not set"} onChange={(e) => put(i, { value: e.target.value })} />
                ) : (
                  <input value={r.value} readOnly={!edit} placeholder={last ? "Value" : ""} aria-label={`Value of ${r.key}`} spellCheck={false} onChange={(e) => put(i, { value: e.target.value })} />
                )}
              </td>
              {secrets && (
                <td className="kv-secret">
                  {!last && (
                    <label className="small"><input type="checkbox" checked={!!r.secret} disabled={!edit} onChange={(e) => put(i, { secret: e.target.checked ? true : undefined })} /> secret</label>
                  )}
                </td>
              )}
              {edit && <td>{!last && <button type="button" className="btn ghost small" aria-label={`Remove ${r.key}`} onClick={() => remove(i)}>×</button>}</td>}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const newId = (): string => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function EnvView({ ws, col, nb, canEdit, need, onSaved }: { ws: string; col: string; nb: Loaded; canEdit: boolean; need: api.Role; onSaved: () => void }) {
  const saved = useMemo<EnvData>(() => envOf(beepostData(nb.notebook)), [nb.notebook]);
  const [draft, setDraft] = useState<EnvData>(saved);
  const [at, setAt] = useState("");
  const [newName, setNewName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  // Read again after each save, not only when the version changes: a new value for a variable that is already secret
  // goes to the hub's store and leaves the file, so its version, as it was.
  const secrets = useLoad(() => api.listSecrets(ws, col, nb.file), [ws, col, nb.file, nb.notebook]);
  useEffect(() => setDraft(saved), [saved]);
  const profiles = draft.profiles ?? [];
  const current = at ? profiles.find((p) => p.id === at) : undefined;
  const vars = current ? current.vars : draft.vars;
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const isSet = (key: string) => secrets.data?.find((s) => s.name === key && (s.profile ?? "") === (current?.id ?? ""))?.set;

  const setVars = (next: KV[]) =>
    setDraft((d) => (current ? { ...d, profiles: (d.profiles ?? []).map((p) => (p.id === current.id ? { ...p, vars: next } : p)) } : { ...d, vars: next }));

  function addProfile() {
    const name = newName.trim();
    if (!name) return;
    const id = newId();
    setDraft((d) => ({ ...d, profiles: [...(d.profiles ?? []), { id, name, vars: [] }] }));
    setAt(id);
    setNewName("");
  }

  function removeProfile(id: string) {
    setDraft((d) => ({ ...d, profiles: (d.profiles ?? []).filter((p) => p.id !== id) }));
    setAt("");
  }

  async function save() {
    setSaving(true);
    setError(undefined);
    try {
      const { text } = await api.getNotebookText(ws, col, nb.file);
      // A secret's typed value goes with the file; the hub moves it to its encrypted store on save (US-H1.4/AC2).
      const next = editBeepostData(text, (d) => ({ ...d, vars: draft.vars, ...(draft.profiles ? { profiles: draft.profiles } : {}) }));
      await api.saveNotebook(ws, col, nb.file, next, nb.version);
      onSaved();
    } catch (e) {
      setError(conflict(e, "environment"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-label="Environment">
      <div className="bp-head">
        <h1>{nb.name}</h1>
        {dirty && <span className="pill">unsaved</span>}
        {canEdit && <button type="button" className="btn primary" disabled={!dirty || saving} onClick={() => void save()}>{saving ? "Saving…" : "Save"}</button>}
        {canEdit && dirty && <button type="button" className="btn ghost" onClick={() => setDraft(saved)}>Reset</button>}
      </div>
      {!canEdit && <p className="muted small" role="note">Setting up an environment needs the {need} role: you see its variables, never a secret's value.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {secrets.error && <p className="error small" role="alert">{secrets.error}</p>}
      <div className="bp-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={!current} className={!current ? "on" : undefined} onClick={() => setAt("")}>Shared variables</button>
        {profiles.map((p) => (
          <button key={p.id} type="button" role="tab" aria-selected={current?.id === p.id} className={current?.id === p.id ? "on" : undefined} onClick={() => setAt(p.id)}>{p.name}</button>
        ))}
      </div>
      {canEdit && (
        <div className="bp-profile-add">
          <input placeholder="New profile name" aria-label="New profile name" value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") addProfile(); }} />
          <button type="button" className="btn small" disabled={!newName.trim()} onClick={addProfile}>Add profile</button>
          {current && <button type="button" className="btn small danger" onClick={() => removeProfile(current.id)}>Remove {current.name}</button>}
        </div>
      )}
      <KvTable label={current ? `Variables of ${current.name}` : "Shared variables"} rows={vars} onChange={canEdit ? setVars : undefined} secrets isSet={isSet} />
      {canEdit && <p className="muted small">A secret's value is stored encrypted on the hub when you save; leave it empty to keep the one already set.</p>}
    </section>
  );
}
