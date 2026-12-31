// SCR-MANAGE-CONTENT — the shell's first section (US-H7.1/AC1): the workspace's guide tree and, for the page in the URL
// (`/w/:ws/manage/content/<page>`), its frontmatter panel and the block editor of its Markdown, or a preview by the
// portal's renderer (US-H7.2). A viewer sees the preview only (AC6).
// US-H7.4: the preview shows the images next to the page (AC2); an image pasted or dropped in the editor goes next to the
// page and its link is inserted (AC5).
// US-H7.7: on a workspace with a git repo, a save the repository refused shows ConflictView (AC3), and a save that wasn't
// pushed says so (AC4).
// US-H12.3/AC5: "Who can read…" opens SCR-AUDIENCE-DIALOG for all the guides.
// US-H12.4/AC3: on a git source that is read only in the hub nobody edits here, and a note links to the repository.
// UC-004: a page of a folder closed to the caller is read-only and says who edits it (AC10); an owner sets a folder's
// editors from its menu, in SCR-FOLDER-EDITORS-DIALOG (AC11), which calls API-FOLDER-EDITORS-SET and API-GROUP-LIST.
// Calls: API-GUIDE-TREE, API-GUIDE-GET, API-GUIDE-SAVE, API-GUIDE-CREATE, API-GUIDE-MOVE, API-GUIDE-DELETE,
// API-GUIDE-ENDPOINTS, API-GUIDE-LINKS, API-GUIDE-ASSET, API-GUIDE-ASSET-UPLOAD, API-WORKSPACE-LIST, API-SOURCE-GET,
// API-FOLDER-EDITORS-GET.
import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useState } from "react";
import type { Options } from "react-markdown";
import { Link, useNavigate, useParams } from "react-router-dom";
import { parseFrontmatter } from "@beepost-hub/odf/frontmatter";
import { ApiError, enc, getSource } from "../api";
import { BookOpenIcon, FileTextIcon, FolderPlusIcon, PlusIcon, SaveIcon } from "../Icon";
import { Markdown } from "../Markdown";
import {
  createGuide, deleteGuide, deleteGuideFolder, getFolderEditors, getGuide, getGuideTree, guideAssetUrl, listEndpoints, moveGuide, saveGuide, uploadGuideAsset, type Guide,
  type GuideConflict, type GuideNode, type GuideSaved,
} from "../portal/api";
import { AudienceDialog } from "../portal/AudienceDialog";
import { components } from "../portal/GuideDetail";
import { assetPathOf, endpointKey, guideMarkdown } from "../portal/markdown";
import type { MoreItem } from "../portal/MoreMenu";
import { isClosed } from "../portal/SideTree";
import { useGuideLinks } from "../portal/useGuideLinks";
import { Screen } from "../Screen";
import { repoWebUrl } from "../specs/links";
import { atLeast, messageOf, useLoad, useWorkspace } from "../util";
import { ConflictView, conflictOf } from "./ConflictView";
import { childOf, ContentTree, contentUrl, nameOf, parentOf } from "./ContentTree";
import { editorsText, FolderEditorsDialog } from "./FolderEditorsDialog";
import { FrontmatterPanel } from "./FrontmatterPanel";
import type { Uploaded } from "./MarkdownEditor";
import { useUnsaved } from "./useUnsaved";

// The editor is its own bundle, loaded when a page opens.
const MarkdownEditor = lazy(() => import("./MarkdownEditor").then((m) => ({ default: m.MarkdownEditor })));

const SAVE_FIRST = "Save or undo your changes to the open page first.";

/** US-H7.7/AC4: the push error of a save that was committed but not pushed; undefined when it was pushed (or no repo). */
const unpushed = (s: Pick<GuideSaved, "git">): string | undefined => (s.git && !s.git.pushed ? s.git.error ?? "the push failed" : undefined);

