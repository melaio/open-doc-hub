// The hub's API as the web UI calls it (US-H1.6). Each function names the endpoint it calls (AGENTS.md "Correlation
// IDs"); a write sends the session's CSRF token, which API-AUTH-LOGIN and API-AUTH-ME answer.
import type { NotebookFile, NotebookKind } from "@beepost-hub/format";
import type { ReqData, RunResult } from "./model";
import type { CommentTarget } from "./portal/api";

export type Role = "viewer" | "editor" | "owner";
export const ROLES: readonly Role[] = ["viewer", "editor", "owner"];

export interface User { id: string; email: string; name: string; admin: boolean; disabled: boolean; createdAt: string }
/** US-H5.3: a hub user outside a workspace who reads the docs its audiences share with their groups. */
export type Access = Role | "reader";
/** role: the caller's role in it (an org admin is owner everywhere); `reader` for a group reader (US-H5.3). */
export interface Workspace { name: string; createdAt: string; role: Access | null }
export interface Collection { workspace: string; name: string; createdAt: string }
export interface NotebookListed {
  id: string;
  file: string;
  kind: NotebookKind;
  name: string;
  version: string;
  updatedAt: string;
  updatedBy: { email: string; name: string } | null;
}
export interface Member { id: string; email: string; name: string; role: Role }
export interface UserPatch { name?: string; email?: string; password?: string; disabled?: boolean; admin?: boolean }
/** Where a user has access (API-USER-WORKSPACES). */
export interface UserAccess { workspaces: { name: string; role: Role }[]; tokens: number }
/**
 * A trashed item (API-TRASH-LIST); `workspace` is its workspace's name. US-H4.6: a notebook's or guide's `name` is its
 * path; it also has who deleted it and whether the caller may delete it forever.
 */
export interface TrashItem {
  id: string;
  kind: "workspace" | "collection" | "notebook" | "guide";
  name: string;
  workspace: string;
  deletedAt: string;
  purgeAt: string;
  path?: string;
  collection?: string;
  deletedBy?: { email: string; name: string } | null;
  canPurge?: boolean;
}
/** A variable of an env notebook as API-ENV-LIST shows it: never its value. */
export interface EnvVar { name: string; profile?: string; secret: boolean; set: boolean }
/** An env notebook of a workspace (API-ENV-LIST); stale: stored secrets its file no longer names. */
export interface EnvListed { collection: string; file: string; name: string; profiles: { id: string; name: string }[]; vars: EnvVar[]; stale: { name: string; profile?: string; set: boolean }[] }
/** A workspace-shared variable (API-WSENV-LIST); a plain one with its value, a secret one never. */
export interface SharedVar { name: string; secret: boolean; set: boolean; value?: string }
/** One reveal of a secret (API-SECRET-HISTORY); never its value. */
export interface Reveal { at: string; user: { email: string; name: string } | null; collection: string; env: string; profile?: string; variable: string }
/** US-H5.1: an org-wide group (API-GROUP-LIST); `members`, its member count, for an org admin only. */
export interface GroupListed { id: string; name: string; members?: number }
export interface GroupMember { id: string; email: string; name: string; disabled: boolean }
/** A group with its members (API-GROUP-GET). */
export interface Group { id: string; name: string; members: GroupMember[] }
/** An API token as API-TOKEN-LIST shows it: never its secret. role `reader` is a shared-only token (H13). */
export interface TokenInfo { id: string; name: string; workspace: string; role: Access; createdAt: string; lastUsedAt: string | null }

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly body: Record<string, unknown> = {}) {
    super(message);
  }
}

let csrf: string | undefined;
export const setCsrf = (token: string | undefined): void => {
  csrf = token;
};

export interface SendInit { json?: unknown; body?: BodyInit; headers?: Record<string, string>; signal?: AbortSignal }

/** One call to the hub; an answer that isn't 2xx throws an ApiError with the hub's `error` message. */
export async function send(method: string, url: string, init: SendInit = {}): Promise<Response> {
  const headers: Record<string, string> = { ...init.headers };
  if (method !== "GET" && method !== "HEAD" && csrf) headers["x-csrf-token"] = csrf;
  let body = init.body;
  if (init.json !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(init.json);
  }
  const res = await fetch(url, { method, headers, body, credentials: "same-origin", signal: init.signal });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    throw new ApiError(res.status, typeof data.error === "string" ? data.error : `${res.status} ${res.statusText}`, data);
  }
  return res;
}

