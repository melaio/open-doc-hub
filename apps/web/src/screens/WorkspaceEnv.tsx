// SCR-WORKSPACE-ENV — one screen for a workspace's environments: its shared variables (US-H3.6/AC5); every env notebook's
// variables grouped by API source, env and profile, unset secrets marked, stale secrets listed (US-H3.5/AC3, AC4); and for
// owners the reveal history (US-H3.8/AC4). Editors set, reveal and delete; viewers see names and status only.
// Who may set environments up (HUB_ENV_SETUP_ROLE) adds one here, and edits its variables in SCR-BEEPOST-TOOL.
// (API-WORKSPACE-LIST, API-HUB-CONFIG, API-COLLECTION-LIST, API-NOTEBOOK-IMPORT, API-ENV-LIST, API-SECRET-SET, API-SECRET-REVEAL, API-SECRET-DELETE,
// API-WSENV-LIST, API-WSENV-SET, API-WSENV-DELETE, API-SECRET-HISTORY)
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import * as api from "../api";
import { NewEnv } from "../beepost/NewEnv";
import { toolUrl } from "../beepost/url";
import { Layout } from "../Layout";
import { getHubConfig } from "../portal/api";
import { Screen } from "../Screen";
import { atLeast, messageOf, useLoad, useWorkspace } from "../util";

type Tab = "variables" | "history";
type Ref = { name: string; profile?: string };

/** One variable of one env, as buttons and tables name it: `c/env.json admin/password`. */
const refText = (e: api.EnvListed, v: Ref) => `${e.collection}/${e.file} ${v.profile ? `${v.profile}/` : ""}${v.name}`;

function groupsOf(e: api.EnvListed): { label: string; vars: api.EnvVar[] }[] {
  return [
    { label: "All profiles", vars: e.vars.filter((v) => !v.profile) },
    ...e.profiles.map((p) => ({ label: `Profile ${p.name}`, vars: e.vars.filter((v) => v.profile === p.id) })),
  ].filter((g) => g.vars.length);
}

