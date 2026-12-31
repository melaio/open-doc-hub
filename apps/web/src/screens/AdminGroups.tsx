// SCR-ADMIN-GROUPS — org-wide user groups (US-H5.1/AC6): an org admin lists them with their member counts, creates,
// renames and deletes them (type the name to confirm), and adds or removes members by email (API-GROUP-LIST,
// API-GROUP-CREATE, API-GROUP-GET, API-GROUP-UPDATE, API-GROUP-DELETE, API-GROUP-MEMBER-SET, API-GROUP-MEMBER-REMOVE).
import { useEffect, useState, type FormEvent } from "react";
import * as api from "../api";
import { UsersIcon } from "../Icon";
import { Layout } from "../Layout";
import { Screen } from "../Screen";
import { useSession } from "../session";
import { messageOf, useLoad } from "../util";

const membersLabel = (n: number) => `${n} member${n === 1 ? "" : "s"}`;

export function AdminGroups() {
  const { user } = useSession();
  const admin = !!user?.admin;
  const groups = useLoad(() => (admin ? api.listGroups() : Promise.resolve([])), [admin]);
  const [selected, setSelected] = useState<string>();
  const group = useLoad<api.Group | undefined>(() => (admin && selected ? api.getGroup(selected) : Promise.resolve(undefined)), [admin, selected]);
  const g = group.data?.id === selected ? group.data : undefined;
  const [newName, setNewName] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  const current = g?.name;

  useEffect(() => {
    setName(current ?? "");
    setConfirm("");
  }, [current]);

  async function act(change: () => Promise<unknown>, message: string) {
    setError(undefined);
    setDone(undefined);
    try {
      await change();
      setDone(message);
    } catch (e) {
      setError(messageOf(e));
    }
    groups.reload();
    group.reload();
  }

  function create(e: FormEvent) {
    e.preventDefault();
    const next = newName.trim();
    void act(async () => {
      const made = await api.createGroup(next);
      setNewName("");
      setSelected(made.id);
    }, `Created group ${next}`);
  }

  function rename(e: FormEvent) {
    e.preventDefault();
    if (!g) return;
    const next = name.trim();
    void act(() => api.renameGroup(g.id, next), `Renamed to ${next}`);
  }

  function addMember(e: FormEvent) {
    e.preventDefault();
    if (!g) return;
    const who = email.trim().toLowerCase();
    void act(async () => {
      await api.addGroupMember(g.id, who);
      setEmail("");
    }, `Added ${who} to ${g.name}`);
  }

  function remove(e: FormEvent) {
    e.preventDefault();
    if (!g) return;
    void act(async () => {
      await api.deleteGroup(g.id);
      setSelected(undefined);
    }, `Deleted group ${g.name}`);
  }

  const shown = error ?? groups.error ?? group.error;
  return (
    <Screen id="SCR-ADMIN-GROUPS">
      <Layout crumbs={[{ label: "Admin" }, { label: "Groups" }]}>
        <div className="head">
          <div>
            <h1>Groups</h1>
            <p className="muted">Named groups of hub users. Docs can be shared with a group; a group gives read access only.</p>
          </div>
        </div>
        {!admin ? (
          <p className="error" role="alert">Only an org admin manages groups.</p>
        ) : (
          <>
            <form className="toolbar" onSubmit={create}>
              <div className="inline" style={{ flex: 1 }}>
                <input aria-label="New group name" placeholder="group name" maxLength={60} value={newName} onChange={(e) => setNewName(e.target.value)} required style={{ minWidth: 220 }} />
                <button className="btn primary" disabled={!newName.trim()}>+ Create group</button>
              </div>
            </form>
            {shown && <p className="error" role="alert">{shown}</p>}
            {done && <p className="ok-banner" role="status">{done}</p>}
            {groups.data?.length === 0 && (
              <div className="empty-state">
                <UsersIcon className="icon empty-icon" />
                <p className="muted">No group yet.</p>
              </div>
            )}
            {!!groups.data?.length && (
              <div className="group-layout">
                <div className="table-wrap">
                  <table aria-label="Groups">
                    <thead>
                      <tr><th>Group</th><th>Members</th></tr>
                    </thead>
                    <tbody>
                      {groups.data.map((x) => (
                        <tr key={x.id} aria-selected={x.id === selected} className={x.id === selected ? "group-row-active" : undefined}>
                          <td><button type="button" className="btn ghost small" onClick={() => setSelected(x.id)}>{x.name}</button></td>
                          <td className="muted small">{membersLabel(x.members ?? 0)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!g ? (
                  <div className="empty-state">
                    <UsersIcon className="icon empty-icon" />
                    <p className="muted">Select a group to manage its name and members.</p>
                  </div>
                ) : (
                  <section className="section-stack" aria-label={`Group ${g.name}`}>
                    <div className="section-card">
                      <div className="section-card-head">
                        <div>
                          <h2>{g.name}</h2>
                          <p>Rename this group.</p>
                        </div>
                      </div>
                      <div className="section-card-body">
                        <form className="inline" onSubmit={rename}>
                          <input aria-label="Group name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} required />
                          <button className="btn" disabled={!name.trim() || name.trim() === g.name}>Rename</button>
                        </form>
                      </div>
                    </div>
                    <div className="section-card">
                      <div className="section-card-head">
                        <div>
                          <h3>Members</h3>
                        </div>
                        <span className="pill">{g.members.length}</span>
                      </div>
                      <div className="section-card-body">
                        <form className="inline" onSubmit={addMember}>
                          <input type="email" aria-label="Member email" placeholder="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
                          <button className="btn" disabled={!email.trim()}>+ Add member</button>
                        </form>
                        {g.members.length === 0 && (
                          <div className="empty-state">
                            <p className="muted">No member yet.</p>
                          </div>
                        )}
                        {g.members.length > 0 && (
                          <div className="table-wrap">
                            <table aria-label="Members">
                              <thead>
                                <tr><th>Name</th><th>Email</th><th /></tr>
                              </thead>
                              <tbody>
                                {g.members.map((m) => (
                                  <tr key={m.id}>
                                    <td>{m.name}{m.disabled && <> <span className="pill bad-pill">disabled</span></>}</td>
                                    <td className="muted">{m.email}</td>
                                    <td className="actions">
                                      <button
                                        type="button"
                                        className="btn small danger"
                                        aria-label={`Remove ${m.email}`}
                                        onClick={() => void act(() => api.removeGroupMember(g.id, m.email), `Removed ${m.email} from ${g.name}`)}
                                      >
                                        Remove
                                      </button>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="section-card danger-card">
                      <div className="section-card-head">
                        <div>
                          <h3>Delete group</h3>
                          <p>Docs shared only with this group go back to workspace members.</p>
                        </div>
                      </div>
                      <div className="section-card-body">
                        <form className="inline" onSubmit={remove}>
                          <input aria-label="Type the group name to confirm" placeholder={g.name} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
                          <button className="btn danger" disabled={confirm.trim() !== g.name}>Delete group</button>
                        </form>
                      </div>
                    </div>
                  </section>
                )}
              </div>
            )}
          </>
        )}
      </Layout>
    </Screen>
  );
}