const json = async <T,>(res: Promise<Response>): Promise<T> => (await res).json() as Promise<T>;

export const enc = encodeURIComponent;
/** A notebook's path inside its collection, each segment encoded. */
export const filePath = (file: string): string => file.split("/").map(enc).join("/");
const wsUrl = (ws: string): string => `/api/workspaces/${enc(ws)}`;
export const colUrl = (ws: string, col: string): string => `${wsUrl(ws)}/collections/${enc(col)}`;

// Sign-in

// API-AUTH-LOGIN
export async function login(email: string, password: string): Promise<User> {
  const out = await json<{ user: User; csrfToken: string }>(send("POST", "/api/auth/login", { json: { email, password } }));
  setCsrf(out.csrfToken);
  return out.user;
}

// API-AUTH-ME
export async function me(): Promise<User> {
  const out = await json<{ user: User; csrfToken?: string }>(send("GET", "/api/auth/me"));
  setCsrf(out.csrfToken);
  return out.user;
}

// API-AUTH-LOGOUT
export async function logout(): Promise<void> {
  await send("POST", "/api/auth/logout");
  setCsrf(undefined);
}

// Workspaces and collections

// API-WORKSPACE-LIST
export const listWorkspaces = async (): Promise<Workspace[]> =>
  (await json<{ workspaces: Workspace[] }>(send("GET", "/api/workspaces"))).workspaces;

// API-WORKSPACE-CREATE
export const createWorkspace = (name: string): Promise<Workspace> => json(send("POST", "/api/workspaces", { json: { name } }));

/** US-H7.8 (API-WORKSPACE-OVERVIEW): what a workspace holds. */
export interface Overview {
  workspace: string;
  guides: { pages: number; folders: number };
  collections: number;
  apis: { collection: string; title: string; version: string; syncedAt: string }[];
  endpoints: number;
  members: { total: number; owner: number; editor: number; viewer: number };
  trash: number;
  /** US-H9.1/AC5: every 👍 and 👎, and the comments still open. */
  feedback: { up: number; down: number; open: number };
}

// API-WORKSPACE-OVERVIEW
export const getOverview = (ws: string): Promise<Overview> => json(send("GET", `${wsUrl(ws)}/overview`));

/** US-H9.1: what a page's feedback is about: a guide's path, or an API ("billing") or endpoint ("billing GET /v1/carts"). */
export interface FeedbackTarget { kind: "guide" | "api"; path: string }
export interface FeedbackEntry {
  id: string;
  target: FeedbackTarget;
  helpful: boolean;
  comment: string | null;
  status: "open" | "done";
  at: string;
  user: { email: string; name: string } | null;
}
export interface FeedbackPage { target: FeedbackTarget; up: number; down: number; comments: number; last: string }

// API-FEEDBACK-SEND — the caller's vote on a page, with an optional comment; it replaces their earlier one
export async function sendFeedback(ws: string, body: { target: FeedbackTarget; helpful: boolean; comment?: string }): Promise<void> {
  await send("POST", `${wsUrl(ws)}/feedback`, { json: body });
}

// API-FEEDBACK-LIST — the rated pages, the most 👎 first, and the comments of one status (or all)
export const listFeedback = (ws: string, status?: "open" | "done"): Promise<{ pages: FeedbackPage[]; entries: FeedbackEntry[] }> =>
  json(send("GET", `${wsUrl(ws)}/feedback${status ? `?status=${status}` : ""}`));

// API-FEEDBACK-UPDATE — marks a comment done, or open again
export async function setFeedbackStatus(ws: string, id: string, status: "open" | "done"): Promise<void> {
  await send("PATCH", `${wsUrl(ws)}/feedback/${enc(id)}`, { json: { status } });
}

/** US-H9.2: the pages with links that lead to nothing, and how many pages were checked. */
export interface LinkReport { checked: number; pages: { path: string; title: string; links: string[] }[] }

