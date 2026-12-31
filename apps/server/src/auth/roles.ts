// Workspace roles and the route → minimum-access table (US-H1.3/AC5). The access check (./hook) reads it for every
// route, keyed by the route's correlation ID; a route missing here can't be registered.
export type Role = "viewer" | "editor" | "owner";
export const ROLES: readonly Role[] = ["viewer", "editor", "owner"];

export const isRole = (value: unknown): value is Role => typeof value === "string" && (ROLES as readonly string[]).includes(value);
/** H13: what an API token carries. `reader` (shared-only) is no workspace role: it reads what the docs audiences share, whoever its user is. */
export type TokenRole = Role | "reader";
export const isTokenRole = (value: unknown): value is TokenRole => value === "reader" || isRole(value);
export const rank = (role: Role): number => ROLES.indexOf(role);
export const lowerOf = (a: Role, b: Role): Role => (rank(a) <= rank(b) ? a : b);

/**
 * Who sets up an environment (SCR-BEEPOST-TOOL; HUB_ENV_SETUP_ROLE, checked by ./envsetup): editor, which the env's
 * routes already ask in ACCESS, or owner.
 */
export const ENV_SETUP_ROLES: readonly Role[] = ["editor", "owner"];

/** HUB_ENV_SETUP_ROLE: editor when unset; anything but editor or owner stops the start-up. */
export function envSetupRoleOf(value: unknown): Role {
  if (value === undefined || value === null || value === "") return "editor";
  if (isRole(value) && ENV_SETUP_ROLES.includes(value)) return value;
  throw new Error(`HUB_ENV_SETUP_ROLE must be editor or owner, not ${String(value)}`);
}

/** US-H5.2: HUB_PUBLISH_ROLE, who sets a docs audience: owner when unset; anything but editor or owner stops the start-up. */
export function publishRoleOf(value: unknown): Role {
  if (value === undefined || value === null || value === "") return "owner";
  if (value === "editor" || value === "owner") return value;
  throw new Error(`HUB_PUBLISH_ROLE must be editor or owner, not ${String(value)}`);
}

/**
 * Who may call a route: `public` anyone; `user` anyone signed in (session or API token); `session` signed in with the
 * session cookie (API tokens can't); `admin` an org admin's session; a role: at least that role in the URL's `:ws`;
 * `reader` (US-H5.3): a member, or a signed-in non-member some audience of the workspace shares docs with — the route
 * then shows only what `sightOf(req)` reads.
 */
export type Access = "public" | "user" | "session" | "admin" | "reader" | Role;

