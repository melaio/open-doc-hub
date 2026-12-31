// SCR-WORKSPACE-MEMBERS — who can see, edit and own a workspace; its owners add members, change their role and remove
// them (API-MEMBER-LIST, API-MEMBER-SET, API-MEMBER-REMOVE; US-H1.6/AC8).
import { useState, type FormEvent } from "react";
import { useParams } from "react-router-dom";
import * as api from "../api";
import { Layout } from "../Layout";
import { Screen } from "../Screen";
import { useSession } from "../session";
import { messageOf, useLoad, useWorkspace } from "../util";

export function WorkspaceMembers() {
  const { ws = "" } = useParams();
  const { user } = useSession();
  const workspace = useWorkspace(ws);
  const members = useLoad(() => api.listMembers(ws), [ws]);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<api.Role>("viewer");
  const [error, setError] = useState<string>();
  const isOwner = workspace.data?.role === "owner";

  async function act(change: () => Promise<void>) {
    setError(undefined);
    try {
      await change();
    } catch (e) {
      setError(messageOf(e));
    }
    members.reload();
  }

  function add(e: FormEvent) {
    e.preventDefault();
    void act(async () => {
      await api.setMember(ws, email.trim(), role);
      setEmail("");
    });
  }

  const shown = error ?? workspace.error ?? members.error;
  return (
    <Screen id="SCR-WORKSPACE-MEMBERS">
      <Layout
        crumbs={[{ label: ws, to: `/w/${api.enc(ws)}/guides` }, { label: "Manage" }, { label: "Members" }]}
        role={workspace.data?.role}
      >
        <div className="head">
          <div>
            <h1>Members</h1>
            <p className="muted">Who can see, edit and own this workspace.</p>
          </div>
        </div>
        {isOwner && (
          <form className="toolbar add-member" onSubmit={add}>
            <div className="inline" style={{ flex: 1 }}>
              <input type="email" aria-label="Member email" placeholder="Add a user by email…" value={email} onChange={(e) => setEmail(e.target.value)} style={{ minWidth: 240, flex: "1 1 240px" }} />
              <select aria-label="New member role" value={role} onChange={(e) => setRole(e.target.value as api.Role)}>
                {api.ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
              <button className="btn primary" disabled={!email.trim()}>Add</button>
            </div>
          </form>
        )}
        {shown && <p className="error" role="alert">{shown}</p>}
        <div className="table-wrap">
          <table aria-label="Members">
            <thead>
              <tr><th>User</th><th>Role</th><th /></tr>
            </thead>
            <tbody>
              {members.data?.map((m) => (
                <tr key={m.email}>
                  <td>
                    <div className="member-cell">
                      <span className="avatar" aria-hidden="true">{(m.name || m.email).slice(0, 1).toUpperCase()}</span>
                      <div>
                        <b>{m.name || m.email}</b>
                        {m.email === user?.email && <span className="muted"> · you</span>}
                        <div className="muted small">{m.email}</div>
                      </div>
                    </div>
                  </td>
                  <td>
                    {isOwner ? (
                      <select aria-label={`Role of ${m.email}`} value={m.role} onChange={(e) => { const next = e.target.value as api.Role; void act(() => api.setMember(ws, m.email, next)); }}>
                        {api.ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
                      </select>
                    ) : (
                      <span className={`pill role-${m.role}`}>{m.role}</span>
                    )}
                  </td>
                  <td className="actions">
                    {isOwner && <button type="button" className="btn small danger" onClick={() => void act(() => api.removeMember(ws, m.email))}>Remove</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small foot-note">A workspace always keeps at least one owner.</p>
      </Layout>
    </Screen>
  );
}
