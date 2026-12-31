// SCR-ACCOUNT-TOKENS — the signed-in user's API tokens for the CLI and CI: create one (its value shown once, with
// Copy), see them with their last use, and revoke one (API-TOKEN-LIST, API-TOKEN-CREATE, API-TOKEN-DELETE,
// API-WORKSPACE-LIST; US-H3.4). The top bar links it for every signed-in user. H13.3: a shared-only token (`reader`) for
// an AI tool, the one kind a group reader can make; a new token comes with the MCP address and a setup to copy.
import { useState, type FormEvent } from "react";
import * as api from "../api";
import { CopyIcon, KeyIcon } from "../Icon";
import { Layout } from "../Layout";
import { Screen } from "../Screen";
import { ago, atLeast, messageOf, useLoad } from "../util";

const kindOf = (role: api.Access) => (role === "reader" ? "Shared docs only" : role);

/** The `mcpServers` entry that Cursor (mcp.json) and Claude Code (.mcp.json) read, for API-MCP-ENDPOINT. */
const setupOf = (address: string, token: string) =>
  JSON.stringify({ mcpServers: { beepost: { type: "http", url: address, headers: { Authorization: `Bearer ${token}` } } } }, null, 2);

export function AccountTokens() {
  const tokens = useLoad(() => api.listTokens(), []);
  const workspaces = useLoad(() => api.listWorkspaces(), []);
  const [name, setName] = useState("");
  const [workspace, setWorkspace] = useState("");
  const [role, setRole] = useState<api.Access>("viewer");
  const [created, setCreated] = useState<{ name: string; token: string }>();
  const [copied, setCopied] = useState<"token" | "setup">();
  const [error, setError] = useState<string>();
  const address = `${window.location.origin}/mcp`;
  const mine = (workspaces.data ?? []).filter((w) => w.role);
  const top = mine.find((w) => w.name === workspace)?.role;
  // A token can't have more than the caller's role in its workspace (the hub checks it again); a group reader has none
  // there, so only the shared-only kind is left (UC-001/AC10).
  const roles: api.Access[] = top ? [...api.ROLES.filter((r) => atLeast(top, r)), "reader"] : ["viewer"];
  const picked = roles.includes(role) ? role : roles[0]!;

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
      setCopied(undefined);
      setName("");
    });
  }

  function revoke(t: api.TokenInfo) {
    if (!window.confirm(`Revoke the token ${t.name}? Scripts and CI that use it stop working at once.`)) return;
    void act(() => api.deleteToken(t.id));
  }

  async function copy(what: "token" | "setup") {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(what === "token" ? created.token : setupOf(address, created.token));
      setCopied(what);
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
            <p className="muted">For the CLI, CI and AI tools: a token reaches one workspace, with a role no higher than yours there. A “Shared docs only” token reads just the docs shared with you.</p>
          </div>
        </div>
        {shown && <p className="error" role="alert">{shown}</p>}
        {created && (
          <div className="card token-reveal" role="status">
            <p><b>Your new token {created.name}.</b> Copy it now: it will not be shown again.</p>
            <p>To connect an AI tool over MCP, use the address <code>{address}</code> with this token, or copy the setup into the tool's MCP config file. The setup contains the token.</p>
            <div className="code-row">
              <code>{created.token}</code>
              <button type="button" className="btn small" aria-label="Copy token" onClick={() => void copy("token")}>
                <CopyIcon />{copied === "token" ? "Copied" : "Copy"}
              </button>
              <button type="button" className="btn small" aria-label="Copy setup" onClick={() => void copy("setup")}>
                <CopyIcon />{copied === "setup" ? "Copied" : "Copy setup"}
              </button>
              <button type="button" className="btn small ghost" onClick={() => setCreated(undefined)}>Done</button>
            </div>
          </div>
        )}
        <form className="toolbar" onSubmit={create}>
          <div className="inline" style={{ flex: 1 }}>
            <input aria-label="Token name" placeholder="name, e.g. ci" value={name} onChange={(e) => setName(e.target.value)} />
            <select aria-label="Workspace" value={workspace} onChange={(e) => setWorkspace(e.target.value)}>
              <option value="">Pick a workspace…</option>
              {mine.map((w) => <option key={w.name} value={w.name}>{`${w.name} (${w.role})`}</option>)}
            </select>
            <select aria-label="Role" value={picked} onChange={(e) => setRole(e.target.value as api.Access)} disabled={!workspace}>
              {roles.map((r) => <option key={r} value={r}>{kindOf(r)}</option>)}
            </select>
            <button className="btn primary" disabled={!workspace}>Create token</button>
          </div>
        </form>
        {tokens.data?.length === 0 && (
          <div className="empty-state">
            <KeyIcon className="icon empty-icon" />
            <p className="muted">No API tokens yet.</p>
          </div>
        )}
        {!!tokens.data?.length && (
          <div className="table-wrap">
            <table aria-label="API tokens">
              <thead>
                <tr><th>Name</th><th>Workspace</th><th>Role</th><th>Created</th><th>Last used</th><th /></tr>
              </thead>
              <tbody>
                {tokens.data.map((t) => (
                  <tr key={t.id}>
                    <td><b>{t.name}</b></td>
                    <td>{t.workspace}</td>
                    <td><span className={`pill role-${t.role}`}>{kindOf(t.role)}</span></td>
                    <td className="muted">{new Date(t.createdAt).toLocaleDateString()}</td>
                    <td className="muted">{t.lastUsedAt ? ago(t.lastUsedAt) : "never"}</td>
                    <td className="actions">
                      <button type="button" className="btn small danger" aria-label={`Revoke ${t.name}`} onClick={() => revoke(t)}>Revoke</button>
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
