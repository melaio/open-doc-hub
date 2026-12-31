// SCR-ACCOUNT-FORGES — the signed-in user's GitHub and GitLab accounts, which put their own name on an approval (US-H11.7):
// connect one (a visit to API-FORGE-CONNECT, which comes back to ?next= or here), see it or why it is disconnected
// (API-FORGE-LIST), and disconnect it (API-FORGE-DISCONNECT). ?error= says why connecting didn't work.
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import * as api from "../api";
import { GitBranchIcon } from "../Icon";
import { Layout } from "../Layout";
import { Screen } from "../Screen";
import { useSession } from "../session";
import { messageOf, useLoad } from "../util";

const LABEL: Record<api.ForgeKind, string> = { github: "GitHub", gitlab: "GitLab" };
const SCOPE: Record<api.ForgeKind, string> = { github: "repo", gitlab: "api" };
const FAILED: Record<string, string> = {
  denied: "access was refused there. Connect again if that was a mistake.",
  state: "the sign-in was too old or was started in another session. Try again.",
};

export function AccountForges() {
  const { user } = useSession();
  const [query] = useSearchParams();
  const list = useLoad(() => api.listForges(), []);
  const [failure, setFailure] = useState<string>();
  const next = query.get("next") ?? "/account/forges";
  const error = query.get("error");
  const tried = query.get("forge") === "gitlab" ? "GitLab" : "GitHub";
  const shown = failure ?? list.error
    ?? (error ? `Your ${tried} account was not connected: ${FAILED[error] ?? "the hub couldn't finish the sign-in. Try again, or ask an org admin to check the hub's log."}` : undefined);

  async function disconnect(kind: api.ForgeKind) {
    if (!window.confirm(`Disconnect your ${LABEL[kind]} account? The hub deletes its access; you can connect again at any time.`)) return;
    setFailure(undefined);
    try {
      await api.disconnectForge(kind);
    } catch (e) {
      setFailure(messageOf(e));
    }
    list.reload();
  }

  return (
    <Screen id="SCR-ACCOUNT-FORGES">
      <Layout crumbs={[{ label: "Account" }, { label: "Git accounts" }]}>
        <div className="head">
          <div>
            <h1>Git accounts</h1>
            <p className="muted">Connect your account, so that the specs you approve carry your own name on GitHub or GitLab.</p>
          </div>
        </div>
        {shown && <p className="error" role="alert">{shown}</p>}
        {list.data?.forges.length === 0 && (list.data.missing.length ? (
          <div className="section-card">
            <div className="section-card-head">
              <div>
                <h2>OAuth setup required</h2>
                <p>No GitHub or GitLab is set up. Register an OAuth app on one of them, then set its variables on the hub:</p>
              </div>
            </div>
            <div className="section-card-body">
              <ul style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 6 }}>
                {list.data.missing.map((m) => (
                  <li key={m.kind}><b>{LABEL[m.kind]}:</b> {m.vars.map((name, i) => <span key={name}>{i > 0 && ", "}<code>{name}</code></span>)}</li>
                ))}
              </ul>
            </div>
          </div>
        ) : (
          <div className="empty-state">
            <GitBranchIcon className="icon empty-icon" />
            <p className="muted">{user?.admin ? "No GitHub or GitLab is set up on this hub." : "No GitHub or GitLab is set up on this hub: ask an org admin."}</p>
          </div>
        ))}
        {!!list.data?.forges.length && (
          <div className="section-stack">
            {list.data.forges.map(({ kind, host, account }) => (
              <section key={kind} className="section-card" aria-label={LABEL[kind]}>
                <div className="section-card-head">
                  <div>
                    <h2>{LABEL[kind]}</h2>
                    <p>{host}</p>
                  </div>
                  {account
                    ? <span className={`pill ${account.disconnected ? "bad-pill" : "ok-pill"}`}>{account.disconnected ? "Disconnected" : "Connected"}</span>
                    : <span className="pill">Not connected</span>}
                </div>
                <div className="section-card-body">
                  {account && (
                    <div className="forge-account">
                      {account.avatarUrl && <img className="forge-avatar" src={account.avatarUrl} alt="" width={36} height={36} referrerPolicy="no-referrer" />}
                      <div>
                        <b>{account.name}</b> <span className="muted">@{account.login}</span>
                      </div>
                    </div>
                  )}
                  {account?.disconnected && <p className="error" style={{ margin: 0 }}>{account.disconnected}</p>}
                  {(!account || account.disconnected) && (
                    <p className="muted">
                      The hub asks for the <code>{SCOPE[kind]}</code> scope: read and write access to the repositories you can reach. It is
                      the smallest one that can commit and approve in a private repository. The hub writes only when you click Approve.
                    </p>
                  )}
                  <div className="inline">
                    {(!account || account.disconnected) && <a className="btn primary" href={api.connectForgeUrl(kind, next)}>Connect {LABEL[kind]}</a>}
                    {account && <button type="button" className="btn danger" onClick={() => void disconnect(kind)}>Disconnect {LABEL[kind]}</button>}
                  </div>
                </div>
              </section>
            ))}
          </div>
        )}
      </Layout>
    </Screen>
  );
}