export function WorkspaceEnv() {
  const { ws = "" } = useParams();
  const workspace = useWorkspace(ws);
  const role = workspace.data?.role;
  const canEdit = atLeast(role, "editor");
  const isOwner = role === "owner";
  const navigate = useNavigate();
  const config = useLoad(() => getHubConfig(), []);
  const canSetupEnv = atLeast(role, config.data?.envSetupRole ?? "editor");
  const collections = useLoad(() => api.listCollections(ws), [ws]);
  const envs = useLoad(() => api.listEnvs(ws), [ws]);
  const shared = useLoad(() => api.listSharedVars(ws), [ws]);
  const [tab, setTab] = useState<Tab>("variables");
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [add, setAdd] = useState({ name: "", value: "", secret: false });
  const [filter, setFilter] = useState({ variable: "", user: "" });
  const [applied, setApplied] = useState({ variable: "", user: "" });
  const history = useLoad(
    () => (isOwner && tab === "history" ? api.secretHistory(ws, applied) : Promise.resolve([])),
    [ws, isOwner, tab, applied.variable, applied.user],
  );
  const [error, setError] = useState<string>();

  async function act(change: () => Promise<unknown>) {
    setError(undefined);
    try {
      await change();
    } catch (e) {
      setError(messageOf(e));
    }
    envs.reload();
    shared.reload();
  }

  function setValue(e: api.EnvListed, v: Ref) {
    const value = window.prompt(`New value for ${refText(e, v)}`);
    if (value === null) return;
    void act(() => api.setSecret(ws, e.collection, e.file, { name: v.name, profile: v.profile, value }));
  }

  function reveal(e: api.EnvListed, v: Ref) {
    void act(async () => {
      const value = await api.revealSecret(ws, e.collection, e.file, { name: v.name, profile: v.profile });
      setRevealed((r) => ({ ...r, [refText(e, v)]: value }));
    });
  }

  function hide(e: api.EnvListed, v: Ref) {
    setRevealed(({ [refText(e, v)]: _gone, ...rest }) => rest);
  }

  function remove(e: api.EnvListed, v: Ref) {
    if (!window.confirm(`Delete the stored value of ${refText(e, v)}? Runs that use it get an empty value.`)) return;
    hide(e, v);
    void act(() => api.deleteSecret(ws, e.collection, e.file, { name: v.name, profile: v.profile }));
  }

  function addShared(ev: FormEvent) {
    ev.preventDefault();
    void act(async () => {
      await api.setSharedVar(ws, add.name.trim(), add.value, add.secret);
      setAdd({ name: "", value: "", secret: false });
    });
  }

  function setShared(v: api.SharedVar) {
    const value = window.prompt(`New value for the workspace variable ${v.name}`, v.secret ? "" : v.value ?? "");
    if (value === null) return;
    void act(() => api.setSharedVar(ws, v.name, value, v.secret));
  }

  function deleteShared(v: api.SharedVar) {
    if (!window.confirm(`Delete the workspace variable ${v.name}?`)) return;
    void act(() => api.deleteSharedVar(ws, v.name));
  }

  function applyFilter(ev: FormEvent) {
    ev.preventDefault();
    setApplied({ variable: filter.variable.trim(), user: filter.user.trim() });
  }

  const status = (v: { secret: boolean; set: boolean }) => (
    <span className={`pill ${v.set ? "ok-pill" : "bad-pill"}`}>{v.set ? "set" : v.secret ? "not set" : "empty"}</span>
  );

  const shown = error ?? workspace.error ?? envs.error ?? shared.error ?? collections.error ?? history.error;
  return (
    <Screen id="SCR-WORKSPACE-ENV">
      <Layout
        crumbs={[{ label: ws, to: `/w/${api.enc(ws)}/guides` }, { label: "Manage" }, { label: "Environments" }]}
        role={role}
      >
        <div className="head">
          <div>
            <h1>Environments</h1>
            <p className="muted">Every environment of this workspace and which of its variables are set. Values never show unless an editor reveals one.</p>
          </div>
        </div>
        {isOwner && (
          <div role="tablist" className="tabs">
            <button type="button" role="tab" aria-selected={tab === "variables"} onClick={() => setTab("variables")}>Variables</button>
            <button type="button" role="tab" aria-selected={tab === "history"} onClick={() => setTab("history")}>History</button>
          </div>
        )}
        {shown && <p className="error" role="alert">{shown}</p>}

        {tab === "variables" && (
          <div className="section-stack">
            <section className="section-card" aria-label="Workspace">
              <div className="section-card-head">
                <div>
                  <h2>Workspace</h2>
                  <p>Every run in this workspace gets these; an env or profile with the same name wins.</p>
                </div>
              </div>
              <div className="section-card-body">
                {shared.data?.length === 0 && (
                  <div className="empty-state">
                    <p className="muted">No workspace variables yet.</p>
                  </div>
                )}
                {!!shared.data?.length && (
                  <div className="table-wrap">
                    <table aria-label="Workspace variables">
                      <thead>
                        <tr><th>Name</th><th>Kind</th><th>Value</th><th /></tr>
                      </thead>
                      <tbody>
                        {shared.data.map((v) => (
                          <tr key={v.name}>
                            <td><code>{v.name}</code></td>
                            <td><span className="pill">{v.secret ? "secret" : "plain"}</span></td>
                            <td>{v.secret ? status(v) : <code>{v.value}</code>}</td>
                            <td className="actions">
                              {canEdit && (
                                <>
                                  <button type="button" className="btn small" aria-label={`Set workspace variable ${v.name}`} onClick={() => setShared(v)}>Set</button>
                                  <button type="button" className="btn small danger" aria-label={`Delete workspace variable ${v.name}`} onClick={() => deleteShared(v)}>Delete</button>
                                </>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {canEdit && (
                  <form className="toolbar" style={{ marginBottom: 0 }} onSubmit={addShared}>
                    <div className="inline" style={{ flex: 1 }}>
                      <input aria-label="Variable name" placeholder="name" value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} />
                      <input aria-label="Variable value" placeholder="value" type={add.secret ? "password" : "text"} value={add.value} onChange={(e) => setAdd({ ...add, value: e.target.value })} style={{ flex: "1 1 180px" }} />
                      <label className="inline">
                        <input type="checkbox" checked={add.secret} onChange={(e) => setAdd({ ...add, secret: e.target.checked })} /> Secret
                      </label>
                      <button className="btn primary" disabled={!add.name.trim()}>Add variable</button>
                    </div>
                  </form>
                )}
              </div>
            </section>

            <section className="section-stack" aria-label="Env notebooks">
              <h2 className="section-title" style={{ margin: "4px 0 -6px" }}>Env notebooks</h2>
              {canSetupEnv && !!collections.data?.length && (
                <NewEnv key={ws} ws={ws} cols={collections.data.map((c) => c.name)} onCreated={(col, file) => navigate(toolUrl(ws, col, file))} />
              )}
              {canSetupEnv && collections.data?.length === 0 && (
                <p className="muted small">An environment belongs to an API source: add an API source first.</p>
              )}
              {envs.data?.length === 0 && (
                <div className="empty-state">
                  <p className="muted">No env notebooks in this workspace yet.</p>
                </div>
              )}
              {envs.data?.map((e) => (
                <div key={`${e.collection}/${e.file}`} className="section-card">
                  <div className="section-card-head">
                    <div>
                      <h2>{e.collection} / {e.name}</h2>
                    </div>
                    <div className="inline">
                      <span className="pill mono">{e.file}</span>
                      {canSetupEnv && <Link className="btn small" aria-label={`Edit variables of ${e.collection}/${e.file}`} to={toolUrl(ws, e.collection, e.file)}>Edit variables</Link>}
                    </div>
                  </div>
                  <div className="section-card-body env-tables">
                    {groupsOf(e).map((g) => (
                      <div key={g.label} className="table-wrap">
                        <table aria-label={`${e.collection}/${e.file} ${g.label}`}>
                          <caption>{g.label}</caption>
                          <thead>
                            <tr><th>Name</th><th>Kind</th><th>Status</th><th /></tr>
                          </thead>
                          <tbody>
                            {g.vars.map((v) => {
                              const key = refText(e, v);
                              const value = revealed[key];
                              return (
                                <tr key={key}>
                                  <td><code>{v.name}</code></td>
                                  <td><span className="pill">{v.secret ? "secret" : "plain"}</span></td>
                                  <td>{status(v)}{value !== undefined && <> <code>{value}</code></>}</td>
                                  <td className="actions">
                                    {canEdit && v.secret && (
                                      <>
                                        <button type="button" className="btn small" aria-label={`Set ${key}`} onClick={() => setValue(e, v)}>Set</button>
                                        {v.set && (value === undefined
                                          ? <button type="button" className="btn small" aria-label={`Reveal ${key}`} onClick={() => reveal(e, v)}>Reveal</button>
                                          : <button type="button" className="btn small" aria-label={`Hide ${key}`} onClick={() => hide(e, v)}>Hide</button>)}
                                        {v.set && <button type="button" className="btn small danger" aria-label={`Delete ${key}`} onClick={() => remove(e, v)}>Delete</button>}
                                      </>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    ))}
                    {e.stale.length > 0 && (
                      <div className="table-wrap">
                        <table aria-label={`Stale secrets of ${e.collection}/${e.file}`}>
                          <caption>Stored values this env no longer names</caption>
                          <tbody>
                            {e.stale.map((s) => (
                              <tr key={refText(e, s)}>
                                <td><code>{s.profile ? `${s.profile}/${s.name}` : s.name}</code></td>
                                <td><span className="pill bad-pill">stale</span></td>
                                <td className="actions">
                                  {canEdit && <button type="button" className="btn small danger" aria-label={`Delete ${refText(e, s)}`} onClick={() => remove(e, s)}>Delete</button>}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </section>
          </div>
        )}

        {tab === "history" && isOwner && (
          <section className="section-card" aria-label="History">
            <div className="section-card-head">
              <div>
                <h2>Reveal history</h2>
                <p>Audit trail of secret reveals in the last 90 days.</p>
              </div>
            </div>
            <div className="section-card-body">
              <form className="toolbar" style={{ marginBottom: 0 }} onSubmit={applyFilter}>
                <div className="inline">
                  <input aria-label="Filter by variable" placeholder="variable" value={filter.variable} onChange={(e) => setFilter({ ...filter, variable: e.target.value })} />
                  <input aria-label="Filter by user email" placeholder="user email" value={filter.user} onChange={(e) => setFilter({ ...filter, user: e.target.value })} />
                  <button className="btn">Filter</button>
                </div>
              </form>
              {history.data?.length === 0 && (
                <div className="empty-state">
                  <p className="muted">No reveals in the last 90 days.</p>
                </div>
              )}
              {!!history.data?.length && (
                <div className="table-wrap">
                  <table aria-label="Reveal history">
                    <thead>
                      <tr><th>When</th><th>User</th><th>API source</th><th>Env</th><th>Profile</th><th>Variable</th></tr>
                    </thead>
                    <tbody>
                      {history.data.map((r, i) => (
                        <tr key={`${r.at}-${i}`}>
                          <td>{new Date(r.at).toLocaleString()}</td>
                          <td>{r.user?.email ?? "unknown user"}</td>
                          <td>{r.collection}</td>
                          <td>{r.env}</td>
                          <td>{r.profile ?? ""}</td>
                          <td><code>{r.variable}</code></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        )}
      </Layout>
    </Screen>
  );
}
