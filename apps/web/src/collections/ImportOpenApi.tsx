// SCR-COLLECTION-IMPORT-OPENAPI — import an OpenAPI 3.0 / 3.1 or Swagger 2.0 document (JSON or YAML) into a collection
// from a URL the hub fetches, an uploaded file or pasted text (US-H2.2/AC1); preview each operation as new, changed,
// removed or unchanged (API-OPENAPI-PREVIEW, AC2), tick the removed ones to delete, then apply (API-OPENAPI-APPLY, AC3-AC5).
import { useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import * as api from "../api";
import { Layout } from "../Layout";
import { Screen } from "../Screen";
import { ago, atLeast, messageOf, useLoad, useWorkspace } from "../util";
import { WorkspaceNav } from "../WorkspaceNav";
import { applyOpenApi, previewOpenApi, type OpenApiApplied, type OpenApiPreview, type OpenApiSource, type OpState } from "./api";

type From = "url" | "file" | "text";
const FROM: { id: From; label: string }[] = [
  { id: "url", label: "From a URL" },
  { id: "file", label: "Upload a file" },
  { id: "text", label: "Paste text" },
];
const LABEL: Record<OpState, string> = { new: "New", changed: "Changed", removed: "Removed", unchanged: "Unchanged" };
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const readText = (file: File) => new Promise<string>((ok, no) => {
  const reader = new FileReader();
  reader.onload = () => ok(String(reader.result ?? ""));
  reader.onerror = () => no(reader.error ?? new Error(`could not read ${file.name}`));
  reader.readAsText(file);
});

export function ImportOpenApi() {
  const { ws = "", col = "" } = useParams();
  const workspace = useWorkspace(ws);
  const collections = useLoad(() => api.listCollections(ws), [ws]);
  const role = workspace.data?.role;
  const canEdit = atLeast(role, "editor");
  const [from, setFrom] = useState<From>("url");
  const [url, setUrl] = useState("");
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [source, setSource] = useState<OpenApiSource | null>(null);
  const [preview, setPreview] = useState<OpenApiPreview | null>(null);
  const [remove, setRemove] = useState<Set<string>>(new Set());
  const [category, setCategory] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<OpenApiApplied | null>(null);
  const base = `/w/${api.enc(ws)}/c/${api.enc(col)}`;

  async function sourceOf(): Promise<OpenApiSource> {
    if (from === "url") return { url: url.trim() };
    if (from === "file") {
      if (!file) throw new Error("Pick an OpenAPI file first.");
      return { text: await readText(file) };
    }
    return { text };
  }

  async function onPreview(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setDone(null);
    setPreview(null);
    try {
      const s = await sourceOf();
      const p = await previewOpenApi(ws, col, s);
      setSource(s);
      setPreview(p);
      setRemove(new Set());
      setCategory(p.synced?.category ?? "");
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function onApply() {
    if (!source) return;
    setBusy(true);
    setError("");
    try {
      // US-H2.3/AC1: the category is sent only when changed, so a re-import keeps the collection's own.
      const typed = category.trim();
      const changed = typed !== (preview?.synced?.category ?? "") ? typed : undefined;
      setDone(await applyOpenApi(ws, col, source, [...remove], changed));
      setPreview(null);
      setSource(null);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  function tick(key: string, on: boolean) {
    const next = new Set(remove);
    if (on) next.add(key);
    else next.delete(key);
    setRemove(next);
  }

  const c = preview?.counts;
  return (
    <Screen id="SCR-COLLECTION-IMPORT-OPENAPI">
      <Layout
        crumbs={[{ label: ws, to: `/w/${api.enc(ws)}/guides` }, { label: "Manage", to: `/w/${api.enc(ws)}/members` }, { label: col }, { label: "Import OpenAPI" }]}
        role={role}
        side={<WorkspaceNav ws={ws} collections={collections.data ?? []} canEdit={canEdit} onCreated={collections.reload} />}
      >
        <div className="head">
          <div>
            <h1>Import OpenAPI into {col}</h1>
            <p className="muted">OpenAPI 3.0, 3.1 or Swagger 2.0, as JSON or YAML. Importing it again updates the requests and keeps the docs and tests you wrote.</p>
          </div>
        </div>
        {workspace.error && <p className="error" role="alert">{workspace.error}</p>}
        {workspace.data && !canEdit && (
          <div className="empty-state" role="note">
            <p className="muted">Only the workspace's editors and owners can import an OpenAPI document.</p>
          </div>
        )}
        <div className="section-stack">
          {canEdit && (
            <section className="section-card">
              <div className="section-card-head">
                <div>
                  <h2>OpenAPI document</h2>
                  <p>Fetch from a URL, upload a file or paste YAML/JSON directly.</p>
                </div>
              </div>
              <div className="section-card-body">
                <form className="form-stack" aria-label="OpenAPI document" onSubmit={(e) => void onPreview(e)}>
                  <div role="radiogroup" aria-label="Source" className="radio-cards">
                    {FROM.map((f) => (
                      <label key={f.id} className="radio-card">
                        <input type="radio" name="from" value={f.id} checked={from === f.id} onChange={() => setFrom(f.id)} />
                        <span>{f.label}</span>
                      </label>
                    ))}
                  </div>
                  {from === "url" && (
                    <input type="url" aria-label="Document URL" placeholder="https://api.example.com/openapi.yaml" value={url} onChange={(e) => setUrl(e.target.value)} />
                  )}
                  {from === "file" && (
                    <input type="file" aria-label="OpenAPI file" accept=".yaml,.yml,.json,application/json,application/yaml" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                  )}
                  {from === "text" && (
                    <textarea aria-label="OpenAPI text" rows={12} placeholder="openapi: 3.1.0" value={text} onChange={(e) => setText(e.target.value)} />
                  )}
                  <div className="inline">
                    <button type="submit" className="btn primary" disabled={busy}>Preview</button>
                  </div>
                </form>
              </div>
            </section>
          )}
          {error && <p className="error" role="alert">{error}</p>}
          {preview && c && (
            <section className="section-card" aria-label="Preview">
              <div className="section-card-head">
                <div>
                  <h2>{preview.api.title} <span className="pill mono">{preview.api.version}</span></h2>
                  <p>{`${preview.api.spec} · ${count(preview.api.operations, "operation")} · ${count(preview.api.servers, "server")}`}</p>
                </div>
                <span className="pill">{`${c.new} new · ${c.changed} changed · ${c.removed} removed · ${c.unchanged} unchanged`}</span>
              </div>
              <div className="section-card-body">
                {preview.synced && (
                  <p className="muted small">Last synced {ago(preview.synced.syncedAt)} from {preview.synced.source ?? "an uploaded or pasted document"}.</p>
                )}
                <div className="table-wrap">
                  <table aria-label="Operations">
                    <thead>
                      <tr><th>Change</th><th>Method</th><th>Path</th><th>Name</th><th>Folder</th><th>Delete</th></tr>
                    </thead>
                    <tbody>
                      {preview.operations.map((o) => (
                        <tr key={o.key}>
                          <td>
                            <span className={`pill op-${o.state}`}>{LABEL[o.state]}</span>
                            {o.state === "removed" && <span className="muted small"> not in the API</span>}
                          </td>
                          <td><span className="pill mono">{o.method}</span></td>
                          <td><code>{o.path}</code></td>
                          <td>{o.name}</td>
                          <td className="muted">{o.folder}</td>
                          <td>
                            {o.state === "removed" && (
                              <input type="checkbox" aria-label={`Delete ${o.name}`} checked={remove.has(o.key)} onChange={(e) => tick(o.key, e.target.checked)} />
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="muted small">Nothing is written until you apply. A removed operation is deleted only when ticked; otherwise its notebook is kept and marked “not in the API”.</p>
                <div className="toolbar" style={{ marginBottom: 0 }}>
                  <label className="inline">
                    Category{" "}
                    <input aria-label="Category" maxLength={64} placeholder="e.g. Payments/Cards" value={category} onChange={(e) => setCategory(e.target.value)} />
                    <span className="muted small">Where the API Reference lists this API; empty: none.</span>
                  </label>
                  <button type="button" className="btn primary" disabled={busy} onClick={() => void onApply()}>Apply</button>
                </div>
              </div>
            </section>
          )}
          {done && (
            <p role="status" className="ok-banner">
              {`Imported: ${done.created} new, ${done.updated} updated, ${done.deleted} deleted, ${done.kept} kept as not in the API, ${done.unchanged} unchanged.`}{" "}
              <Link to={`${base}/api`}>Open its API Reference</Link>
            </p>
          )}
        </div>
      </Layout>
    </Screen>
  );
}
