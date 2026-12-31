// The guide endpoints as the docs portal calls them (US-H2.1). Each function names the endpoint it calls (AGENTS.md).
import type { TextQuote } from "@beepost-hub/format";
import { enc, filePath, send, type GroupListed } from "../api";

/** editable: false in a folder whose editors leave the caller out (UC-004). */
export interface GuidePage { kind: "page"; path: string; title: string; order?: number; editable?: false }
/** page: the folder's own page (its index.md or README.md), not among its children (US-H7.3). */
export interface GuideGroup { kind: "group"; path: string; title: string; order?: number; page?: string; editable?: false; children: GuideNode[] }
export type GuideNode = GuidePage | GuideGroup;
export interface Guide {
  path: string;
  title: string;
  order?: number;
  /** The Markdown after the frontmatter. */
  body: string;
  /** The whole file: what an edit is made on. */
  text: string;
  version: string;
  updatedAt: string;
  updatedBy: { email: string; name: string } | null;
}
export interface Endpoint { method: string; path: string; name: string; collection: string; file: string }

const guidesUrl = (ws: string): string => `/api/workspaces/${enc(ws)}/guides`;

// API-GUIDE-TREE — the tree, and the effective audience of each folder and page that isn't members (US-H5.2/AC5)
export async function getGuideTree(ws: string): Promise<{ tree: GuideNode[]; audiences: Record<string, Audience> }> {
  const data = (await (await send("GET", guidesUrl(ws))).json()) as { tree: GuideNode[]; audiences?: Record<string, Audience> };
  return { tree: data.tree, audiences: data.audiences ?? {} };
}

/**
 * UC-004: who edits a guide folder: its own groups (null: no limit of its own), the ones that count (null: every editor;
 * none: owners only) and the folder those come from.
 */
export interface FolderEditors { folder: string; own: GroupListed[] | null; effective: GroupListed[] | null; from: string | null }

const folderEditorsUrl = (ws: string, folder: string): string => `/api/workspaces/${enc(ws)}/guide-editors?folder=${enc(folder)}`;

// API-FOLDER-EDITORS-GET
export async function getFolderEditors(ws: string, folder: string): Promise<FolderEditors> {
  return (await send("GET", folderEditorsUrl(ws, folder))).json() as Promise<FolderEditors>;
}

// API-FOLDER-EDITORS-SET — groups: the group ids, or null to remove the folder's limit
export async function setFolderEditors(ws: string, folder: string, groups: string[] | null): Promise<FolderEditors> {
  return (await send("PUT", folderEditorsUrl(ws, folder), { json: { groups } })).json() as Promise<FolderEditors>;
}

/** git: what became of its commit; removed: of the one that takes it out of its old repository (H14.6). */
export interface GuideMoved { kind: "page" | "folder"; from: string; to: string; git?: GuideGit; removed?: GuideGit }

// API-GUIDE-MOVE — renames or moves a page, or a folder and all it holds; its audience settings follow (US-H5.2). kind:
// which of the two, when a page and a folder share the path (US-H7.2)
export async function moveGuide(ws: string, from: string, to: string, kind?: "page" | "folder"): Promise<GuideMoved> {
  return (await send("POST", `${guidesUrl(ws)}/move`, { json: { from, to, kind } })).json() as Promise<GuideMoved>;
}

// API-GUIDE-CREATE — a new page, or a new folder with its index.md, in the folder `parent` ("" is the top); the hub names
// it after its title and answers the page it wrote (US-H7.2)
export async function createGuide(ws: string, input: { kind: "page" | "folder"; parent: string; title: string }): Promise<{ path: string; title: string; version: string }> {
  return (await send("POST", guidesUrl(ws), { json: input })).json() as Promise<{ path: string; title: string; version: string }>;
}

// API-GUIDE-DELETE — a page to the trash; changed since `version`: ApiError 409 (US-H7.2)
export async function deleteGuide(ws: string, path: string, version: string): Promise<void> {
  await send("DELETE", `${guidesUrl(ws)}/${filePath(path)}?kind=page`, { headers: { "if-match": `"${version}"` } });
}

// API-GUIDE-DELETE — an empty folder; it holds more than its own page: ApiError 409 (US-H7.2)
export async function deleteGuideFolder(ws: string, path: string): Promise<void> {
  await send("DELETE", `${guidesUrl(ws)}/${filePath(path)}?kind=folder`);
}

