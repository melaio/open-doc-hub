// SCR-WORKSPACE-SETTINGS — an owner renames the workspace and its API sources (collections), hands the workspace to
// another member and deletes either to the trash (API-WORKSPACE-UPDATE, API-COLLECTION-LIST, API-COLLECTION-UPDATE,
// API-MEMBER-LIST, API-WORKSPACE-TRANSFER, API-WORKSPACE-DELETE, API-COLLECTION-DELETE; US-H3.1/AC5, US-H3.2/AC6).
// Owners reach it from SCR-WORKSPACE-LIST and the Manage side bar. US-H5.5/AC5: the public site's slug
// (API-SITE-SLUG-GET, API-SITE-SLUG-SET). US-H5.6/AC3: SCR-PUBLISH-HISTORY (API-PUBLISH-HISTORY). US-H10.2/AC3: the
// Branding section (API-BRAND-GET, API-BRAND-SET). US-H12.5/AC1: the public site's own domain, for org admins
// (API-SITE-DOMAIN-SET).
import { useEffect, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";
import * as api from "../api";
import { Layout } from "../Layout";
import { Screen } from "../Screen";
import { useSession } from "../session";
import { messageOf, useLoad, useWorkspace } from "../util";
import { PublishHistory } from "./PublishHistory";
import { BrandSettings } from "./BrandSettings";

function CollectionRow({ ws, col, onDone, onError }: { ws: string; col: string; onDone(): void; onError(message: string | undefined): void }) {
  const [name, setName] = useState(col);

  async function save(e: FormEvent) {
    e.preventDefault();
    onError(undefined);
    try {
      await api.renameCollection(ws, col, name.trim());
      onDone();
    } catch (err) {
      onError(messageOf(err));
    }
  }

  // US-H3.2/AC6: to the trash, after typing its name.
  async function remove() {
    if (window.prompt(`Type ${col} to move this API source to the trash`) !== col) return;
    onError(undefined);
    try {
      await api.deleteCollection(ws, col);
      onDone();
    } catch (err) {
      onError(messageOf(err));
    }
  }

  return (
    <li>
      <form className="inline" onSubmit={save}>
        <input aria-label={`New name of ${col}`} value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn" aria-label={`Rename collection ${col}`} disabled={!name.trim() || name.trim() === col}>Rename</button>
        <button type="button" className="btn danger" aria-label={`Delete collection ${col}`} onClick={() => void remove()}>Delete</button>
      </form>
    </li>
  );
}

export function WorkspaceSettings() {
  const { ws = "" } = useParams();
  const navigate = useNavigate();
  const { user } = useSession();
  const workspace = useWorkspace(ws);
  const collections = useLoad(() => api.listCollections(ws), [ws]);
  const members = useLoad(() => api.listMembers(ws), [ws]);
  const [name, setName] = useState(ws);
  const [target, setTarget] = useState("");
  const [confirm, setConfirm] = useState("");
  const [gone, setGone] = useState("");
  const [error, setError] = useState<string>();
  const [siteSlug, setSiteSlug] = useState("");
  const [domain, setDomain] = useState("");
  const role = workspace.data?.role;
  const isOwner = role === "owner";
  const others = (members.data ?? []).filter((m) => m.id !== user?.id);
  const site = useLoad(() => (isOwner ? api.getSite(ws) : Promise.resolve(undefined)), [ws, isOwner]);

  useEffect(() => {
    setSiteSlug(site.data?.own ? site.data.slug ?? "" : "");
    setDomain(site.data?.domain ?? "");
  }, [site.data]);

  async function act(change: () => Promise<void>) {
    setError(undefined);
    try {
      await change();
    } catch (e) {
      setError(messageOf(e));
    }
  }

  function rename(e: FormEvent) {
    e.preventDefault();
    void act(async () => {
      const next = await api.renameWorkspace(ws, name.trim());
      // AC6: the old URL is gone, so the screen moves to the new one.
      navigate(`/w/${api.enc(next.name)}/manage/settings`, { replace: true });
    });
  }

  // US-H5.5/AC5: empty goes back to the workspace's name; the old address redirects.
  function saveSite(e: FormEvent) {
    e.preventDefault();
    void act(async () => {
      await api.setSite(ws, siteSlug.trim() || null);
      site.reload();
    });
  }

  // US-H12.5/AC1: null removes the domain; the hub's own address of the site then works again.
  function saveDomain(next: string | null) {
    void act(async () => {
      await api.setSiteDomain(ws, next);
      site.reload();
    });
  }

  function transfer(e: FormEvent) {
    e.preventDefault();
    void act(async () => {
      await api.transferWorkspace(ws, target);
      navigate(`/w/${api.enc(ws)}/manage/members`);
    });
  }

  function remove(e: FormEvent) {
    e.preventDefault();
    void act(async () => {
      await api.deleteWorkspace(ws);
      navigate("/trash");
    });
  }

  const shown = error ?? workspace.error ?? collections.error ?? members.error;
  return (
    <Screen id="SCR-WORKSPACE-SETTINGS">
      <Layout
        crumbs={[{ label: ws, to: `/w/${api.enc(ws)}/guides` }, { label: "Manage" }, { label: "Settings" }]}
        role={role}
      >
        <div className="head">
          <div>
            <h1>Settings</h1>
            <p className="muted">Rename this workspace and its API sources, or hand it to another member.</p>
          </div>
        </div>
        {shown && <p className="error" role="alert">{shown}</p>}
        {workspace.data && !isOwner && (
          <div className="empty-state">
            <p className="muted">Only owners of this workspace can change its settings.</p>
          </div>
        )}
        {isOwner && (
          <div className="section-stack">
            <section className="section-card" aria-label="Name">
              <div className="section-card-head">
                <div>
                  <h2>Name</h2>
                  <p>The old address stops working: links and bookmarks to it answer “not found”.</p>
                </div>
              </div>
              <div className="section-card-body">
                <form className="inline" onSubmit={rename}>
                  <input aria-label="Workspace name" value={name} onChange={(e) => setName(e.target.value)} />
                  <button className="btn primary" disabled={!name.trim() || name.trim() === ws}>Rename workspace</button>
                </form>
              </div>
            </section>
            <section className="section-card" aria-label="Public site">
              <div className="section-card-head">
                <div>
                  <h2>Public site</h2>
                  <p>3–40 characters of a–z, 0–9 and -. The old address keeps working: it redirects to the new one.</p>
                </div>
                {site.data && <span className={`pill ${site.data.publicDocs && site.data.url ? "ok-pill" : ""}`}>{site.data.publicDocs && site.data.url ? "Live" : "Off"}</span>}
              </div>
              <div className="section-card-body">
                {site.error && <p className="error small" role="alert">{site.error}</p>}
                {site.data && (
                  <>
                    <p className="muted">
                      {site.data.url
                        ? <>Public pages are at <a href={site.data.url} target="_blank" rel="noreferrer">{site.data.url}</a>{site.data.own || site.data.domain ? "" : ", from the workspace's name"}.</>
                        : "This workspace has no site address yet: set a slug."}
                    </p>
                    {!site.data.publicDocs && <p className="muted small">Public docs are off on this hub; the slug is kept for when an org admin turns them on.</p>}
                    <form className="inline" onSubmit={saveSite}>
                      <input aria-label="Site slug" placeholder={site.data.slug ?? "acme-docs"} value={siteSlug} disabled={!site.data.canSet} onChange={(e) => setSiteSlug(e.target.value)} />
                      <button className="btn" disabled={!site.data.canSet || siteSlug.trim() === (site.data.own ? site.data.slug ?? "" : "")}>Save site slug</button>
                    </form>
                    {user?.admin && (
                      <>
                        <form className="inline" onSubmit={(e) => { e.preventDefault(); saveDomain(domain.trim() || null); }}>
                          <input aria-label="Domain" placeholder="docs.example.com" value={domain} onChange={(e) => setDomain(e.target.value)} />
                          <button className="btn" disabled={domain.trim() === (site.data.domain ?? "")}>Save domain</button>
                          {site.data.domain && <button type="button" className="btn danger" onClick={() => saveDomain(null)}>Remove domain</button>}
                        </form>
                        <p className="muted small">Optional. Point its DNS at your reverse proxy first: once saved, the site's address on this hub redirects to the domain.</p>
                      </>
                    )}
                  </>
                )}
              </div>
            </section>
            {/* US-H10.2/AC3 (API-BRAND-GET, API-BRAND-SET) */}
            <BrandSettings ws={ws} />
            <PublishHistory ws={ws} />
            <section className="section-card" aria-label="API sources">
              <div className="section-card-head">
                <div>
                  <h2>API sources</h2>
                  <p>Rename or move API source collections to the trash.</p>
                </div>
              </div>
              <div className="section-card-body">
                {collections.data?.length === 0 && (
                  <div className="empty-state">
                    <p className="muted">No API sources yet.</p>
                  </div>
                )}
                {!!collections.data?.length && (
                  <ul className="collection-list">
                    {collections.data.map((c) => <CollectionRow key={c.name} ws={ws} col={c.name} onDone={collections.reload} onError={setError} />)}
                  </ul>
                )}
              </div>
            </section>
            <section className="section-card danger-card" aria-label="Transfer ownership">
              <div className="section-card-head">
                <div>
                  <h2>Transfer ownership</h2>
                  <p>The member you pick becomes an owner; you stay on as an editor.</p>
                </div>
              </div>
              <div className="section-card-body">
                <form className="inline" onSubmit={transfer}>
                  <select aria-label="New owner" value={target} onChange={(e) => setTarget(e.target.value)}>
                    <option value="">Pick a member…</option>
                    {others.map((m) => <option key={m.id} value={m.id}>{m.name ? `${m.name} (${m.email})` : m.email}</option>)}
                  </select>
                  <input aria-label="Type the workspace name to confirm" placeholder={ws} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
                  <button className="btn danger" disabled={!target || confirm !== ws}>Transfer ownership</button>
                </form>
                {members.data && others.length === 0 && <p className="muted small">Add a member first, on Members.</p>}
              </div>
            </section>
            <section className="section-card danger-card" aria-label="Delete workspace">
              <div className="section-card-head">
                <div>
                  <h2>Delete workspace</h2>
                  <p>It goes to the trash with its API sources, guides and secrets; owners can restore it from there until it is deleted for good.</p>
                </div>
              </div>
              <div className="section-card-body">
                <form className="inline" onSubmit={remove}>
                  <input aria-label="Type the workspace name to delete it" placeholder={ws} value={gone} onChange={(e) => setGone(e.target.value)} />
                  <button className="btn danger" disabled={gone !== ws}>Delete workspace</button>
                </form>
              </div>
            </section>
          </div>
        )}
      </Layout>
    </Screen>
  );
}
