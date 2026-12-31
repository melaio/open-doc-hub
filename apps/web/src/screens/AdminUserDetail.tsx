// SCR-ADMIN-USER-DETAIL — one user for an org admin: their workspaces and roles, Edit email, the Org admin toggle, Reset
// password, Disable/Enable and Offboard (type the email to confirm) (API-USER-LIST, API-USER-WORKSPACES,
// API-USER-UPDATE, API-USER-OFFBOARD; US-H3.3/AC6). SCR-ADMIN-USERS links each row here.
import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import * as api from "../api";
import { Layout } from "../Layout";
import { Screen } from "../Screen";
import { useSession } from "../session";
import { messageOf, useLoad } from "../util";

const tokensLabel = (n: number) => `${n} API token${n === 1 ? "" : "s"}`;

export function AdminUserDetail() {
  const { id = "" } = useParams();
  const { user: me } = useSession();
  const admin = !!me?.admin;
  const users = useLoad(() => (admin ? api.listUsers() : Promise.resolve([])), [admin]);
  const access = useLoad<api.UserAccess | undefined>(() => (admin ? api.userAccess(id) : Promise.resolve(undefined)), [admin, id]);
  const u = users.data?.find((x) => x.id === id);
  const [email, setEmail] = useState("");
  const [confirm, setConfirm] = useState("");
  const [blocked, setBlocked] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  const current = u?.email;

  useEffect(() => {
    if (current) setEmail(current);
  }, [current]);

  async function act(change: () => Promise<unknown>, message: string) {
    setError(undefined);
    setDone(undefined);
    setBlocked([]);
    try {
      await change();
      setDone(message);
    } catch (e) {
      setError(messageOf(e));
      // AC4: the workspaces this user alone owns, to transfer first.
      const owned = e instanceof api.ApiError ? e.body.workspaces : undefined;
      if (Array.isArray(owned)) setBlocked(owned.filter((w): w is string => typeof w === "string"));
    }
    users.reload();
    access.reload();
  }

  function saveEmail(e: FormEvent) {
    e.preventDefault();
    if (!u) return;
    const next = email.trim();
    void act(() => api.updateUser(u.id, { email: next }), `Email changed to ${next.toLowerCase()}; the user is signed out`);
  }

  function resetPassword() {
    if (!u) return;
    const password = window.prompt(`New password for ${u.email}`);
    if (password) void act(() => api.updateUser(u.id, { password }), `New password set for ${u.email}`);
  }

  function offboard(e: FormEvent) {
    e.preventDefault();
    if (!u) return;
    void act(async () => {
      await api.offboardUser(u.id);
      setConfirm("");
    }, `${u.email} is offboarded`);
  }

  const shown = error ?? users.error ?? access.error;
  const label = u ? u.name || u.email : id;
  return (
    <Screen id="SCR-ADMIN-USER-DETAIL">
      <Layout crumbs={[{ label: "Admin" }, { label: "Users", to: "/admin/users" }, { label }]}>
        {!admin ? (
          <p className="error" role="alert">Only an org admin manages users.</p>
        ) : (
          <>
            <div className="head">
              <div>
                <h1>{label}</h1>
                {u && (
                  <p className="muted">
                    {u.email} <span className={`pill ${u.disabled ? "bad-pill" : "ok-pill"}`}>{u.disabled ? "disabled" : "active"}</span>
                  </p>
                )}
              </div>
            </div>
            {shown && <p className="error" role="alert">{shown}</p>}
            {blocked.length > 0 && (
              <div className="banner warn" role="note">
                <div>
                  <p style={{ margin: "0 0 6px", fontWeight: 500 }}>Transfer these workspaces to another owner first:</p>
                  <ul style={{ margin: 0, paddingLeft: 18 }}>
                    {blocked.map((w) => <li key={w}><Link to={`/w/${api.enc(w)}/settings`}>Transfer {w}</Link></li>)}
                  </ul>
                </div>
              </div>
            )}
            {done && <p className="ok-banner" role="status">{done}</p>}
            {users.data && !u && (
              <div className="empty-state">
                <p className="muted">No user {id}.</p>
              </div>
            )}
            {u && (
              <div className="section-stack">
                <section className="section-card" aria-label="Workspaces and roles">
                  <div className="section-card-head">
                    <div>
                      <h2>Workspaces</h2>
                      <p>Workspaces this account belongs to and its role in each.</p>
                    </div>
                    {access.data && <span className="pill">{tokensLabel(access.data.tokens)}</span>}
                  </div>
                  <div className="section-card-body">
                    {access.data?.workspaces.length === 0 && (
                      <div className="empty-state">
                        <p className="muted">Not a member of any workspace.</p>
                      </div>
                    )}
                    {!!access.data?.workspaces.length && (
                      <div className="table-wrap">
                        <table aria-label="Workspaces">
                          <thead>
                            <tr><th>Workspace</th><th>Role</th></tr>
                          </thead>
                          <tbody>
                            {access.data.workspaces.map((w) => (
                              <tr key={w.name}>
                                <td><Link to={`/w/${api.enc(w.name)}/members`}><b>{w.name}</b></Link></td>
                                <td><span className={`pill role-${w.role}`}>{w.role}</span></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </section>
                <section className="section-card" aria-label="Change email">
                  <div className="section-card-head">
                    <div>
                      <h2>Email</h2>
                      <p>A new email signs the user out; they sign in with the new one.</p>
                    </div>
                  </div>
                  <div className="section-card-body">
                    <form className="inline" onSubmit={saveEmail}>
                      <input type="email" aria-label="Email" value={email} onChange={(e) => setEmail(e.target.value)} required />
                      <button className="btn" disabled={!email.trim() || email.trim().toLowerCase() === u.email}>Save email</button>
                    </form>
                  </div>
                </section>
                <section className="section-card" aria-label="Access">
                  <div className="section-card-head">
                    <div>
                      <h2>Access</h2>
                      <p>Manage org admin privileges, password and account status.</p>
                    </div>
                  </div>
                  <div className="section-card-body">
                    <label className="inline">
                      <input
                        type="checkbox"
                        checked={u.admin}
                        onChange={(e) => {
                          const on = e.target.checked;
                          void act(() => api.updateUser(u.id, { admin: on }), `${u.email} ${on ? "is" : "is no longer"} an org admin`);
                        }}
                      /> Org admin
                    </label>
                    <div className="inline">
                      <button type="button" className="btn small" onClick={resetPassword}>Reset password</button>
                      <button
                        type="button"
                        className={`btn small${u.disabled ? "" : " danger"}`}
                        onClick={() => void act(() => api.updateUser(u.id, { disabled: !u.disabled }), `${u.email} ${u.disabled ? "enabled" : "disabled"}`)}
                      >
                        {u.disabled ? "Enable" : "Disable"}
                      </button>
                    </div>
                  </div>
                </section>
                <section className="section-card danger-card" aria-label="Offboard user">
                  <div className="section-card-head">
                    <div>
                      <h2>Offboard</h2>
                      <p>
                        Disables the account and removes its sessions, API tokens and workspace memberships in one step. Notebooks
                        they saved keep their name.
                      </p>
                    </div>
                  </div>
                  <div className="section-card-body">
                    <form className="inline" onSubmit={offboard}>
                      <input aria-label="Type the email to confirm" placeholder={u.email} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
                      <button className="btn danger" disabled={confirm.trim().toLowerCase() !== u.email}>Offboard</button>
                    </form>
                  </div>
                </section>
              </div>
            )}
          </>
        )}
      </Layout>
    </Screen>
  );
}