/** Where a guide's link leads: a page at an anchor, or an operation that only an OpenAPI file in the guides has (its path). */
export type GuideLink = { kind: "page"; path: string; anchor?: string } | { kind: "operation"; path: string };

// API-GUIDE-LINKS — by link, as written in `page`; one that leads to nothing is left out (US-H7.3)
export async function resolveGuideLinks(ws: string, page: string, hrefs: string[]): Promise<Record<string, GuideLink>> {
  return ((await (await send("POST", `${guidesUrl(ws)}/links`, { json: { page, hrefs } })).json()) as { links: Record<string, GuideLink> }).links;
}

// Audiences (US-H5.2)

export type Audience = "members" | "groups" | "public";
export type AudienceChoice = Audience | "inherit";
/** What an audience is set on, as the request names it. */
export type AudienceTarget = { guides: "all" } | { page: string } | { folder: string } | { api: string } | { api: string; tag: string } | { api: string; endpoint: string };
/** The same target as the hub answers it. */
export type Target =
  | { type: "guides" }
  | { type: "page" | "folder"; path: string }
  | { type: "api"; api: string }
  | { type: "tag" | "endpoint"; api: string; path: string };
export interface AudienceSetting { audience: Audience; groups: { id: string; name: string }[] }
/** US-H5.5: a page's, folder's or API's slug, and whether it set it itself (else from its file or collection name). */
export interface PageSlug { slug: string; own: boolean }
/**
 * own: set on the target (null: inherits); from: where the effective one comes from (null: the default, members).
 * US-H5.5: slug (pages, folders, APIs) and the page's public URL (null where there is none).
 * US-H12.3: pages: on all guides, how many pages take their audience.
 */
export interface AudienceView {
  target: Target; own: AudienceSetting | null; effective: AudienceSetting; from: Target | null; publicDocs: boolean; canSet: boolean;
  slug?: PageSlug | null; url?: string | null; pages?: number;
}
/** What a slug is set on. */
export type SlugTarget = { page: string } | { folder: string } | { api: string };

// API-PAGE-SLUG-SET — slug null: back to the name's
export async function setSlug(ws: string, target: SlugTarget, slug: string | null): Promise<{ slug: PageSlug; url: string | null }> {
  return (await send("PUT", `/api/workspaces/${enc(ws)}/slug`, { json: { ...target, slug } })).json() as Promise<{ slug: PageSlug; url: string | null }>;
}

const audienceUrl = (ws: string): string => `/api/workspaces/${enc(ws)}/audience`;

// API-AUDIENCE-GET
export async function getAudience(ws: string, target: AudienceTarget): Promise<AudienceView> {
  const q = new URLSearchParams(target as Record<string, string>).toString();
  return (await send("GET", `${audienceUrl(ws)}?${q}`)).json() as Promise<AudienceView>;
}

// API-AUDIENCE-SET — groups: the group ids of a groups audience
export async function setAudience(ws: string, target: AudienceTarget, audience: AudienceChoice, groups?: string[]): Promise<AudienceView> {
  return (await send("PUT", audienceUrl(ws), { json: { ...target, audience, ...(groups ? { groups } : {}) } })).json() as Promise<AudienceView>;
}

// API-GUIDE-GET
export async function getGuide(ws: string, path: string): Promise<Guide> {
  return (await send("GET", `${guidesUrl(ws)}/${filePath(path)}`)).json() as Promise<Guide>;
}

// API-GUIDE-SAVE — If-Match: the version the edit was made on; someone saved since: ApiError 409
/** US-H7.7: what became of a save's commit, on a workspace with a git repo (AC4: kept with the push's error). */
export interface GuideGit { commit: string | null; pushed: boolean; error?: string }
export interface GuideSaved { path: string; title: string; version: string; git?: GuideGit }
/**
 * US-H7.7/AC3: API-GUIDE-SAVE's 409 when the repository changed the same lines: the page's text there (now the hub's) and
 * its version, to save the resolved text on, and the text that was sent.
 */
export interface GuideConflict { path: string | null; remote: string | null; mine: string | null; version: string | null }

export async function saveGuide(ws: string, path: string, text: string, version: string): Promise<GuideSaved> {
  const res = await send("PUT", `${guidesUrl(ws)}/${filePath(path)}`, { body: text, headers: { "content-type": "text/markdown", "if-match": `"${version}"` } });
  return res.json() as Promise<GuideSaved>;
}

