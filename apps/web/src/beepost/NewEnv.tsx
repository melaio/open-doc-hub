// The form that adds an environment to an API source, on SCR-BEEPOST-TOOL and SCR-WORKSPACE-ENV.
// Calls: API-NOTEBOOK-IMPORT.
import { useState, type FormEvent } from "react";
import { notebookOf, urlSlug } from "@beepost-hub/format";
import * as api from "../api";
import { messageOf } from "../util";

// API-NOTEBOOK-IMPORT — a new environment with no variables, as env/<name>.json; a file already there: ApiError 409
async function createEnv(ws: string, col: string, name: string): Promise<string> {
  const file = `env/${urlSlug(name) || "environment"}.json`;
  const notebook = notebookOf({ id: `repo:${file}`, kind: "env", name, data: { vars: [], profiles: [] } });
  const res = await api.send("POST", `${api.colUrl(ws, col)}/notebooks?file=${api.enc(file)}`, {
    body: JSON.stringify(notebook, null, 2) + "\n",
    headers: { "content-type": "application/json" },
  });
  return ((await res.json()) as { file: string }).file;
}

/** cols: the API sources it may go to; a picker shows when there are several. */
export function NewEnv({ ws, cols, onCreated }: { ws: string; cols: string[]; onCreated: (col: string, file: string) => void }) {
  const [name, setName] = useState("");
  const [picked, setPicked] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const col = cols.includes(picked) ? picked : cols[0];

  async function create(ev: FormEvent) {
    ev.preventDefault();
    const title = name.trim();
    if (!title || !col || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const file = await createEnv(ws, col, title);
      setName("");
      onCreated(col, file);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="inline" aria-label="New environment" onSubmit={(ev) => void create(ev)}>
      {cols.length > 1 && (
        <select aria-label="API source of the new environment" value={col} onChange={(e) => setPicked(e.target.value)}>
          {cols.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      )}
      <input aria-label="New environment name" placeholder="e.g. Staging" value={name} onChange={(e) => setName(e.target.value)} style={{ flex: "1 1 120px", minWidth: 0 }} />
      <button className="btn small" disabled={!name.trim() || !col || busy}>{busy ? "Adding…" : "Add environment"}</button>
      {error && <p className="error small" role="alert">{error}</p>}
    </form>
  );
}