// API-LINK-REPORT — the guides' broken links
export const linkReport = (ws: string): Promise<LinkReport> => json(send("GET", `${wsUrl(ws)}/link-report`));

// API-INSIGHT-VIEW — one more view of a guide or API Reference page
export async function recordView(ws: string, target: FeedbackTarget): Promise<void> {
  await send("POST", `${wsUrl(ws)}/views`, { json: { target } });
}

/** US-H9.3: the last days' page views and the searches that found nothing. */
export interface InsightReport {
  days: number;
  views: number;
  daily: { day: string; views: number }[];
  pages: { target: FeedbackTarget; views: number }[];
  misses: { query: string; count: number }[];
}

// API-INSIGHT-REPORT — the last days' views and the searches that found nothing
export const insightReport = (ws: string, days = 30): Promise<InsightReport> => json(send("GET", `${wsUrl(ws)}/insights?days=${days}`));

/** US-H10.3: the hub's own logo (https URL or image data URL) and favicon (image data URL); null: Open Doc Hub's. */
export interface HubBrand { logo: string | null; favicon: string | null; updatedAt: string | null }

// API-HUBBRAND-GET — the hub's logo and favicon, for anyone
export const getHubBrand = (): Promise<HubBrand> => json(send("GET", "/api/hub/brand"));

// API-HUBBRAND-SET — both at once (org admins)
export const setHubBrand = (brand: Omit<HubBrand, "updatedAt">): Promise<HubBrand> => json(send("PUT", "/api/hub/brand", { json: brand }));

/** US-H10.2: a workspace's logo (https URL or image data URL), favicon (image data URL), site name and colour; null: the hub's default. */
export interface Brand { color: string | null; logo: string | null; favicon: string | null; title: string | null; updatedAt: string | null }

// API-BRAND-GET — the workspace's brand
export const getBrand = (ws: string): Promise<Brand> => json(send("GET", `${wsUrl(ws)}/brand`));

// API-BRAND-SET — the whole brand at once (owners)
export const setBrand = (ws: string, brand: Omit<Brand, "updatedAt">): Promise<Brand> =>
  json(send("PUT", `${wsUrl(ws)}/brand`, { json: brand }));

// API-COLLECTION-LIST
export const listCollections = async (ws: string): Promise<Collection[]> =>
  (await json<{ collections: Collection[] }>(send("GET", `${wsUrl(ws)}/collections`))).collections;

// API-COLLECTION-CREATE
export const createCollection = (ws: string, name: string): Promise<Collection> =>
  json(send("POST", `${wsUrl(ws)}/collections`, { json: { name } }));

/** US-H5.5: a workspace's public site: its slug (null: none yet), whether it set it itself, and the site's URL. US-H12.5: domain, its own one. */
export interface SiteSlug { slug: string | null; own: boolean; domain?: string | null; url: string | null; publicDocs: boolean; canSet: boolean }
/** US-H5.6: an audience as the history keeps it (a group's name null once it is deleted); null: none of its own. */
export type AudienceValue = { audience: string; groups: { id: string; name: string | null }[] };
/** US-H5.6: a slug as the history keeps it: the one in use and whether it was the target's own. */
export type SlugValue = { slug: string | null; own: boolean };
/** US-H5.6 (API-PUBLISH-HISTORY): one audience, slug or site slug change. */
export interface PublishEntry {
  at: string;
  user: { email: string; name: string; disabled: boolean } | null;
  kind: "audience" | "slug" | "site";
  target: Record<string, string>;
  old: AudienceValue | SlugValue | null;
  new: AudienceValue | SlugValue | null;
}
export interface PublishPage { entries: PublishEntry[]; page: number; next: number | null }

// API-SITE-SLUG-GET
export const getSite = (ws: string): Promise<SiteSlug> => json(send("GET", `${wsUrl(ws)}/site`));

// API-SITE-SLUG-SET — slug null: back to the workspace's name
export const setSite = (ws: string, slug: string | null): Promise<SiteSlug> => json(send("PUT", `${wsUrl(ws)}/site`, { json: { slug } }));

// API-SITE-DOMAIN-SET — domain null: removes it; org admins only (US-H12.5)
export const setSiteDomain = (ws: string, domain: string | null): Promise<SiteSlug> => json(send("PUT", `${wsUrl(ws)}/site/domain`, { json: { domain } }));

