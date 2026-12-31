// SCR-WORKSPACE-TRASH — the deleted workspaces and API sources (collections) the caller may bring back: Restore (a taken
// name asks for another) and Delete forever (type the name) (API-TRASH-LIST, API-TRASH-RESTORE, API-TRASH-PURGE;
// US-H3.2/AC6). SCR-WORKSPACE-SETTINGS sends a deleted workspace here; the side bar links it. US-H4.6/AC5: also the
// deleted notebooks and guides of the workspaces the caller edits; only an owner gets their Delete forever.
import { useState } from "react";
import * as api from "../api";
import { TrashIcon } from "../Icon";
import { Layout } from "../Layout";
import { Screen } from "../Screen";
import { messageOf, useLoad } from "../util";

const KIND: Record<api.TrashItem["kind"], string> = { workspace: "workspace", collection: "API source", notebook: "notebook", guide: "guide" };
const isFile = (i: api.TrashItem) => i.kind === "notebook" || i.kind === "guide";

function labelOf(i: api.TrashItem): string {
  if (i.kind === "workspace") return i.name;
  if (i.kind === "notebook") return `${i.workspace} / ${i.collection ?? ""} / ${i.name}`;
  return i.kind === "guide" ? `${i.workspace} / guides / ${i.name}` : `${i.workspace} / ${i.name}`;
}

/** Another name to offer when the old one is taken: a notebook's still ends in .json. */
const otherName = (name: string) => name.replace(/(\.json)?$/, "-restored$1");
const day = (iso: string) => new Date(iso).toLocaleDateString();

export function WorkspaceTrash() {
  const items = useLoad(() => api.listTrash(), []);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();

  async function act(change: () => Promise<string | undefined>) {
    setError(undefined);
    setDone(undefined);
    try {
      setDone(await change());
    } catch (e) {
      setError(messageOf(e));
    }
    items.reload();
  }

  function restore(i: api.TrashItem) {
    void act(async () => {
      try {
        const back = await api.restoreTrash(i.id);
        return `Restored ${labelOf(back)}`;
      } catch (e) {
        // AC4: its name was taken meanwhile: ask for another one.
        if (!(e instanceof api.ApiError && e.status === 409)) throw e;
        const name = window.prompt(`${e.message}. Restore ${labelOf(i)} under the name:`, otherName(i.name));
        if (!name?.trim()) return undefined;
        const back = await api.restoreTrash(i.id, name.trim());
        return `Restored ${labelOf(back)}`;
      }
    });
  }

  function purge(i: api.TrashItem) {
    const lost = isFile(i) ? "It can't be brought back." : "Its notebooks, guides and secrets can't be brought back.";
    const typed = window.prompt(`Type ${i.name} to delete it forever. ${lost}`);
    if (typed !== i.name) return;
    void act(async () => {
      await api.purgeTrash(i.id);
      return `Deleted ${labelOf(i)} forever`;
    });
  }

  const shown = error ?? items.error;
  return (
    <Screen id="SCR-WORKSPACE-TRASH">
      <Layout crumbs={[{ label: "Trash" }]}>
        <div className="head">
          <div>
            <h1>Trash</h1>
            <p className="muted">Deleted workspaces and API sources you own, and deleted notebooks and guides of the workspaces you edit. Each one is deleted for good on its date.</p>
          </div>
        </div>
        {shown && <p className="error" role="alert">{shown}</p>}
        {done && <p className="ok-banner" role="status">{done}</p>}
        {items.data?.length === 0 && (
          <div className="empty-state">
            <TrashIcon className="icon empty-icon" />
            <p className="muted">The trash is empty.</p>
          </div>
        )}
        {!!items.data?.length && (
          <div className="table-wrap">
            <table aria-label="Trash">
              <thead>
                <tr><th>Name</th><th>Kind</th><th>Deleted</th><th>Deleted by</th><th>Deleted for good on</th><th /></tr>
              </thead>
              <tbody>
                {items.data.map((i) => (
                  <tr key={i.id}>
                    <td><b>{labelOf(i)}</b></td>
                    <td><span className="pill">{KIND[i.kind]}</span></td>
                    <td className="muted">{day(i.deletedAt)}</td>
                    <td>{i.deletedBy ? i.deletedBy.name || i.deletedBy.email : "—"}</td>
                    <td className="muted">{day(i.purgeAt)}</td>
                    <td className="actions">
                      <button type="button" className="btn small" aria-label={`Restore ${labelOf(i)}`} onClick={() => restore(i)}>Restore</button>
                      {i.canPurge !== false && (
                        <button type="button" className="btn small danger" aria-label={`Delete ${labelOf(i)} forever`} onClick={() => purge(i)}>Delete forever</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Layout>
    </Screen>
  );
}
