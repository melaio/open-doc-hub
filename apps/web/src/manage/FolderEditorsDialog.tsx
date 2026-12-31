// SCR-FOLDER-EDITORS-DIALOG — which groups may edit a guide folder (UC-004/AC11): its own groups, or no limit of its own,
// so the folder above counts. The line on top says who edits it now and where that comes from. For owners, from a folder's
// ⋯ menu on SCR-MANAGE-CONTENT. Calls: API-FOLDER-EDITORS-GET, API-FOLDER-EDITORS-SET, API-GROUP-LIST.
import { useEffect, useState, type FormEvent } from "react";
import { listGroups, type GroupListed } from "../api";
import { getFolderEditors, setFolderEditors } from "../portal/api";
import { Screen } from "../Screen";
import { messageOf, useLoad } from "../util";

/** Who edits a folder limited to `groups`: "Billing team and owners"; "owners" when no group is left. */
export const editorsText = (groups: GroupListed[]): string => [groups.map((g) => g.name).join(", "), "owners"].filter(Boolean).join(" and ");

export function FolderEditorsDialog({ ws, folder, title, onClose, onSaved }: {
  ws: string;
  folder: string;
  title: string;
  onClose(): void;
  onSaved(): void;
}) {
  const view = useLoad(() => getFolderEditors(ws, folder), [ws, folder]);
  const groups = useLoad(() => listGroups(), []);
  const [limited, setLimited] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const v = view.data;

  useEffect(() => {
    if (!v) return;
    // A limit whose groups were all deleted is still one: owners only (UC-004/E3).
    setLimited(v.own !== null);
    setPicked(v.own?.map((g) => g.id) ?? []);
  }, [v]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await setFolderEditors(ws, folder, limited ? picked : null);
      onSaved();
      onClose();
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  }

  return (
    <div className="search-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <Screen id="SCR-FOLDER-EDITORS-DIALOG">
        <form className="audience-dialog" role="dialog" aria-modal="true" aria-label={`Who can edit ${title}`} onSubmit={(e) => void save(e)}>
          <h2>Who can edit {title}</h2>
          {view.error && <p className="error" role="alert">{view.error}</p>}
          {!v && !view.error && <p className="loading">Loading…</p>}
          {v && (
            <>
              <p className="muted" role="status">
                Now: <b>{v.effective ? editorsText(v.effective) : "every editor"}</b>
                {v.own ? " — set here" : v.from ? ` — from the folder ${v.from}` : " — no limit"}
              </p>
              <fieldset disabled={busy}>
                <legend>Editors</legend>
                <label className="choice">
                  <input type="radio" name="editors" checked={!limited} onChange={() => setLimited(false)} /> Same as the folder above, or every editor when none is limited
                </label>
                <label className="choice">
                  <input type="radio" name="editors" checked={limited} onChange={() => setLimited(true)} /> Owners, and editors in these groups
                </label>
                {limited && (
                  <div className="audience-groups" role="group" aria-label="Groups">
                    {groups.data?.map((g) => (
                      <label key={g.id} className="choice">
                        <input
                          type="checkbox"
                          checked={picked.includes(g.id)}
                          onChange={(e) => { const on = e.target.checked; setPicked((p) => (on ? [...p, g.id] : p.filter((x) => x !== g.id))); }}
                        /> {g.name}
                      </label>
                    ))}
                    {groups.data?.length === 0 && <p className="muted small">No group yet: an org admin creates them in Admin · Groups.</p>}
                    {groups.error && <p className="error small" role="alert">{groups.error}</p>}
                  </div>
                )}
              </fieldset>
              <p className="muted small">A group only narrows who edits: its viewers still can't.</p>
            </>
          )}
          {error && <p className="error" role="alert">{error}</p>}
          <div className="inline actions">
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button className="btn primary" disabled={!v || busy || (limited && !picked.length)}>Save</button>
          </div>
        </form>
      </Screen>
    </div>
  );
}