// API-PUBLISH-HISTORY — who changed which audience or slug and when, newest first, 50 a page; owners only (US-H5.6)
export const publishHistory = (ws: string, page = 1): Promise<PublishPage> => json(send("GET", `${wsUrl(ws)}/publish/history?page=${page}`));

// API-WORKSPACE-UPDATE — renames the workspace; its old URL stops working (US-H3.1)
export const renameWorkspace = (ws: string, name: string): Promise<Workspace> => json(send("PATCH", wsUrl(ws), { json: { name } }));

// API-COLLECTION-UPDATE — renames a collection (US-H3.1)
export const renameCollection = (ws: string, col: string, name: string): Promise<Collection> =>
  json(send("PATCH", colUrl(ws, col), { json: { name } }));

// API-WORKSPACE-TRANSFER — that member becomes an owner, the caller an editor (US-H3.1)
export const transferWorkspace = async (ws: string, userId: string): Promise<Member[]> =>
  (await json<{ members: Member[] }>(send("POST", `${wsUrl(ws)}/transfer`, { json: { userId } }))).members;

// API-WORKSPACE-DELETE — to the trash, restorable for a while (US-H3.2)
export const deleteWorkspace = (ws: string): Promise<TrashItem> => json(send("DELETE", wsUrl(ws)));

// API-COLLECTION-DELETE — to the trash (US-H3.2)
export const deleteCollection = (ws: string, col: string): Promise<TrashItem> => json(send("DELETE", colUrl(ws, col)));

// Trash (US-H3.2)

// API-TRASH-LIST
export const listTrash = async (): Promise<TrashItem[]> => (await json<{ items: TrashItem[] }>(send("GET", "/api/trash"))).items;

// API-TRASH-RESTORE — `name`: another name when the old one is taken (ApiError 409)
export const restoreTrash = (id: string, name?: string): Promise<TrashItem> =>
  json(send("POST", `/api/trash/${enc(id)}/restore`, { json: name ? { name } : {} }));

// API-TRASH-PURGE — Delete forever
export async function purgeTrash(id: string): Promise<void> {
  await send("DELETE", `/api/trash/${enc(id)}`);
}

// Notebooks

// API-NOTEBOOK-LIST
export const listNotebooks = async (ws: string, col: string): Promise<NotebookListed[]> =>
  (await json<{ notebooks: NotebookListed[] }>(send("GET", `${colUrl(ws, col)}/notebooks`))).notebooks;

// API-NOTEBOOK-IMPORT — a Melaio `.json` file, saved under its own name
export function importNotebook(ws: string, col: string, file: File): Promise<{ file: string; name: string; kind: NotebookKind }> {
  const form = new FormData();
  form.append("file", file, file.name);
  return json(send("POST", `${colUrl(ws, col)}/notebooks?file=${enc(file.name)}`, { body: form }));
}

// API-NOTEBOOK-EXPORT — the file's exact bytes, as a download
export const exportUrl = (ws: string, col: string, file: string): string => `${colUrl(ws, col)}/export/${filePath(file)}`;

// API-NOTEBOOK-DELETE — to the trash, restorable for a while (US-H4.6)
export async function deleteNotebook(ws: string, col: string, file: string): Promise<void> {
  await send("DELETE", `${colUrl(ws, col)}/notebooks/${filePath(file)}`);
}