const assetsUrl = (ws: string): string => `/api/workspaces/${enc(ws)}/guide-assets`;

// API-GUIDE-ASSET — an image or a file of the guides folder, by its path from the docs root (US-H7.4/AC2)
export const guideAssetUrl = (ws: string, path: string): string => `${assetsUrl(ws)}/${filePath(path)}`;

/** The extension a pasted file gets from its type when its name has none the hub serves. */
const ASSET_EXT: Record<string, string> = {
  "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg", "application/pdf": "pdf",
};

// API-GUIDE-ASSET-UPLOAD — a pasted or dropped file, next to page `page` (`assets/<name>`); its path and the link to
// write in the page (US-H7.4/AC5)
export async function uploadGuideAsset(ws: string, page: string, file: File): Promise<{ path: string; link: string }> {
  const own = file.name || "image";
  const ext = ASSET_EXT[file.type];
  const name = ext && !/\.(?:png|jpe?g|gif|webp|svg|pdf)$/i.test(own) ? `${own}.${ext}` : own;
  const res = await send("POST", `${assetsUrl(ws)}?page=${enc(page)}&name=${enc(name)}`, { body: file, headers: { "content-type": file.type || "application/octet-stream" } });
  return res.json() as Promise<{ path: string; link: string }>;
}

// API-GUIDE-ENDPOINTS
export async function listEndpoints(ws: string): Promise<Endpoint[]> {
  return ((await (await send("GET", `/api/workspaces/${enc(ws)}/endpoints`)).json()) as { endpoints: Endpoint[] }).endpoints;
}

// Comments (US-H6.1)

/** The page a thread is on. */
export type CommentTarget =
  | { kind: "guide"; path: string }
  | { kind: "apiref"; api: string; tag?: string; endpoint?: string }
  | { kind: "notebook"; collection: string; file: string };
/** text: Markdown, shown with comments/CommentText; "" when deleted (a first comment whose replies are kept). */
export interface Comment {
  id: string;
  author: { id: string; name: string } | null;
  text: string;
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
  /** US-H6.5: the users the text mentions (`@[<id>]`), with their current names. */
  mentions?: { id: string; name: string }[];
}
/** US-H6.2: the passage a thread is about (comments/anchor.ts makes one); cell: the doc cell's index, on a notebook only. */
export type CommentAnchor = TextQuote & { cell?: number };
/** US-H6.4: who sees a thread: the workspace's members only, or everyone who may comment on the page. */
export type ThreadVisibility = "members" | "shared";
/** US-H6.3: who resolved a thread and when; both null when it isn't resolved. */
export interface CommentResolution { resolvedBy: { id: string; name: string } | null; resolvedAt: string | null }
/** outdated: the anchor's quote is no longer on the page. anchor null: the thread is on the whole page. */
export interface CommentThread extends CommentResolution {
  id: string;
  createdAt: string;
  state: "open" | "outdated" | "resolved";
  visibility: ThreadVisibility;
  anchor: CommentAnchor | null;
  comments: Comment[];
}

const commentsUrl = (ws: string): string => `/api/workspaces/${enc(ws)}/comments`;

// API-COMMENT-LIST — resolved: the resolved threads too
export async function listComments(ws: string, target: CommentTarget, resolved = false): Promise<CommentThread[]> {
  const q = new URLSearchParams({ ...(target as Record<string, string>), ...(resolved ? { resolved: "1" } : {}) }).toString();
  return ((await (await send("GET", `${commentsUrl(ws)}?${q}`)).json()) as { threads: CommentThread[] }).threads;
}

/** The pages US-H6.6 counts threads for: the guides, an API's overview and endpoints, or a collection's notebooks. */
export type CommentTree = { kind: "guide" } | { kind: "apiref"; api: string } | { kind: "notebook"; collection: string };

// API-COMMENT-COUNTS — the open threads by page: a guide's path, "METHOD /path" ("" the API's overview) or a notebook's file
export async function getCommentCounts(ws: string, tree: CommentTree): Promise<Record<string, number>> {
  const q = new URLSearchParams(tree as Record<string, string>).toString();
  return ((await (await send("GET", `${commentsUrl(ws)}/counts?${q}`)).json()) as { counts: Record<string, number> }).counts;
}

/** Where someone is mentioned: in a thread, or in a new one on a page. */
export type MentionPlace = { thread: string } | { target: CommentTarget; visibility?: ThreadVisibility };
/** email: left out for a group reader. */
export interface Mentionable { id: string; name: string; email?: string }

