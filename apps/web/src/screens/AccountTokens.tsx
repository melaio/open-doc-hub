// SCR-ACCOUNT-TOKENS — the signed-in user's API tokens for the CLI and CI: create one (its value shown once, with
// Copy), see them with their last use, and revoke one (API-TOKEN-LIST, API-TOKEN-CREATE, API-TOKEN-DELETE,
// API-WORKSPACE-LIST; US-H3.4). The top bar links it for every signed-in user.
import { useState, type FormEvent } from "react";
import * as api from "../api";
import { CopyIcon } from "../Icon";
import { Layout } from "../Layout";
import { Screen } from "../Screen";
import { ago, atLeast, messageOf, useLoad } from "../util";

export function AccountTokens() {
  const tokens = useLoad(() => api.listTokens(), []);
  const workspaces = useLoad(() => api.listWorkspaces(), []);
  const [name, setName] = useState("");
  const [workspace, setWorkspace] = useState("");
  const [role, setRole] = useState<api.Role>("viewer");
  const [created, setCreated] = useState<{ name: string; token: string }>();
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string>();
  // US-H5.3: tokens are for members; a workspace the caller only reads as a group reader is not offered.
  const mine = (workspaces.data ?? []).filter((w) => w.role && w.role !== "reader");
  const top = mine.find((w) => w.name === workspace)?.role;
  // A token can't have more than the caller's role in its workspace (the hub checks it again).
  const roles = api.ROLES.filter((r) => atLeast(top, r));
  const picked: api.Role = roles.includes(role) ? role : "viewer";

  async function act(change: () => Promise<void>) {
    setError(undefined);
    try {
      await change();
    } catch (e) {
      setError(messageOf(e));
    }
    tokens.reload();
  }

  function create(e: FormEvent) {
    e.preventDefault();
    void act(async () => {
      const out = await api.createToken({ name: name.trim() || undefined, workspace, role: picked });
      // AC2: kept in this screen's state only: a reload no longer shows it.
      setCreated({ name: out.name, token: out.token });
      setCopied(false);
      setName("");
    });
  }

  function revoke(t: api.TokenInfo) {
    if (!window.confirm(`Revoke the token ${t.name}? Scripts and CI that use it stop working at once.`)) return;
    void act(() => api.deleteToken(t.id));
  }

  async function copy() {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.token);
      setCopied(true);
    } catch (e) {
      setError(messageOf(e));
    }
  }

  const shown = error ?? tokens.error ?? workspaces.error;
  return (
    <Screen id="SCR-ACCOUNT-TOKENS">
      <Layout crumbs={[{ label: "Account" }, { label: "API tokens" }]}>
        <div className="head">
          <div>
            <h1>API tokens</h1>
            <p className="muted">For the CLI and CI: a token reaches one workspace, with a role no higher than yours there.</p>
          </div>
        </div>
        {shown && <p className="error" role="alert">{shown}</p>}
        {created && (
          <div className="card" role="status">
            <p><b>Your new token {created.name}.</b> Copy it now: it will not be shown again.</p>
            <p><code>{created.token}</code></p>
            <div className="actions">
              <button type="button" className="btn small" aria-label="Copy token" onClick={() => void copy()}>
                <CopyIcon />{copied ? "Copied" : "Copy"}
              </button>
              <button type="button" className="btn small ghost" onClick={() => setCreated(undefined)}>Done</button>
            </div>
          </div>
        )}
        <form className="inline" onSubmit={create}>
          <input aria-label="Token name" placeholder="name, e.g. ci" value={name} onChange={(e) => setName(e.target.value)} />
          <select aria-label="Workspace" value={workspace} onChange={(e) => setWorkspace(e.target.value)}>
            <option value="">Pick a workspace…</option>
            {mine.map((w) => <option key={w.name} value={w.name}>{`${w.name} (${w.role})`}</option>)}
          </select>
          <select aria-label="Role" value={picked} onChange={(e) => setRole(e.target.value as api.Role)} disabled={!workspace}>
            {(roles.length ? roles : (["viewer"] as api.Role[])).map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
          <button className="btn primary" disabled={!workspace}>Create token</button>
        </form>
        {tokens.data?.length === 0 && <p className="muted">No API tokens yet.</p>}
        {!!tokens.data?.length && (
          <table aria-label="API tokens">
            <thead>
              <tr><th>Name</th><th>Workspace</th><th>Role</th><th>Created</th><th>Last used</th><th /></tr>
            </thead>
            <tbody>
              {tokens.data.map((t) => (
                <tr key={t.id}>
                  <td>{t.name}</td>
                  <td>{t.workspace}</td>
                  <td><span className={`pill role-${t.role}`}>{t.role}</span></td>
                  <td>{new Date(t.createdAt).toLocaleDateString()}</td>
                  <td>{t.lastUsedAt ? ago(t.lastUsedAt) : "never"}</td>
                  <td className="actions">
                    <button type="button" className="btn small danger" aria-label={`Revoke ${t.name}`} onClick={() => revoke(t)}>Revoke</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Layout>
    </Screen>
  );
}
