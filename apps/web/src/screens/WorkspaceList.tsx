// SCR-WORKSPACE-LIST — the workspaces the user belongs to, with their role in each (API-WORKSPACE-LIST; US-H1.6/AC1).
// Each opens on its docs; a member of a single workspace goes straight there (an admin stays, to create workspaces).
// A member also gets a link to SCR-MANAGE-SHELL (US-H7.1/AC5), an owner one to SCR-WORKSPACE-SETTINGS (US-H3.1/AC5).
import { useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router-dom";
import * as api from "../api";
import { GridIcon, PlusIcon } from "../Icon";
import { Layout } from "../Layout";
import { Screen } from "../Screen";
import { useSession } from "../session";
import { atLeast, messageOf, useLoad } from "../util";

const docsOf = (ws: string): string => `/w/${api.enc(ws)}/guides`;

export function WorkspaceList() {
  const { user } = useSession();
  const workspaces = useLoad(api.listWorkspaces, []);
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();

  const only = workspaces.data?.length === 1 ? workspaces.data[0] : undefined;
  if (only && !user?.admin) return <Navigate to={docsOf(only.name)} replace />;

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    try {
      await api.createWorkspace(name.trim());
      setName("");
      workspaces.reload();
    } catch (err) {
      setError(messageOf(err));
    }
  }

  const shown = error ?? workspaces.error;
  return (
    <Screen id="SCR-WORKSPACE-LIST">
      <Layout crumbs={[{ label: "Workspaces" }]}>
        <div className="head">
          <div>
            <h1>Workspaces</h1>
            <p className="muted">Only the workspaces you belong to.</p>
          </div>
          <form className="inline" onSubmit={create}>
            <input aria-label="New workspace name" placeholder="new-workspace" value={name} onChange={(e) => setName(e.target.value)} />
            <button className="btn primary" disabled={!name.trim()}><PlusIcon />New workspace</button>
          </form>
        </div>
        {shown && <p className="error" role="alert">{shown}</p>}
        {workspaces.data?.length === 0 && (
          <div className="empty-state">
            <GridIcon className="icon empty-icon" />
            <p className="muted">You don't belong to any workspace yet: ask an owner to add you, or create one.</p>
          </div>
        )}
        {!!workspaces.data?.length && <ul className="cards" aria-label="Workspaces">
          {workspaces.data?.map((w) => (
            <li key={w.name} className="card ws-card">
              <div className="ws-top">
                <Link className="ws-name" to={docsOf(w.name)}>{w.name}</Link>
                {w.role && <span className={`pill role-${w.role}`}>{w.role}</span>}
              </div>
              <div className="ws-links">
                <Link to={docsOf(w.name)} aria-label={`Docs of ${w.name}`}>Docs</Link>
                {atLeast(w.role, "viewer") && (
                  <Link to={`/w/${api.enc(w.name)}/manage`} aria-label={`Manage ${w.name}`}>Manage</Link>
                )}
                {w.role === "owner" && (
                  <Link to={`/w/${api.enc(w.name)}/manage/settings`} aria-label={`Settings of ${w.name}`}>Settings</Link>
                )}
              </div>
            </li>
          ))}
        </ul>}
      </Layout>
    </Screen>
  );
}