// API-MENTION-SUGGEST — who may read that thread and whose name or email starts with q (US-H6.5)
export async function suggestMentions(ws: string, at: MentionPlace, q: string): Promise<Mentionable[]> {
  const place = "thread" in at ? { thread: at.thread } : { ...at.target, ...(at.visibility ? { visibility: at.visibility } : {}) };
  const query = new URLSearchParams({ ...(place as Record<string, string>), q }).toString();
  return ((await (await send("GET", `/api/workspaces/${enc(ws)}/mentions?${query}`)).json()) as { users: Mentionable[] }).users;
}

// API-COMMENT-CREATE — on a page (target), or a passage of it (anchor): a new thread, members-only unless shared; in a
// thread: a reply
export async function createComment(ws: string, at: { target: CommentTarget; anchor?: CommentAnchor; visibility?: ThreadVisibility } | { thread: string }, text: string): Promise<Comment & { thread: string }> {
  return (await send("POST", commentsUrl(ws), { json: { ...at, text } })).json() as Promise<Comment & { thread: string }>;
}

// API-COMMENT-UPDATE
export async function updateComment(ws: string, id: string, text: string): Promise<Comment & { thread: string }> {
  return (await send("PATCH", `${commentsUrl(ws)}/${enc(id)}`, { json: { text } })).json() as Promise<Comment & { thread: string }>;
}

// API-COMMENT-RESOLVE — resolved false reopens the thread
export async function resolveThread(ws: string, thread: string, resolved: boolean): Promise<CommentResolution & { id: string; state: "open" | "resolved" }> {
  return (await send("PATCH", `${commentsUrl(ws)}/threads/${enc(thread)}`, { json: { resolved } })).json() as Promise<CommentResolution & { id: string; state: "open" | "resolved" }>;
}

// API-COMMENT-DELETE
export async function deleteComment(ws: string, id: string): Promise<void> {
  await send("DELETE", `${commentsUrl(ws)}/${enc(id)}`);
}

// Workspace comment list (US-H6.7)

export type ThreadState = "open" | "outdated" | "orphaned" | "resolved";
/**
 * title: the page's. target null for an orphaned thread, whose page is gone: it has none to open and is read-only, with all
 * its comments here; title is then what the page was called, null when unknown (US-H6.7/AC2).
 */
export interface InboxThread extends CommentResolution {
  id: string;
  createdAt: string;
  state: ThreadState;
  visibility: ThreadVisibility;
  anchor: CommentAnchor | null;
  target: CommentTarget | null;
  title: string | null;
  last: Comment;
  comments?: Comment[];
}

// API-COMMENT-INBOX — state: one state only (default: every thread but resolved); mine: the caller started it, replied
// to it or is @mentioned in it; offset: paging, 50 a page
export async function listInbox(ws: string, opts: { state?: ThreadState; mine?: boolean; offset?: number } = {}): Promise<{ threads: InboxThread[]; more: boolean }> {
  const q = new URLSearchParams({
    ...(opts.state ? { state: opts.state } : {}),
    ...(opts.mine ? { mine: "1" } : {}),
    ...(opts.offset ? { offset: String(opts.offset) } : {}),
  }).toString();
  return (await send("GET", `${commentsUrl(ws)}/inbox${q ? `?${q}` : ""}`)).json() as Promise<{ threads: InboxThread[]; more: boolean }>;
}

// API-HUB-CONFIG — the Copy page menu's settings: aiLinks false (HUB_AI_LINKS=off) hides the assistants (US-H2.4/AC6)
// envSetupRole: who sets up an environment in SCR-BEEPOST-TOOL (HUB_ENV_SETUP_ROLE)
export interface HubConfig { aiLinks: boolean; envSetupRole?: "editor" | "owner" }
export async function getHubConfig(): Promise<HubConfig> {
  return (await send("GET", "/api/hub/config")).json() as Promise<HubConfig>;
}

// API-MELAIO-OPEN — a one-time melaio:// link to the page's requests; page: the page URL's tail after /w/<ws>/ (US-H2.4/AC4)
export async function openInMelaio(ws: string, page: string): Promise<{ link: string; count: number }> {
  return (await send("POST", `/api/workspaces/${enc(ws)}/melaio-open`, { json: { page } })).json() as Promise<{ link: string; count: number }>;
}
