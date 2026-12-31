// SCR-MANAGE-SPECREPOS — the repositories that hold the workspace's specs (US-H11.2): every member sees each one's default
// branch, last fetched commit and time, and why the last fetch failed; owners attach and remove them and copy their webhook.
// (API-SPECREPO-LIST, API-SPECREPO-KEY, API-SPECREPO-ADD, API-SPECREPO-REMOVE, API-SPECREPO-WEBHOOK-GET, API-WORKSPACE-LIST;
// the branch rules of US-H11.5: ./SpecRules)
import { useState, type FormEvent } from "react";
import { useParams } from "react-router-dom";
import * as api from "../api";
import { Screen } from "../Screen";
import { messageOf, useLoad, useWorkspace } from "../util";
import { CREDENTIAL_LABEL, when } from "./SourcesScreen";
import { SpecRules } from "./SpecRules";

function SpecRepoCard({ ws, repo, owner, onChanged }: { ws: string; repo: api.SpecRepo; owner: boolean; onChanged(): void }) {
  const [hook, setHook] = useState<{ path: string; secret: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function step(task: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    try {
      await task();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  const showWebhook = () => step(async () => setHook(await api.getSpecRepoWebhook(ws, repo.id)));
  const remove = () => {
    if (!window.confirm(`Remove ${repo.url}? The hub deletes its copy and its credential; nothing changes in the repository.`)) return;
    void step(async () => {
      await api.removeSpecRepo(ws, repo.id);
      onChanged();
    });
  };

  return (
    <section className="section-card" aria-label={repo.url}>
      <div className="section-card-head">
        <div>
          <h2><code>{repo.url}</code></h2>
        </div>
        {owner && (
          <div className="inline">
            {!hook && <button type="button" className="btn small" disabled={busy} onClick={() => void showWebhook()}>Show webhook</button>}
            <button type="button" className="btn small danger" disabled={busy} onClick={remove}>Remove</button>
          </div>
        )}
      </div>
      <div className="section-card-body">
        <dl className="kv-grid">
          <div className="kv-item">
            <dt>Default branch</dt>
            <dd>{repo.defaultBranch ?? "none"}</dd>
          </div>
          <div className="kv-item">
            <dt>Last fetched commit</dt>
            <dd><code>{repo.head ? repo.head.slice(0, 12) : "none"}</code></dd>
          </div>
          <div className="kv-item">
            <dt>Last fetch</dt>
            <dd>{when(repo.lastFetchAt)}</dd>
          </div>
          <div className="kv-item">
            <dt>Credential</dt>
            <dd>{CREDENTIAL_LABEL[repo.credential]}</dd>
          </div>
          {repo.publicKey && (
            <div className="kv-item full">
              <dt>Deploy key</dt>
              <dd><code>{repo.publicKey}</code></dd>
            </div>
          )}
          {repo.lastError && (
            <div className="kv-item full">
              <dt>Last error</dt>
              <dd className="error">{repo.lastError}</dd>
            </div>
          )}
          {hook && (
            <>
              <div className="kv-item full">
                <dt>Webhook URL</dt>
                <dd><code>{`${window.location.origin}${hook.path}`}</code></dd>
              </div>
              <div className="kv-item full">
                <dt>Webhook secret</dt>
                <dd><code>{hook.secret}</code></dd>
              </div>
            </>
          )}
        </dl>
        {hook && <p className="muted small">Add a push webhook on the forge with this URL and secret (GitLab: the secret token), content type JSON: a push then shows here within seconds.</p>}
        <SpecRules ws={ws} repo={repo.id} owner={owner} />
        {error && <p className="error small" role="alert">{error}</p>}
      </div>
    </section>
  );
}

/** AC1: an owner attaches a repository with no credential, a token or a deploy key. */
function AttachForm({ ws, deployKey, onChanged }: { ws: string; deployKey: string | null; onChanged(): void }) {
  const [url, setUrl] = useState("");
  const [credential, setCredential] = useState<api.GitCredential>("none");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function step(task: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    try {
      await task();
      onChanged();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  const attach = () => step(async () => {
    await api.addSpecRepo(ws, { url: url.trim(), credential, ...(credential === "token" && token ? { token } : {}) });
    setUrl("");
    setToken("");
    setCredential("none");
  });
  const newKey = () => step(async () => {
    await api.newSpecRepoKey(ws);
  });

  return (
    <section className="section-card">
      <div className="section-card-head">
        <div>
          <h2>Attach a repository</h2>
        </div>
      </div>
      <div className="section-card-body">
        <form className="form-stack" aria-label="Attach a spec repository" onSubmit={(e: FormEvent) => { e.preventDefault(); void attach(); }}>
          <p className="muted" style={{ margin: 0 }}>Every member of this workspace will read the specs and pull requests of the repository, also those with no access to it on the forge.</p>
          <label className="field-col">
            Repository URL
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://git.example.com/acme/product.git" required />
          </label>
          <fieldset>
            <legend>Credential</legend>
            <div className="radio-cards">
              {(["none", "token", "ssh"] as const).map((c) => (
                <label key={c} className="radio-card">
                  <input type="radio" name="credential" value={c} checked={credential === c} onChange={() => setCredential(c)} />
                  <span>{CREDENTIAL_LABEL[c]}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {credential === "token" && (
            <label className="field-col">
              Token
              <input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder="the token, or user:token" />
            </label>
          )}
          {credential === "ssh" && (
            <div className="sub-card">
              {deployKey ? (
                <>
                  <p className="muted small">Add this public key to the repository as a deploy key; read access is enough. The next repository gets a key of its own.</p>
                  <pre><code>{deployKey}</code></pre>
                </>
              ) : <p className="muted small">No deploy key yet.</p>}
              <div className="inline">
                {deployKey && <button type="button" className="btn small" onClick={() => void navigator.clipboard?.writeText(deployKey)}>Copy public key</button>}
                <button type="button" className="btn small" disabled={busy} onClick={() => void newKey()}>{deployKey ? "Generate a new key" : "Generate a deploy key"}</button>
              </div>
            </div>
          )}
          <div className="inline">
            <button className="btn primary" disabled={busy || !url.trim()}>Attach repository</button>
          </div>
          {error && <p className="error small" role="alert">{error}</p>}
        </form>
      </div>
    </section>
  );
}

export function SpecReposScreen() {
  const { ws = "" } = useParams();
  const workspace = useWorkspace(ws);
  const list = useLoad(() => api.listSpecRepos(ws), [ws]);
  const owner = workspace.data?.role === "owner";
  const shown = workspace.error ?? list.error;
  return (
    <Screen id="SCR-MANAGE-SPECREPOS">
      <div className="head">
        <div>
          <h1>Spec repositories</h1>
          <p className="muted">The repositories whose <code>specs/</code> folder this workspace reads.</p>
        </div>
      </div>
      {shown && <p className="error" role="alert">{shown}</p>}
      <div className="section-stack">
        {list.data?.repos.length === 0 && (
          <div className="empty-state">
            <p className="muted">No spec repository is attached to this workspace.</p>
          </div>
        )}
        {list.data?.repos.map((r) => <SpecRepoCard key={r.id} ws={ws} repo={r} owner={owner} onChanged={list.reload} />)}
        {workspace.data && !owner && <p className="muted small">Read-only: only owners of this workspace attach and remove spec repositories.</p>}
        {owner && <AttachForm ws={ws} deployKey={list.data?.deployKey ?? null} onChanged={list.reload} />}
      </div>
    </Screen>
  );
}