/** US-H12.4/AC3: why the pages can't be edited here, and where they are. */
function ReadOnlyNote({ url }: { url: string }) {
  const href = repoWebUrl(url);
  return (
    <p className="muted" role="note">
      Read only in the hub: these pages are changed in their git repository, {href ? <a href={href} target="_blank" rel="noreferrer">{href}</a> : <code>{url}</code>}.
    </p>
  );
}

export function ContentScreen() {
  const { ws = "", "*": path = "" } = useParams();
  const navigate = useNavigate();
  const workspace = useWorkspace(ws);
  const isEditor = atLeast(workspace.data?.role, "editor");
  const isOwner = atLeast(workspace.data?.role, "owner");
  const git = useLoad(() => getSource(ws), [ws]);
  // Nothing to edit with shows until the source is known. When it can't be read, the hub still refuses a write itself.
  const gitKnown = git.data !== undefined || git.error !== undefined;
  const readOnly = git.data?.source?.readOnly ? git.data.source : undefined;
  const canEdit = isEditor && gitKnown && !readOnly;
  const tree = useLoad(() => getGuideTree(ws), [ws]);
  const endpoints = useLoad(() => listEndpoints(ws), [ws]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  /** H14.6: why the last move isn't in its repositories yet. */
  const [notPushed, setNotPushed] = useState<string>();
  const [audience, setAudience] = useState(false);
  /** UC-004/AC11: the folder whose editors the owner is choosing. */
  const [limiting, setLimiting] = useState<GuideNode>();
  useUnsaved(dirty);
  useEffect(() => setError(undefined), [ws, path]);

  const known = useMemo(() => new Set((endpoints.data ?? []).map((e) => endpointKey(e.method, e.path))), [endpoints.data]);

  /** Changes the tree, then opens the page `work` answers ("" closes the open one; undefined stays). */
  async function change(work: () => Promise<string | undefined>) {
    setBusy(true);
    setError(undefined);
    setNotPushed(undefined);
    try {
      const open = await work();
      tree.reload();
      if (open !== undefined) navigate(contentUrl(ws, open));
    } catch (e) {
      setError(messageOf(e));
      // H14.6: a move that stopped half-way left the page at both paths.
      tree.reload();
    } finally {
      setBusy(false);
    }
  }

  /** Whether the open page is `node` or in it. */
  const isOpen = (node: GuideNode): boolean => (node.kind === "page" ? path === node.path : path.startsWith(`${node.path}/`));

  function create(kind: "page" | "folder", parent: string) {
    if (dirty) return setError(SAVE_FIRST);
    const title = window.prompt(`Title of the new ${kind}${parent ? ` in ${parent}` : ""}`)?.trim();
    if (title) void change(async () => (await createGuide(ws, { kind, parent, title })).path);
  }

  function move(node: GuideNode, to: string) {
    if (to === node.path) return;
    if (dirty && isOpen(node)) return setError(SAVE_FIRST);
    void change(async () => {
      const moved = await moveGuide(ws, node.path, to, node.kind === "page" ? "page" : "folder");
      setNotPushed(unpushed(moved) ?? unpushed({ git: moved.removed }));
      return isOpen(node) ? `${to}${path.slice(node.path.length)}` : undefined;
    });
  }

  function rename(node: GuideNode) {
    const name = window.prompt(`New file name of ${node.title} (its title stays)`, nameOf(node.path))?.trim();
    if (!name) return;
    if (name.includes("/")) return setError("A file name has no /: drag the page to another folder to move it.");
    move(node, childOf(parentOf(node.path), name));
  }

  function remove(node: GuideNode) {
    if (dirty && isOpen(node)) return setError(SAVE_FIRST);
    if (!window.confirm(node.kind === "page" ? `Move ${node.title} to the trash?` : `Delete the folder ${node.title}? It must be empty but for its own page.`)) return;
    void change(async () => {
      if (node.kind === "page") await deleteGuide(ws, node.path, (await getGuide(ws, node.path)).version);
      else await deleteGuideFolder(ws, node.path);
      return isOpen(node) ? "" : undefined;
    });
  }

  const menu = (node: GuideNode): MoreItem[] => (canEdit && node.editable !== false ? [
    ...(node.kind === "group" ? [
      { label: "New page…", onSelect: () => create("page", node.path) },
      { label: "New folder…", onSelect: () => create("folder", node.path) },
    ] : []),
    { label: "Rename…", onSelect: () => rename(node) },
    ...(isOwner && node.kind === "group" ? [{ label: "Who can edit…", onSelect: () => setLimiting(node) }] : []),
    { label: "Delete…", onSelect: () => remove(node) },
  ] : []);

  return (
    <Screen id="SCR-MANAGE-CONTENT" className="screen-wide">
      <div className="head">
        <div>
          <h1>Content</h1>
          <p className="muted">The guide pages of this workspace.</p>
        </div>
        <div className="inline">
          {isEditor && <button type="button" className="btn" onClick={() => setAudience(true)}>Who can read…</button>}
          <Link className="btn" to={`/w/${enc(ws)}/guides`}><BookOpenIcon />Open the guides</Link>
        </div>
      </div>
      {audience && <AudienceDialog ws={ws} target={{ guides: "all" }} title="all guides" onClose={() => setAudience(false)} onSaved={tree.reload} />}
      {readOnly && <ReadOnlyNote url={readOnly.url} />}
      {[workspace.error, tree.error, error].map((e, i) => e && <p key={i} className="error" role="alert">{e}</p>)}
      {notPushed && <p className="muted" role="status">Moved in the hub but not pushed to the repository: {notPushed}. It is pushed on the next pull or save.</p>}
      <div className="content">
        <div className="tree-panel">
          <div className="tree-panel-head">
            <span className="tree-panel-title">Pages</span>
            {canEdit && (
              <div className="tree-panel-actions">
                <button type="button" className="btn small" disabled={busy} onClick={() => create("page", "")}><PlusIcon />New page</button>
                <button type="button" className="btn small" disabled={busy} onClick={() => create("folder", "")}><FolderPlusIcon />New folder</button>
              </div>
            )}
          </div>
          {tree.data && (
            <ContentTree
              ws={ws}
              tree={tree.data.tree}
              current={path}
              marks={tree.data.audiences}
              menu={menu}
              onMove={canEdit && !busy ? (node, folder) => move(node, childOf(folder, nameOf(node.path))) : undefined}
            />
          )}
        </div>
        {!path && tree.data && (
          <div className="empty-state content-empty">
            <FileTextIcon className="icon empty-icon" />
            <p className="muted">{tree.data.tree.length ? "Pick a page to open it." : "This workspace has no guides yet."}</p>
          </div>
        )}
        {/* Once the tree says whether the page is closed to the caller; without it, the hub still refuses the save. */}
        {path && workspace.data && gitKnown && (tree.data || tree.error) && (
          <PageEditor
            key={`${ws}/${path}`}
            ws={ws}
            path={path}
            canEdit={canEdit}
            closed={canEdit && isClosed(tree.data?.tree ?? [], path)}
            // Once the endpoints are known, so an api: link never shows as unknown while they load.
            known={endpoints.data || endpoints.error ? known : undefined}
            onDirty={setDirty}
            onSaved={tree.reload}
          />
        )}
      </div>
      {limiting && <FolderEditorsDialog ws={ws} folder={limiting.path} title={limiting.title} onClose={() => setLimiting(undefined)} onSaved={tree.reload} />}
    </Screen>
  );
}

interface EditorProps {
  ws: string;
  path: string;
  /** The caller is an editor of the workspace. */
  canEdit: boolean;
  /** UC-004: the folder's editors leave the caller out. */
  closed: boolean;
  /** The workspace's endpoints (endpointKey); undefined while they load. */
  known?: ReadonlySet<string>;
  onDirty(dirty: boolean): void;
  onSaved(): void;
}

function PageEditor({ ws, path, canEdit: isEditor, closed, known, onDirty, onSaved }: EditorProps) {
  const canEdit = isEditor && !closed;
  /** The page as the hub has it: what the draft was made on. */
  const [page, setPage] = useState<Guide>();
  const [draft, setDraft] = useState("");
  /** AC3: the version someone saved meanwhile. */
  const [theirs, setTheirs] = useState<Guide>();
  /** US-H7.7/AC3: the repository changed the same lines: its text and the user's. */
  const [conflict, setConflict] = useState<GuideConflict>();
  /** US-H7.7/AC4: the last save was committed but not pushed, with why. */
  const [notPushed, setNotPushed] = useState<string>();
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Another version of the file gets a new editor (its line ends may differ). */
  const [shown, setShown] = useState(0);
  const [picked, setMode] = useState<"write" | "preview">("write");
  // The folder may close while the page is open.
  const mode = canEdit ? picked : "preview";
  /** UC-004/AC10: who edits the page, when the caller doesn't. */
  const editors = useLoad(async () => (closed ? getFolderEditors(ws, parentOf(path)) : undefined), [ws, path, closed]);

  const dirty = page !== undefined && draft !== page.text;
  useLayoutEffect(() => onDirty(dirty), [dirty, onDirty]);
  useLayoutEffect(() => () => onDirty(false), [onDirty]);

  function show(g: Guide) {
    setPage(g);
    setDraft(g.text);
    setTheirs(undefined);
    setConflict(undefined);
    setError(undefined);
    setShown((n) => n + 1);
  }

  useEffect(() => {
    let live = true;
    getGuide(ws, path).then(
      (g) => { if (live) show(g); },
      (e: unknown) => { if (live) setError(messageOf(e)); },
    );
    return () => { live = false; };
  }, [ws, path]);

  /** AC3: the draft on the version it was made on, or (keep mine) on the one the editor was just told about. */
  async function save(on: Guide) {
    const text = draft;
    setBusy(true);
    setError(undefined);
    setSaved(false);
    try {
      const done = await saveGuide(ws, path, text, on.version);
      setPage({ ...on, text, title: done.title, version: done.version });
      setTheirs(undefined);
      setSaved(true);
      setNotPushed(unpushed(done));
      onSaved();
    } catch (e) {
      const clash = conflictOf(e);
      if (clash) {
        // US-H7.7/AC3: the hub now holds the repository's version: the resolved text is saved on it.
        setConflict(clash);
        if (clash.remote !== null && clash.version !== null) setPage({ ...on, text: clash.remote, version: clash.version });
      } else if (e instanceof ApiError && e.status === 409 && e.body.repository === undefined) {
        await getGuide(ws, path).then(setTheirs, (failed: unknown) => setError(messageOf(failed)));
      } else {
        setError(messageOf(e));
      }
    } finally {
      setBusy(false);
    }
  }

  /** US-H7.7/AC3: the resolved text was saved on the repository's version. */
  function resolved(done: GuideSaved, saved: string) {
    setPage((p) => p && { ...p, text: saved, title: done.title, version: done.version });
    setDraft(saved);
    setConflict(undefined);
    setSaved(true);
    setNotPushed(unpushed(done));
    onSaved();
  }

  const text = useDeferredValue(draft);
  const front = useMemo(() => parseFrontmatter(text), [text]);
  // US-H7.3/AC5: a link in the preview opens its page in the editor.
  const links = useGuideLinks(ws, path, text, known);
  const plugins = useMemo<Options["remarkPlugins"]>(
    () => (known ? [[guideMarkdown, { ws, endpoints: known, editor: canEdit, links, pageUrl: (p: string) => contentUrl(ws, p), page: path }]] : undefined),
    [ws, known, canEdit, links, path],
  );
  // US-H7.4/AC5: a pasted or dropped file goes next to the page (API-GUIDE-ASSET-UPLOAD); the editor inserts its link.
  const upload = useCallback(async (file: File): Promise<Uploaded | undefined> => {
    setError(undefined);
    try {
      const { link } = await uploadGuideAsset(ws, path, file);
      const label = (file.name.replace(/\.[^.]*$/, "") || "image").replace(/[[\]\\]/g, "");
      return { image: file.type.startsWith("image/"), label, link };
    } catch (e) {
      setError(messageOf(e));
      return undefined;
    }
  }, [ws, path]);

  // US-H7.4/AC2: an image next to the page, as the preview loads it.
  const assetUrl = useCallback((src: string): string => {
    const asset = assetPathOf(path, src);
    return asset ? guideAssetUrl(ws, asset) : src;
  }, [ws, path]);

  const canSave = canEdit && dirty && !busy && theirs === undefined && conflict === undefined;
  if (!page) return error ? <p className="error" role="alert">{error}</p> : <p className="loading">Loading…</p>;
  return (
    <section className="page-editor" aria-label={page.title}>
      <div className="editor-bar">
        <code className="path-chip">{page.path}.md</code>
        <div className="editor-bar-right">
          {canEdit && (
            <div className="cb-switch" role="group" aria-label="View">
              {(["write", "preview"] as const).map((m) => (
                <button key={m} type="button" className={mode === m ? "on" : undefined} aria-pressed={mode === m} onClick={() => setMode(m)}>{m === "write" ? "Write" : "Preview"}</button>
              ))}
            </div>
          )}
          {dirty && <span className="editor-status dirty"><span className="status-dot" aria-hidden="true" />Unsaved changes</span>}
          {!dirty && saved && <span className="editor-status ok" role="status"><span className="status-dot" aria-hidden="true" />Saved.</span>}
          {canEdit ? (
            <button type="button" className="btn primary" disabled={!canSave} onClick={() => void save(page)}><SaveIcon />Save</button>
          ) : <span className="pill">read-only</span>}
        </div>
      </div>
      {closed && editors.data?.effective && (
        <p className="muted" role="note">Only {editorsText(editors.data.effective)} edit <code>{editors.data.from}</code>.</p>
      )}
      {closed && editors.error && <p className="error" role="alert">{editors.error}</p>}
      {theirs && (
        <div className="banner warn" role="alert">
          Changed by {theirs.updatedBy?.name || theirs.updatedBy?.email || "someone"} since you opened it. Your changes are not saved yet.
          <button type="button" className="btn small" disabled={busy} onClick={() => show(theirs)}>Reload theirs</button>
          <button type="button" className="btn small danger" disabled={busy} onClick={() => void save(theirs)}>Keep mine</button>
        </div>
      )}
      {conflict && <ConflictView ws={ws} path={path} conflict={conflict} onResolved={resolved} onDiscard={() => show(page)} />}
      {notPushed && (
        <p className="banner warn" role="status">
          Saved in the hub but not pushed to the repository: {notPushed}. It is pushed on the next pull or save.
        </p>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <FrontmatterPanel text={draft} readOnly={!canEdit} onChange={setDraft} />
      {canEdit && (
        // Hidden, not closed, during the preview: the cursor and the undo history stay.
        <div hidden={mode !== "write"}>
          <Suspense fallback={<p className="loading">Loading…</p>}>
            <MarkdownEditor key={shown} value={draft} onChange={setDraft} onSave={() => { if (canSave) void save(page); }} assetUrl={assetUrl} upload={upload} />
          </Suspense>
        </div>
      )}
      {mode === "preview" && (
        <article className="doc preview-pane" aria-label="Preview">
          <h1>{front.keys.title ?? page.title}</h1>
          {plugins && <Markdown text={text.slice(front.bodyStart)} remarkPlugins={plugins} components={components} />}
        </article>
      )}
    </section>
  );
}