/** The tag of an ETag header: `"<sha>"` or `W/"<sha>"` gives `<sha>`. */
const tagOf = (etag: string | null): string => (etag ?? "").trim().replace(/^W\//, "").replace(/^"(.*)"$/, "$1");

// API-NOTEBOOK-EXPORT — the file's exact text and its version (ETag): what an edit is made on, byte for byte
export async function getNotebookText(ws: string, col: string, file: string): Promise<{ text: string; version: string }> {
  const res = await send("GET", exportUrl(ws, col, file));
  return { text: await res.text(), version: tagOf(res.headers.get("etag")) };
}

// API-NOTEBOOK-GET — the parsed notebook (an env's profiles for the run picker)
export const getNotebook = (ws: string, col: string, file: string): Promise<{ file: string; kind: NotebookKind; name: string; version: string; notebook: NotebookFile }> =>
  json(send("GET", `${colUrl(ws, col)}/notebooks/${filePath(file)}`));

// API-NOTEBOOK-SAVE — If-Match: the version the edit was made on; someone saved since: ApiError 409
export const saveNotebook = (ws: string, col: string, file: string, text: string, version: string): Promise<{ file: string; version: string }> =>
  json(send("PUT", `${colUrl(ws, col)}/notebooks/${filePath(file)}`, { body: text, headers: { "content-type": "application/json", "if-match": `"${version}"` } }));

// Env secrets and runs

/** What API-SECRET-LIST shows of a secret: never its value. */
export interface SecretInfo { name: string; profile?: string; set: boolean }

// API-SECRET-LIST
export const listSecrets = async (ws: string, col: string, file: string): Promise<SecretInfo[]> =>
  (await json<{ secrets: SecretInfo[] }>(send("GET", `${colUrl(ws, col)}/secrets/${filePath(file)}`))).secrets;

/** A secret's place in an env notebook: its name and, for a profile's variable, the profile's id. */
export interface SecretRef { name: string; profile?: string }
const refQuery = (r: SecretRef): string => `name=${enc(r.name)}${r.profile ? `&profile=${enc(r.profile)}` : ""}`;

// API-SECRET-SET — stored encrypted; the file keeps the variable empty and secret
export async function setSecret(ws: string, col: string, file: string, ref: SecretRef & { value: string }): Promise<void> {
  await send("PUT", `${colUrl(ws, col)}/secrets/${filePath(file)}`, { json: ref });
}

// API-SECRET-REVEAL — the value; the hub logs and keeps who asked (US-H3.8)
export const revealSecret = async (ws: string, col: string, file: string, ref: SecretRef): Promise<string> =>
  (await json<{ value: string }>(send("POST", `${colUrl(ws, col)}/reveal/${filePath(file)}`, { json: ref }))).value;

// API-SECRET-DELETE — removes the stored value; the variable stays in the file (US-H3.5)
export async function deleteSecret(ws: string, col: string, file: string, ref: SecretRef): Promise<void> {
  await send("DELETE", `${colUrl(ws, col)}/secrets/${filePath(file)}?${refQuery(ref)}`);
}

// API-ENV-LIST — every env notebook of the workspace, its profiles and which variables are set (US-H3.5)
export const listEnvs = async (ws: string): Promise<EnvListed[]> => (await json<{ envs: EnvListed[] }>(send("GET", `${wsUrl(ws)}/env`))).envs;

// API-WSENV-LIST — the workspace-shared variables (US-H3.6)
export const listSharedVars = async (ws: string): Promise<SharedVar[]> =>
  (await json<{ variables: SharedVar[] }>(send("GET", `${wsUrl(ws)}/env/shared`))).variables;

// API-WSENV-SET — a workspace variable every run gets under its env (US-H3.6)
export async function setSharedVar(ws: string, name: string, value: string, secret: boolean): Promise<void> {
  await send("PUT", `${wsUrl(ws)}/env/shared/${enc(name)}`, { json: { value, secret } });
}

// API-WSENV-DELETE (US-H3.6)
export async function deleteSharedVar(ws: string, name: string): Promise<void> {
  await send("DELETE", `${wsUrl(ws)}/env/shared/${enc(name)}`);
}

// API-SECRET-HISTORY — who revealed which secret and when, for owners (US-H3.8)
export async function secretHistory(ws: string, filter: { variable?: string; user?: string } = {}): Promise<Reveal[]> {
  const q = new URLSearchParams();
  if (filter.variable) q.set("variable", filter.variable);
  if (filter.user) q.set("user", filter.user);
  const query = q.toString();
  return (await json<{ reveals: Reveal[] }>(send("GET", `${wsUrl(ws)}/env/history${query ? `?${query}` : ""}`))).reveals;
}

// API-RUN-START — runs a request or flow notebook with an env notebook and one of its profiles; `request`: a request's
// unsaved changes (SCR-BEEPOST-TOOL)
export const runNotebook = (ws: string, col: string, body: { notebook: string; env?: string; profile?: string; request?: Partial<ReqData> }, signal?: AbortSignal): Promise<RunResult> =>
  json(send("POST", `${colUrl(ws, col)}/run`, { json: body, signal }));

// Members

// API-MEMBER-LIST
export const listMembers = async (ws: string): Promise<Member[]> =>
  (await json<{ members: Member[] }>(send("GET", `${wsUrl(ws)}/members`))).members;

// API-MEMBER-SET
export async function setMember(ws: string, email: string, role: Role): Promise<void> {
  await send("PUT", `${wsUrl(ws)}/members/${enc(email)}`, { json: { role } });
}

// API-MEMBER-REMOVE
export async function removeMember(ws: string, email: string): Promise<void> {
  await send("DELETE", `${wsUrl(ws)}/members/${enc(email)}`);
}

// Users (org admin)

// API-USER-LIST
export const listUsers = async (): Promise<User[]> => (await json<{ users: User[] }>(send("GET", "/api/users"))).users;

// API-USER-CREATE
export const createUser = (input: { email: string; password: string; name?: string; admin?: boolean }): Promise<User> =>
  json(send("POST", "/api/users", { json: input }));

// API-USER-UPDATE — a new email or password signs the user out
export const updateUser = (id: string, patch: UserPatch): Promise<User> => json(send("PATCH", `/api/users/${enc(id)}`, { json: patch }));

// API-USER-WORKSPACES — the user's workspaces with their role, and their API token count (US-H3.3)
export const userAccess = (id: string): Promise<UserAccess> => json(send("GET", `/api/users/${enc(id)}/workspaces`));

// API-USER-OFFBOARD — disables the user and drops their sessions, tokens and memberships; a 409's body lists in
// `workspaces` the ones they alone own (US-H3.3)
export const offboardUser = (id: string): Promise<User> => json(send("POST", `/api/users/${enc(id)}/offboard`));

// Groups (US-H5.1)

// API-GROUP-LIST
export const listGroups = async (): Promise<GroupListed[]> => (await json<{ groups: GroupListed[] }>(send("GET", "/api/groups"))).groups;

// API-GROUP-GET
export const getGroup = (id: string): Promise<Group> => json(send("GET", `/api/groups/${enc(id)}`));

// API-GROUP-CREATE
export const createGroup = (name: string): Promise<GroupListed> => json(send("POST", "/api/groups", { json: { name } }));

// API-GROUP-UPDATE
export const renameGroup = (id: string, name: string): Promise<GroupListed> => json(send("PATCH", `/api/groups/${enc(id)}`, { json: { name } }));

// API-GROUP-DELETE
export async function deleteGroup(id: string): Promise<void> {
  await send("DELETE", `/api/groups/${enc(id)}`);
}

// API-GROUP-MEMBER-SET
export const addGroupMember = (id: string, email: string): Promise<GroupMember> =>
  json(send("PUT", `/api/groups/${enc(id)}/members/${enc(email)}`));

// API-GROUP-MEMBER-REMOVE
export async function removeGroupMember(id: string, email: string): Promise<void> {
  await send("DELETE", `/api/groups/${enc(id)}/members/${enc(email)}`);
}

// Notifications (US-H6.5)

/** Someone mentioned the caller in a comment, or replied in a thread they commented in; target: the page, as portal/api.ts CommentTarget. */
export interface Notification {
  id: string;
  kind: "mention" | "reply";
  workspace: string;
  target: CommentTarget;
  thread: string;
  comment: string;
  from: { id: string; name: string } | null;
  createdAt: string;
  read: boolean;
}

// API-NOTIFY-LIST — the newest first; unread counts those beyond the list too
export const listNotifications = (): Promise<{ unread: number; notifications: Notification[] }> => json(send("GET", "/api/notifications"));

// API-NOTIFY-READ — marks one read, or all
export async function readNotifications(which: { id: string } | { all: true }): Promise<void> {
  await send("POST", "/api/notifications/read", { json: which });
}

// API tokens (US-H3.4)

// API-TOKEN-LIST
export const listTokens = async (): Promise<TokenInfo[]> => (await json<{ tokens: TokenInfo[] }>(send("GET", "/api/tokens"))).tokens;

// API-TOKEN-CREATE — the token's value is in this answer only
export const createToken = (input: { name?: string; workspace: string; role: Access }): Promise<TokenInfo & { token: string }> =>
  json(send("POST", "/api/tokens", { json: input }));

// API-TOKEN-DELETE
export async function deleteToken(id: string): Promise<void> {
  await send("DELETE", `/api/tokens/${enc(id)}`);
}

// GitHub and GitLab accounts (US-H11.7)

export type ForgeKind = "github" | "gitlab";
/** disconnected: why the forge no longer takes the account; null while it does. */
export interface ForgeAccount { login: string; name: string; avatarUrl: string; disconnected: string | null }
export interface ForgeList {
  forges: { kind: ForgeKind; host: string; account: ForgeAccount | null }[];
  missing: { kind: ForgeKind; vars: string[] }[];
}

// API-FORGE-LIST
export const listForges = (): Promise<ForgeList> => json(send("GET", "/api/forge"));

// API-FORGE-CONNECT — a link for the browser, which comes back to `next` through API-FORGE-CALLBACK
export const connectForgeUrl = (kind: ForgeKind, next: string): string => `/api/forge/${kind}/connect?next=${enc(next)}`;

// API-FORGE-DISCONNECT
export async function disconnectForge(kind: ForgeKind): Promise<void> {
  await send("DELETE", `/api/forge/${kind}`);
}

// Git source (US-H7.5)

export type GitCredential = "none" | "token" | "ssh";
/** API-SOURCE-GET: never a token or a private key. */
export interface GitSource {
  url: string;
  branch: string;
  folder: string | null;
  credential: GitCredential;
  publicKey: string | null;
  lastPullAt: string | null;
  lastPushAt: string | null;
  head: string | null;
  lastError: string | null;
  attachedAt: string | null;
  attachedBy: string | null;
  /** US-H12.4: the guides are changed in the repository only. */
  readOnly: boolean;
}
export interface GitSourceInput { url: string; branch?: string; folder?: string; credential: GitCredential; token?: string; confirm?: boolean; readOnly?: boolean;
  /** H14.2: the guide folder it is shown at; none for the root. */
  mount?: string;
  confirmAudience?: boolean;
}
/** One repository's address: the one with the id, else the one at the root. */
const sourceUrl = (ws: string, id?: string): string => (id ? `${wsUrl(ws)}/sources/${enc(id)}` : `${wsUrl(ws)}/source`);
/** Where a repository is attached: at a folder, else at the root. */
const attachUrl = (ws: string, mount?: string): string => `${wsUrl(ws)}/${mount ? "sources" : "source"}`;

// API-SOURCE-GET — the attached repository, and the public half of a generated deploy key
export const getSource = (ws: string): Promise<{ source: GitSource | null; deployKey: string | null }> => json(send("GET", `${wsUrl(ws)}/source`));

/** API-SOURCE-LIST: mount is the guide folder it is shown at, "" for the root; attachedAt null: its clone failed (lastError);
 * onDetach: whether a detach keeps its pages or moves them to the trash. */
export interface GitSourceListed extends GitSource { id: string; mount: string; onDetach: "keep" | "trash" }

// API-SOURCE-LIST — every repository attached to the workspace, in the order of their folders
export const listSources = (ws: string): Promise<{ sources: GitSourceListed[] }> => json(send("GET", `${wsUrl(ws)}/sources`));

export interface GitSourceList { parent: string; token?: string; branch?: string; folder?: string; urls: string[] }

// API-SOURCE-SET-MANY — attaches each address at parent/<its name>; where each one goes, or why it is refused
export const attachSources = (ws: string, list: GitSourceList): Promise<{ results: { url: string; mount?: string; error?: string }[] }> =>
  json(send("POST", `${wsUrl(ws)}/sources/many`, { json: list }));

// API-SOURCE-DELETE — of one repository by its id; confirm: its pages may go to the trash
export async function removeSource(ws: string, id: string, confirm = false): Promise<void> {
  await send("DELETE", `${sourceUrl(ws, id)}${confirm ? "?confirm=true" : ""}`);
}

// API-SOURCE-KEY — a new SSH deploy key; its public half
export const newDeployKey = (ws: string, mount?: string): Promise<{ publicKey: string }> =>
  json(send("POST", `${attachUrl(ws, mount)}/key`, mount ? { json: { mount } } : undefined));

// API-SOURCE-TEST — checks access; the branch and its head commit
export const testSource = (ws: string, input: GitSourceInput): Promise<{ branch: string; defaultBranch: string | null; head: string }> =>
  json(send("POST", `${attachUrl(ws, input.mount)}/test`, { json: input }));

// API-SOURCE-SET — clones the repository into its folder; 409 with { pages, files } until confirm, with { audience } until
// confirmAudience
export const setSource = (ws: string, input: GitSourceInput): Promise<GitSource> => json(send("PUT", attachUrl(ws, input.mount), { json: input }));

// API-SOURCE-SET — US-H12.4: the attached repository read only in the hub, or not; 409 with { unpushed } while commits wait
export const setSourceReadOnly = (ws: string, readOnly: boolean, mount?: string): Promise<GitSource> =>
  json(send("PUT", attachUrl(ws, mount), { json: { readOnly, ...(mount ? { mount } : {}) } }));

// API-SOURCE-DELETE — detaches it; the files stay as plain guides
export async function deleteSource(ws: string): Promise<void> {
  await send("DELETE", `${wsUrl(ws)}/source`);
}

// Git sync (US-H7.6)

export type SyncKind = "attach" | "manual" | "webhook" | "schedule";
export type SyncResult = "updated" | "unchanged" | "rebased" | "failed";
/** API-SOURCE-EVENTS: commit is the head after it (before it, for a failure). */
export interface SyncEvent { at: string; kind: SyncKind; result: SyncResult; commit: string | null; error: string | null }
export interface PullAnswer { result: Exclude<SyncResult, "failed">; head: string; changed: string[]; source: GitSource }

// API-SOURCE-PULL — pulls the branch now; a failed pull answers its error
export const pullSource = (ws: string, id?: string): Promise<PullAnswer> => json(send("POST", `${sourceUrl(ws, id)}/pull`));

// API-SOURCE-WEBHOOK-GET — the webhook's path and secret (owners)
export const getWebhook = (ws: string, id?: string): Promise<{ path: string; secret: string }> => json(send("GET", `${sourceUrl(ws, id)}/webhook`));

// API-SOURCE-EVENTS — the last 20 sync events, newest first
export const getSyncEvents = (ws: string, id?: string): Promise<{ events: SyncEvent[] }> => json(send("GET", `${sourceUrl(ws, id)}/events`));

// Spec repositories (US-H11.2)

/** API-SPECREPO-LIST: head and lastFetchAt are those of the last fetch that worked; never a credential. */
export interface SpecRepo {
  id: string;
  url: string;
  credential: GitCredential;
  publicKey: string | null;
  defaultBranch: string | null;
  head: string | null;
  lastFetchAt: string | null;
  lastError: string | null;
  addedAt: string;
  addedBy: string | null;
}

// API-SPECREPO-LIST — the attached repositories, and the public half of a deploy key no repository uses yet
export const listSpecRepos = (ws: string): Promise<{ repos: SpecRepo[]; deployKey: string | null }> => json(send("GET", `${wsUrl(ws)}/spec-repos`));

// API-SPECREPO-KEY — a new SSH deploy key for the next repository; its public half
export const newSpecRepoKey = (ws: string): Promise<{ publicKey: string }> => json(send("POST", `${wsUrl(ws)}/spec-repos/key`));

// API-SPECREPO-ADD — fetches and attaches a repository; 409 when its URL is already attached
export const addSpecRepo = (ws: string, input: { url: string; credential: GitCredential; token?: string }): Promise<SpecRepo> =>
  json(send("POST", `${wsUrl(ws)}/spec-repos`, { json: input }));

// API-SPECREPO-REMOVE — deletes the hub's clone and credential
export async function removeSpecRepo(ws: string, id: string): Promise<void> {
  await send("DELETE", `${wsUrl(ws)}/spec-repos/${enc(id)}`);
}

// API-SPECREPO-WEBHOOK-GET — the webhook's path and secret (owners)
export const getSpecRepoWebhook = (ws: string, id: string): Promise<{ path: string; secret: string }> =>
  json(send("GET", `${wsUrl(ws)}/spec-repos/${enc(id)}/webhook`));