export const ACCESS: Readonly<Record<string, Access>> = {
  "API-AUTH-SETUP": "public",
  "API-AUTH-LOGIN": "public",
  "API-AUTH-LOGOUT": "session",
  "API-AUTH-ME": "user",
  // US-H1.6: the web UI's files and the paths of its screens; the screens sign in through the API.
  "API-WEB-STATIC": "public",
  // US-H1.8/AC2: the image's HEALTHCHECK and the compose stack poll it without a session.
  "API-HEALTH-CHECK": "public",
  "API-USER-LIST": "admin",
  "API-USER-CREATE": "admin",
  "API-USER-UPDATE": "admin",
  // US-H3.3: an org admin sees where a user has access and offboards them.
  "API-USER-WORKSPACES": "admin",
  "API-USER-OFFBOARD": "admin",
  // US-H5.1: org admins keep the groups; any signed-in caller lists their ids and names for the audience picker (AC5).
  "API-GROUP-LIST": "user",
  "API-GROUP-GET": "admin",
  "API-GROUP-CREATE": "admin",
  "API-GROUP-UPDATE": "admin",
  "API-GROUP-DELETE": "admin",
  "API-GROUP-MEMBER-SET": "admin",
  "API-GROUP-MEMBER-REMOVE": "admin",
  "API-TOKEN-CREATE": "session",
  "API-TOKEN-LIST": "session",
  "API-TOKEN-DELETE": "session",
  // A token reaches one workspace, so it can't create one; the list shows the caller's workspaces only.
  "API-WORKSPACE-CREATE": "session",
  "API-WORKSPACE-LIST": "user",
  // US-H7.8: SCR-MANAGE-OVERVIEW's numbers, for every member.
  "API-WORKSPACE-OVERVIEW": "viewer",
  // US-H9.1: every member rates a page; editors read the feedback and mark comments done.
  "API-FEEDBACK-SEND": "viewer",
  "API-FEEDBACK-LIST": "editor",
  "API-FEEDBACK-UPDATE": "editor",
  // US-H9.2: every member, and an API token for CI (beepost links), reads the broken-link report.
  "API-LINK-REPORT": "viewer",
  // US-H9.3: every reader's page view counts; editors read the insights.
  "API-INSIGHT-VIEW": "reader",
  "API-INSIGHT-REPORT": "editor",
  // US-H10.2: whoever reads the portal gets its brand; owners set it.
  "API-BRAND-GET": "reader",
  "API-BRAND-SET": "owner",
  // US-H10.3: the sign-in screen shows the hub's logo and favicon; org admins set them.
  "API-HUBBRAND-GET": "public",
  "API-HUBBRAND-SET": "admin",
  // AC5: viewer reads (and runs, US-H1.5); editor also imports, saves and deletes; owner also manages members.
  "API-COLLECTION-LIST": "viewer",
  "API-COLLECTION-CREATE": "editor",
  "API-NOTEBOOK-GET": "viewer",
  // US-H1.6/AC2: a collection's notebooks with their last editor.
  "API-NOTEBOOK-LIST": "viewer",
  "API-NOTEBOOK-EXPORT": "viewer",
  "API-NOTEBOOK-IMPORT": "editor",
  "API-NOTEBOOK-SAVE": "editor",
  "API-NOTEBOOK-DELETE": "editor",
  "API-MEMBER-LIST": "viewer",
  // US-H1.4: viewers see which secrets are set, never a value; editors set and reveal them.
  "API-SECRET-LIST": "viewer",
  "API-SECRET-SET": "editor",
  "API-SECRET-REVEAL": "editor",
  // US-H3.5: viewers see every env and which variables are set; editors delete a stored value.
  "API-ENV-LIST": "viewer",
  "API-SECRET-DELETE": "editor",
  // US-H3.6: workspace-shared variables, listed for viewers and changed by editors.
  "API-WSENV-LIST": "viewer",
  "API-WSENV-SET": "editor",
  "API-WSENV-DELETE": "editor",
  // US-H3.8/AC2: the reveal history is for owners only.
  "API-SECRET-HISTORY": "owner",
  // US-H1.5: viewers run notebooks (spec decision of 2026-11-30); secrets are injected and masked on the server.
  "API-RUN-START": "viewer",
  // US-H2.1: viewers read guides, their tree and the endpoints api: links name; editors save guides (AC5, AC6).
  // US-H5.3: group readers too, filtered by the effective audience (routes/guides.ts).
  "API-GUIDE-TREE": "reader",
  "API-GUIDE-GET": "reader",
  "API-GUIDE-ENDPOINTS": "reader",
  // US-H7.3/AC5: whoever reads a page follows its links; a group reader is told of the pages they read only.
  "API-GUIDE-LINKS": "reader",
  // US-H7.4: whoever reads a page reads the images and files in its folder (AC4); editors add them (AC5).
  "API-GUIDE-ASSET": "reader",
  "API-GUIDE-ASSET-UPLOAD": "editor",
  "API-GUIDE-SAVE": "editor",
  // US-H7.2/AC4: editors add pages and folders, named by ODF.
  "API-GUIDE-CREATE": "editor",
  // US-H4.6/AC1: to the trash, from where editors and owners restore it.
  "API-GUIDE-DELETE": "editor",
  // US-H5.2/AC4: editors move guides; a move that changes who reads them also needs HUB_PUBLISH_ROLE (routes/guides.ts).
  "API-GUIDE-MOVE": "editor",
  // UC-004: viewers read which groups edit a guide folder; owners set them.
  "API-FOLDER-EDITORS-GET": "viewer",
  "API-FOLDER-EDITORS-SET": "owner",
  // US-H5.2/AC1, AC2: viewers read a target's audience; setting one needs HUB_PUBLISH_ROLE (owner by default) on top.
  "API-AUDIENCE-GET": "viewer",
  "API-AUDIENCE-SET": "editor",
  // US-H5.5: viewers read the site slug; setting it or a page's slug needs HUB_PUBLISH_ROLE on top (routes/slugs.ts).
  "API-SITE-SLUG-GET": "viewer",
  "API-SITE-SLUG-SET": "editor",
  "API-PAGE-SLUG-SET": "editor",
  // US-H12.5: a site's domain also needs DNS and the proxy, so org admins set it.
  "API-SITE-DOMAIN-SET": "admin",
  // US-H5.6/AC2: only owners read who changed audiences and slugs.
  "API-PUBLISH-HISTORY": "owner",
  // US-H6.1: every member reads and writes comments; only its author edits one, and its author or an owner deletes it
  // (storage/comments.ts). US-H6.4: group readers too, in the shared threads of the pages shared with their groups.
  "API-COMMENT-LIST": "reader",
  "API-COMMENT-CREATE": "reader",
  "API-COMMENT-UPDATE": "reader",
  "API-COMMENT-DELETE": "reader",
  // US-H6.3/AC1: whoever may comment resolves and reopens a thread.
  "API-COMMENT-RESOLVE": "reader",
  // US-H6.6/AC4: group readers too, for the pages they comment on.
  "API-COMMENT-COUNTS": "reader",
  // US-H6.7/AC1: the workspace's comment list; group readers too, for the shared threads of the pages shared with them (AC3).
  "API-COMMENT-INBOX": "reader",
  // US-H6.5: whoever may comment gets the names to mention; a caller's notifications span their workspaces, so no API token.
  "API-MENTION-SUGGEST": "reader",
  "API-NOTIFY-LIST": "session",
  "API-NOTIFY-READ": "session",
  // US-H2.2/AC7: only editors and owners preview or apply an OpenAPI import.
  "API-OPENAPI-PREVIEW": "editor",
  "API-OPENAPI-APPLY": "editor",
  // US-H2.3: the API picker lists the caller's workspaces only (filtered as API-WORKSPACE-LIST); viewers read the
  // pages and download the document (AC1, AC6). US-H5.3/AC1: group readers too, reduced to what they read.
  "API-APIREF-LIST": "user",
  "API-APIREF-GET": "reader",
  "API-APIREF-SPEC": "reader",
  // US-H2.4: a page's Markdown view needs what the page needs (AC2); llms.txt lists the caller's own pages (AC5); any
  // signed-in caller reads the Copy page menu's settings (AC6); a viewer opens a page's requests in Melaio, whose
  // one-time ticket is then the only credential (AC4).
  "API-PAGE-MARKDOWN": "reader",
  "API-LLMS-TXT": "user",
  // Public: SCR-PUBLIC-DOCS has the Copy page menu too; it holds two settings of the hub and nothing of a workspace.
  "API-HUB-CONFIG": "public",
  // US-H4.1: AI assistants, by API token only (routes/mcp.ts refuses a session); each tool call is then checked with the
  // row of the endpoint it wraps (tokenMay).
  "API-MCP-ENDPOINT": "user",
  "API-MELAIO-OPEN": "viewer",
  "API-MELAIO-FETCH": "public",
  // US-H2.5: one search over the caller's workspaces (the query filters them, AC7); an org admin rebuilds the index (AC8).
  "API-SEARCH-QUERY": "user",
  "API-SEARCH-REINDEX": "admin",
  // US-H5.4: the public site, for anyone; it reads as a signed-out visitor (routes/public.ts), 404 while HUB_PUBLIC_DOCS is off.
  "API-PUBLIC-TREE": "public",
  "API-PUBLIC-PAGE": "public",
  "API-PUBLIC-ASSET": "public",
  "API-PUBLIC-SEARCH": "public",
  "API-PUBLIC-MARKDOWN": "public",
  "API-PUBLIC-LLMS": "public",
  "API-PUBLIC-ROBOTS": "public",
  "API-PUBLIC-SITEMAPS": "public",
  // US-H5.5/AC4: the site's sitemap, as public as the pages it lists.
  "API-PUBLIC-SITEMAP": "public",
  "API-MEMBER-SET": "owner",
  "API-MEMBER-REMOVE": "owner",
  // US-H3.1: only owners rename the workspace and its collections, and hand the workspace over.
  "API-WORKSPACE-UPDATE": "owner",
  "API-COLLECTION-UPDATE": "owner",
  "API-WORKSPACE-TRANSFER": "owner",
  // US-H3.2: owners delete to the trash; the trash routes are keyed by item id and check ownership themselves (404
  // otherwise), for sessions only.
  "API-WORKSPACE-DELETE": "owner",
  "API-COLLECTION-DELETE": "owner",
  "API-TRASH-LIST": "session",
  "API-TRASH-RESTORE": "session",
  "API-TRASH-PURGE": "session",
  // US-H7.5/AC6: editors and viewers see the git source read-only; owners generate its deploy key, test, attach and detach it.
  "API-SOURCE-GET": "viewer",
  // H14.3 (UC-002/RULE-03): every member lists the repositories, without their credentials.
  "API-SOURCE-LIST": "viewer",
  "API-SOURCE-KEY": "owner",
  "API-SOURCE-TEST": "owner",
  "API-SOURCE-SET": "owner",
  // H14.8 (UC-002/1a): owners attach a list of repositories at once.
  "API-SOURCE-SET-MANY": "owner",
  "API-SOURCE-DELETE": "owner",
  // US-H7.6/AC1: editors pull the repository now.
  "API-SOURCE-PULL": "editor",
  // US-H7.6/AC2: the webhook is public, its signature is the credential; owners read its secret.
  "API-SOURCE-WEBHOOK": "public",
  "API-SOURCE-WEBHOOK-GET": "owner",
  // US-H7.6/AC6: everyone in the workspace sees the sync events.
  "API-SOURCE-EVENTS": "viewer",
  // US-H11.2: every member sees the spec repositories; owners attach and remove them and read a webhook's secret; the
  // webhook is public, its signature is the credential.
  "API-SPECREPO-LIST": "viewer",
  "API-SPECREPO-KEY": "owner",
  "API-SPECREPO-ADD": "owner",
  "API-SPECREPO-REMOVE": "owner",
  "API-SPECREPO-WEBHOOK-GET": "owner",
  "API-SPECREPO-WEBHOOK": "public",
  // US-H11.3, US-H11.4: every member reads the specs.
  "API-SPEC-LIST": "viewer",
  "API-SPEC-GET": "viewer",
  // US-H11.5: every member sees the pull requests and the branch rules; owners preview and save rules.
  "API-SPECPULL-LIST": "viewer",
  // US-H11.6: and what one changes.
  "API-SPECPULL-GET": "viewer",
  // US-H11.8: every member approves, by session only (routes/specpulls.ts); the forge decides through the member's account.
  "API-SPECPULL-APPROVE": "viewer",
  "API-SPECRULE-LIST": "viewer",
  "API-SPECRULE-SET": "owner",
  "API-SPECRULE-PREVIEW": "owner",
  // US-H11.7: a member's own forge accounts, by session only: an API token must not reach them.
  "API-FORGE-LIST": "session",
  "API-FORGE-CONNECT": "session",
  "API-FORGE-CALLBACK": "session",
  "API-FORGE-DISCONNECT": "session",
};

