// SCR-AUDIENCE-DIALOG — who reads a guide folder or page, an API, a tag folder or an endpoint (US-H5.2/AC5): Inherit,
// Members, Members and these groups (a group picker) or Public, which is disabled with the reason while HUB_PUBLIC_DOCS
// is off; the line on top says where the audience in force comes from. Read-only below HUB_PUBLISH_ROLE.
// Opened from the ⋯ menu of a page or category. US-H5.5/AC5: a public page's URL with Copy, and the slug of a page,
// folder or API. US-H12.3/AC5: of all guides too, from SCR-MANAGE-CONTENT: before Public is saved it says how many pages
// become public. Calls: API-AUDIENCE-GET, API-AUDIENCE-SET, API-GROUP-LIST, API-PAGE-SLUG-SET.
import { useEffect, useState, type FormEvent } from "react";
import * as hub from "../api";
import { Screen } from "../Screen";
import { messageOf, useLoad } from "../util";
import { getAudience, setAudience, setSlug, type Audience, type AudienceChoice, type AudienceSetting, type AudienceTarget, type AudienceView, type SlugTarget, type Target } from "./api";

export const AUDIENCE_LABEL: Record<Audience, string> = { members: "Members", groups: "Groups", public: "Public" };

export function targetLabel(t: Target): string {
  switch (t.type) {
    case "guides": return "all guides";
    case "page": return `page ${t.path}`;
    case "folder": return `folder ${t.path}`;
    case "api": return `API ${t.api}`;
    case "tag": return `tag folder ${t.path}`;
    case "endpoint": return t.path;
  }
}

const settingText = (s: AudienceSetting): string =>
  s.audience === "groups" ? `Members + ${s.groups.map((g) => g.name).join(", ")}` : s.audience === "public" ? "Public" : "Members";

const PUBLIC_OFF = "Public docs are off on this hub: an org admin turns them on with HUB_PUBLIC_DOCS=on.";

/** US-H5.5: a page, folder or API takes a slug; a tag folder, an endpoint or all guides don't. */
const slugTargetOf = (t: AudienceTarget): SlugTarget | undefined => ("tag" in t || "endpoint" in t || "guides" in t ? undefined : t);

export function AudienceDialog({ ws, target, title, onClose, onSaved }: {
  ws: string;
  target: AudienceTarget;
  title: string;
  onClose(): void;
  onSaved?(view: AudienceView): void;
}) {
  const key = JSON.stringify(target);
  const view = useLoad(() => getAudience(ws, target), [ws, key]);
  const groups = useLoad(() => hub.listGroups(), []);
  const [choice, setChoice] = useState<AudienceChoice>("inherit");
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [slug, setSlugText] = useState("");
  const [copied, setCopied] = useState(false);
  const v = view.data;
  const slugTarget = slugTargetOf(target);

  useEffect(() => {
    if (!v) return;
    setChoice(v.own?.audience ?? "inherit");
    setPicked(v.own?.groups.map((g) => g.id) ?? []);
    setSlugText(v.slug?.own ? v.slug.slug : "");
  }, [v]);

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch (err) {
      setError(messageOf(err));
    }
  }

  // US-H5.5/AC5: empty goes back to the slug of the file's or collection's name.
  async function saveSlug() {
    if (!slugTarget) return;
    setBusy(true);
    setError(undefined);
    try {
      await setSlug(ws, slugTarget, slug.trim() || null);
      setCopied(false);
      view.reload();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const next = await setAudience(ws, target, choice, choice === "groups" ? picked : undefined);
      onSaved?.(next);
      onClose();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  const readOnly = !v?.canSet;
  const radio = (value: AudienceChoice, label: string, disabled = false) => (
    <label className="choice">
      <input type="radio" name="audience" value={value} checked={choice === value} disabled={disabled} onChange={() => setChoice(value)} /> {label}
    </label>
  );
  return (
    <div className="search-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <Screen id="SCR-AUDIENCE-DIALOG">
        <form className="audience-dialog" role="dialog" aria-modal="true" aria-label={`Who can read ${title}`} onSubmit={(e) => void save(e)}>
          <h2>Who can read {title}</h2>
          {view.error && <p className="error" role="alert">{view.error}</p>}
          {!v && !view.error && <p className="loading">Loading…</p>}
          {v && (
            <>
              <p className="muted" role="status">
                Now: <b>{settingText(v.effective)}</b>
                {v.own ? " — set here" : v.from ? ` — inherited from ${targetLabel(v.from)}` : " — the default"}
              </p>
              {v.url && v.publicDocs && v.effective.audience === "public" && (
                <p className="audience-url">
                  <span className="muted small">Public URL </span>
                  <a href={v.url} target="_blank" rel="noreferrer">{v.url}</a>{" "}
                  <button type="button" className="btn ghost small" onClick={() => void copy(v.url!)}>{copied ? "Copied" : "Copy"}</button>
                </p>
              )}
              {v.slug && slugTarget && (
                <div className="inline audience-slug">
                  <input
                    aria-label="Slug"
                    value={slug}
                    placeholder={v.slug.slug}
                    disabled={readOnly || busy}
                    onChange={(e) => setSlugText(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void saveSlug(); } }}
                  />
                  <button type="button" className="btn" disabled={readOnly || busy || slug.trim() === (v.slug.own ? v.slug.slug : "")} onClick={() => void saveSlug()}>Save slug</button>
                  <span className="muted small">a–z, 0–9 and -; empty: from its name. Old links redirect.</span>
                </div>
              )}
              <fieldset disabled={readOnly || busy}>
                <legend>Audience</legend>
                {radio("inherit", "guides" in target ? "Not set: members only" : "Inherit from the parent")}
                {radio("members", "Members of the workspace")}
                {radio("groups", "Members and these groups")}
                {choice === "groups" && (
                  <div className="audience-groups" role="group" aria-label="Groups">
                    {groups.data?.map((g) => (
                      <label key={g.id} className="choice">
                        <input
                          type="checkbox"
                          checked={picked.includes(g.id)}
                          onChange={(e) => { const on = e.target.checked; setPicked((p) => (on ? [...p, g.id] : p.filter((x) => x !== g.id))); }}
                        /> {g.name}
                      </label>
                    ))}
                    {groups.data?.length === 0 && <p className="muted small">No group yet: an org admin creates them in Admin · Groups.</p>}
                    {groups.error && <p className="error small" role="alert">{groups.error}</p>}
                  </div>
                )}
                {radio("public", "Public — anyone, signed out too", !v.publicDocs)}
                {!v.publicDocs && <p className="muted small">{PUBLIC_OFF}</p>}
                {choice === "public" && v.effective.audience !== "public" && v.pages !== undefined && (
                  <p className="small" role="status">
                    {`${v.pages} ${v.pages === 1 ? "page becomes" : "pages become"} public when you save, and so does every page added later. A page or folder with its own audience keeps it.`}
                  </p>
                )}
              </fieldset>
              {readOnly && <p className="muted small">Only someone with the publishing role in this workspace changes who reads it.</p>}
            </>
          )}
          {error && <p className="error" role="alert">{error}</p>}
          <div className="inline actions">
            <button type="button" className="btn" onClick={onClose}>{readOnly ? "Close" : "Cancel"}</button>
            {!readOnly && <button className="btn primary" disabled={busy || (choice === "groups" && !picked.length)}>Save</button>}
          </div>
        </form>
      </Screen>
    </div>
  );
}
