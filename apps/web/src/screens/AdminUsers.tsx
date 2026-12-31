// SCR-ADMIN-USERS — the hub's local accounts; an org admin adds users, resets passwords, disables and enables them and
// makes them org admins (API-USER-LIST, API-USER-CREATE, API-USER-UPDATE; US-H1.6/AC8). Each row links to
// SCR-ADMIN-USER-DETAIL (US-H3.3/AC6).
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import * as api from "../api";
import { Layout } from "../Layout";
import { Screen } from "../Screen";
import { useSession } from "../session";
import { messageOf, useLoad } from "../util";

const EMPTY = { email: "", name: "", password: "", admin: false };

export function AdminUsers() {
  const { user } = useSession();
  const admin = !!user?.admin;
  const users = useLoad(() => (admin ? api.listUsers() : Promise.resolve([])), [admin]);
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();

  async function act(change: () => Promise<unknown>, message: string) {
    setError(undefined);
    setDone(undefined);
    try {
      await change();
      setDone(message);
    } catch (e) {
      setError(messageOf(e));
    }
    users.reload();
  }

  function create(e: FormEvent) {
    e.preventDefault();
    const email = form.email.trim();
    void act(async () => {
      await api.createUser({ email, password: form.password, name: form.name.trim() || undefined, admin: form.admin });
      setForm(EMPTY);
    }, `Added ${email}`);
  }

  function resetPassword(u: api.User) {
    const password = window.prompt(`New password for ${u.email}`);
    if (password) void act(() => api.updateUser(u.id, { password }), `New password set for ${u.email}`);
  }

  return (
    <Screen id="SCR-ADMIN-USERS">
      <Layout crumbs={[{ label: "Admin" }, { label: "Users" }]}>
        <div className="head">
          <div>
            <h1>Users</h1>
            <p className="muted">Local accounts of this hub.</p>
          </div>
        </div>
        {!admin ? (
          <p className="error" role="alert">Only an org admin manages users.</p>
        ) : (
          <>
            <form className="toolbar add-user" onSubmit={create}>
              <div className="inline" style={{ flex: 1 }}>
                <input type="email" aria-label="New user email" placeholder="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
                <input aria-label="New user name" placeholder="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                <input type="password" aria-label="New user password" placeholder="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />
                <label className="inline">
                  <input type="checkbox" checked={form.admin} onChange={(e) => setForm({ ...form, admin: e.target.checked })} /> Org admin
                </label>
                <button className="btn primary">+ Add user</button>
              </div>
            </form>
            {(error ?? users.error) && <p className="error" role="alert">{error ?? users.error}</p>}
            {done && <p className="ok-banner" role="status">{done}</p>}
            <div className="table-wrap">
              <table aria-label="Users">
                <thead>
                  <tr><th>Name</th><th>Email</th><th>Org admin</th><th>Status</th><th /></tr>
                </thead>
                <tbody>
                  {users.data?.map((u) => (
                    <tr key={u.id}>
                      <td>
                        <div className="member-cell">
                          <span className="avatar" aria-hidden="true">{(u.name || u.email).slice(0, 1).toUpperCase()}</span>
                          <span>
                            <Link to={`/admin/users/${api.enc(u.id)}`}><b>{u.name || u.email}</b></Link>
                            {u.id === user?.id && <span className="muted"> · you</span>}
                          </span>
                        </div>
                      </td>
                      <td className="muted">{u.email}</td>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Org admin: ${u.email}`}
                          checked={u.admin}
                          onChange={(e) => {
                            const on = e.target.checked;
                            void act(() => api.updateUser(u.id, { admin: on }), `${u.email} ${on ? "is" : "is no longer"} an org admin`);
                          }}
                        />
                      </td>
                      <td><span className={`pill ${u.disabled ? "bad-pill" : "ok-pill"}`}>{u.disabled ? "disabled" : "active"}</span></td>
                      <td className="actions">
                        <button type="button" className="btn small" onClick={() => resetPassword(u)}>Reset password</button>
                        <button
                          type="button"
                          className={`btn small${u.disabled ? "" : " danger"}`}
                          onClick={() => void act(() => api.updateUser(u.id, { disabled: !u.disabled }), `${u.email} ${u.disabled ? "enabled" : "disabled"}`)}
                        >
                          {u.disabled ? "Enable" : "Disable"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Layout>
    </Screen>
  );
}