/**
 * H13: the only endpoints, `public` ones aside, that a shared-only (`reader`) token calls. Not ACCESS's `reader` rows: some of
 * those write (comments, views), and `user` rows name every group. All of these only read; API-GUIDE-LINKS is a POST for its
 * list of links, and API-MCP-ENDPOINT checks each tool itself.
 */
export const SHARED_ONLY: ReadonlySet<string> = new Set([
  "API-AUTH-ME", "API-WORKSPACE-LIST", "API-BRAND-GET",
  "API-GUIDE-TREE", "API-GUIDE-GET", "API-GUIDE-ENDPOINTS", "API-GUIDE-LINKS", "API-GUIDE-ASSET",
  "API-APIREF-LIST", "API-APIREF-GET", "API-APIREF-SPEC",
  "API-PAGE-MARKDOWN", "API-LLMS-TXT", "API-SEARCH-QUERY", "API-MCP-ENDPOINT",
]);

/** US-H4.1/AC3, AC4: whether an API token with `role` in its workspace may call endpoint `apiId` (./hook, for a token). */
export function tokenMay(apiId: string, role: Role): boolean {
  const access = ACCESS[apiId];
  if (!access || access === "session" || access === "admin") return false;
  return access === "public" || access === "user" || access === "reader" || rank(role) >= rank(access);
}
