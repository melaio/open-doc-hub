// US-H1.3/AC4, AC5 — workspace members, and the permission matrix as tables over every route.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import Fastify, { type InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { accessControl } from "../src/auth/hook";
import { ACCESS, rank, type Role, type TokenRole } from "../src/auth/roles";
import type { AuthService } from "../src/auth/service";
import { addUser, ADMIN, bearer, collection, fixture, importBytes, login, NB, setRole, sha256, startHub, withSession, type Hub, type Send, type Session } from "./hub";

const NOTEBOOK = fixture("example-get.json");
const JSON_TYPE = { "content-type": "application/json" };
const MD_TYPE = { "content-type": "text/markdown" };
const GUIDE = "---\ntitle: Base\n---\n## Hello\n";
/** US-H2.2: an OpenAPI document for the API-OPENAPI-* routes, imported into collection `api`. */
const OPENAPI = "/api/workspaces/w/collections/api/openapi";
const SPEC = "openapi: 3.0.3\ninfo:\n  title: Ping\n  version: \"1\"\npaths:\n  /ping:\n    get:\n      responses:\n        \"200\":\n          description: OK\n";
const ROLES: Role[] = ["viewer", "editor", "owner"];
/** US-H7.4: an image's bytes, for the API-GUIDE-ASSET rows. */
const PNG = Buffer.from("89504e470d0a1a0a", "hex");

let hub: Hub;
let n = 0;
const sessions: Record<string, Session> = {};
const tokens: Record<string, string> = {};
let tempId = "";
/** US-H5.1: a group for the API-GROUP-* rows. */
let groupId = "";
/** US-H9.1: call i's feedback, for API-FEEDBACK-UPDATE. */
const feedbackIds = new Map<number, string>();

async function rated(i: number): Promise<void> {
  const res = await hub.app.inject({ method: "POST", url: "/api/workspaces/w/feedback", payload: { target: { kind: "guide", path: `fb-${i}` }, helpful: false, comment: "missing" } });
  if (res.statusCode !== 201) throw new Error(res.body);
  feedbackIds.set(i, res.json().id);
}

async function imported(file: string): Promise<void> {
  const res = await importBytes(hub.app, file, NOTEBOOK);
  if (res.statusCode !== 201) throw new Error(res.body);
}

/** US-H3.1: a collection of workspace `w` for API-COLLECTION-UPDATE to rename. */
async function made(col: string): Promise<void> {
  const res = await hub.app.inject({ method: "POST", url: "/api/workspaces/w/collections", payload: { name: col } });
  if (res.statusCode !== 201) throw new Error(res.body);
}

/** US-H3.5: a stored value for apiKey in env.json, for API-SECRET-DELETE to remove. */
async function secretSet(): Promise<void> {
  const res = await hub.app.inject({ method: "PUT", url: `${NB}/secrets/env.json`, payload: { name: "apiKey", value: "v" } });
  if (res.statusCode !== 200) throw new Error(res.body);
}

/** US-H3.6: a workspace variable of w, for API-WSENV-DELETE to remove. */
async function shared(name: string): Promise<void> {
  const res = await hub.app.inject({ method: "PUT", url: `/api/workspaces/w/env/shared/${name}`, payload: { value: "x" } });
  if (res.statusCode !== 200) throw new Error(res.body);
}

/** US-H5.2: a guide for API-GUIDE-MOVE to move. */
async function guideAt(path: string): Promise<void> {
  const res = await hub.app.inject({ method: "PUT", url: `/api/workspaces/w/guides/${path}`, headers: { ...MD_TYPE, "if-none-match": "*" }, payload: GUIDE });
  if (res.statusCode !== 201) throw new Error(res.body);
}

/** US-H3.2: puts workspace `w` back after a row trashed it (as the admin, who sees all of the trash). */
async function untrash(): Promise<void> {
  const items = (await hub.app.inject({ method: "GET", url: "/api/trash" })).json().items as { id: string; kind: string; name: string }[];
  for (const it of items.filter((x) => x.kind === "workspace" && x.name === "w")) {
    const res = await hub.app.inject({ method: "POST", url: `/api/trash/${it.id}/restore` });
    if (res.statusCode !== 200) throw new Error(res.body);
  }
}

/** US-H6.1: call i's comment on guide `base`, for API-COMMENT-UPDATE and API-COMMENT-DELETE. */
const commentIds = new Map<number, string>();
/** US-H6.3: and its thread, for API-COMMENT-RESOLVE. */
const threadIds = new Map<number, string>();
/** Written by the caller itself, since only its author edits a comment; by the admin for a caller outside `w`. */
async function commented(i: number, caller: Caller): Promise<void> {
  const send: Send = caller.role ? caller.send : (o) => hub.app.inject(o);
  const res = await send({ method: "POST", url: "/api/workspaces/w/comments", payload: { target: { kind: "guide", path: "base" }, text: `comment ${i}` } });
  if (res.statusCode !== 201) throw new Error(res.body);
  commentIds.set(i, res.json().id);
  threadIds.set(i, res.json().thread);
}

async function mint(session: Session, workspace: string, role: TokenRole): Promise<string> {
  const res = await hub.raw(withSession(session, { method: "POST", url: "/api/tokens", payload: { workspace, role } }));
  if (res.statusCode !== 201) throw new Error(res.body);
  return res.json().token;
}

beforeAll(async () => {
  hub = await startHub();
  await collection(hub.app);
  await imported("base.json");
  // US-H1.4: an env notebook for the API-SECRET-* routes.
  const env = await importBytes(hub.app, "env.json", fixture("env/staging.json"));
  if (env.statusCode !== 201) throw new Error(env.body);
  // US-H2.1: a guide for API-GUIDE-GET.
  const guide = await hub.app.inject({ method: "PUT", url: "/api/workspaces/w/guides/base", headers: { ...MD_TYPE, "if-none-match": "*" }, payload: GUIDE });
  if (guide.statusCode !== 201) throw new Error(guide.body);
  // H15.1: a folder for the API-FOLDER-EDITORS-* routes.
  await guideAt("team/page");
  // US-H7.4: an image beside it, for API-GUIDE-ASSET.
  await writeFile(join(hub.dataDir, "w", "guides", "shot.png"), PNG);
  // US-H2.2: a collection for the API-OPENAPI-* routes.
  const api = await hub.app.inject({ method: "POST", url: "/api/workspaces/w/collections", payload: { name: "api" } });
  if (api.statusCode !== 201) throw new Error(api.body);
  // US-H2.3: its OpenAPI document, for API-APIREF-GET and API-APIREF-SPEC.
  const doc = await hub.app.inject({ method: "POST", url: `${OPENAPI}/apply`, payload: { text: SPEC } });
  if (doc.statusCode !== 200) throw new Error(doc.body);
  for (const role of ROLES) await addUser(hub, `${role}@hub.test`, role);
  await addUser(hub, "outsider@hub.test");
  tempId = (await addUser(hub, "temp@hub.test")).id;
  const group = await hub.app.inject({ method: "POST", url: "/api/groups", payload: { name: "Partners" } });
  if (group.statusCode !== 201) throw new Error(group.body);
  groupId = group.json().id;
  for (const name of [...ROLES, "outsider"]) sessions[name] = await login(hub.raw, `${name}@hub.test`, `${name}@hub.test-password`);
  const x = await hub.raw(withSession(sessions.outsider!, { method: "POST", url: "/api/workspaces", payload: { name: "x" } }));
  if (x.statusCode !== 201) throw new Error(x.body);
  for (const role of ROLES) tokens[role] = await mint(sessions[role]!, "w", role);
  tokens.outsider = await mint(sessions.outsider!, "x", "owner");
});
afterAll(() => hub.close());

/** AC5's matrix: every route of a workspace, the lowest role it needs and what a caller with that role gets. */
interface WorkspaceRoute {
  id: string;
  /** `reader` (US-H5.3): any member, and the group readers that group-readers.test.ts covers. */
  min: Role | "reader";
  ok: number;
  req: (i: number) => InjectOptions;
  before?: (i: number, caller: Caller) => Promise<void>;
  /** Undoes what the call changed that the next rows rely on (US-H3.1: the transfer demotes the owner). */
  after?: (i: number) => Promise<void>;
  /** The role the call really needs when a check after ACCESS asks more (US-H5.2: HUB_PUBLISH_ROLE, owner by default). */
  need?: Role;
  /** US-H11.8: the route refuses a member's API token with a 403, whatever its role. */
  sessionOnly?: boolean;
}
const WORKSPACE_ROUTES: WorkspaceRoute[] = [
  { id: "API-COLLECTION-LIST", min: "viewer", ok: 200, req: () => ({ method: "GET", url: "/api/workspaces/w/collections" }) },
  // US-H7.8
  { id: "API-WORKSPACE-OVERVIEW", min: "viewer", ok: 200, req: () => ({ method: "GET", url: "/api/workspaces/w/overview" }) },
  // US-H9.1
  { id: "API-FEEDBACK-SEND", min: "viewer", ok: 201, req: (i) => ({ method: "POST", url: "/api/workspaces/w/feedback", payload: { target: { kind: "guide", path: "base" }, helpful: i % 2 === 0 } }) },
  { id: "API-FEEDBACK-LIST", min: "editor", ok: 200, req: () => ({ method: "GET", url: "/api/workspaces/w/feedback" }) },
  // US-H9.2
  { id: "API-LINK-REPORT", min: "viewer", ok: 200, req: () => ({ method: "GET", url: "/api/workspaces/w/link-report" }) },
  // US-H9.3
  { id: "API-INSIGHT-VIEW", min: "reader", ok: 204, req: () => ({ method: "POST", url: "/api/workspaces/w/views", payload: { target: { kind: "guide", path: "base" } } }) },
  { id: "API-INSIGHT-REPORT", min: "editor", ok: 200, req: () => ({ method: "GET", url: "/api/workspaces/w/insights" }) },
  // US-H10.2
  { id: "API-BRAND-GET", min: "reader", ok: 200, req: () => ({ method: "GET", url: "/api/workspaces/w/brand" }) },
  { id: "API-BRAND-SET", min: "owner", ok: 200, req: () => ({ method: "PUT", url: "/api/workspaces/w/brand", payload: { color: "#123456" } }) },
  {
    id: "API-FEEDBACK-UPDATE", min: "editor", ok: 200, before: (i) => rated(i),
    req: (i) => ({ method: "PATCH", url: `/api/workspaces/w/feedback/${feedbackIds.get(i) ?? "none"}`, payload: { status: "done" } }),
  },
  { id: "API-NOTEBOOK-GET", min: "viewer", ok: 200, req: () => ({ method: "GET", url: `${NB}/notebooks/base.json` }) },
  // US-H1.6/AC2
  { id: "API-NOTEBOOK-LIST", min: "viewer", ok: 200, req: () => ({ method: "GET", url: `${NB}/notebooks` }) },
  { id: "API-NOTEBOOK-EXPORT", min: "viewer", ok: 200, req: () => ({ method: "GET", url: `${NB}/export/base.json` }) },
  { id: "API-MEMBER-LIST", min: "viewer", ok: 200, req: () => ({ method: "GET", url: "/api/workspaces/w/members" }) },
  { id: "API-SECRET-LIST", min: "viewer", ok: 200, req: () => ({ method: "GET", url: `${NB}/secrets/env.json` }) },
  { id: "API-SECRET-SET", min: "editor", ok: 200, req: (i) => ({ method: "PUT", url: `${NB}/secrets/env.json`, payload: { name: "apiKey", value: `v${i}` } }) },
  { id: "API-SECRET-REVEAL", min: "editor", ok: 200, req: () => ({ method: "POST", url: `${NB}/reveal/env.json`, payload: { name: "apiKey" } }) },
  // US-H3.5/AC1, AC2: viewers list the envs; editors delete a stored value (set again around each call).
  { id: "API-ENV-LIST", min: "viewer", ok: 200, req: () => ({ method: "GET", url: "/api/workspaces/w/env" }) },
  {
    id: "API-SECRET-DELETE", min: "editor", ok: 204, before: () => secretSet(), after: () => secretSet(),
    req: () => ({ method: "DELETE", url: `${NB}/secrets/env.json?name=apiKey` }),
  },
  // US-H3.6/AC1, AC2
  { id: "API-WSENV-LIST", min: "viewer", ok: 200, req: () => ({ method: "GET", url: "/api/workspaces/w/env/shared" }) },
  { id: "API-WSENV-SET", min: "editor", ok: 200, req: (i) => ({ method: "PUT", url: `/api/workspaces/w/env/shared/v${i}`, payload: { value: `x${i}` } }) },
  { id: "API-WSENV-DELETE", min: "editor", ok: 204, before: (i) => shared(`d${i}`), req: (i) => ({ method: "DELETE", url: `/api/workspaces/w/env/shared/d${i}` }) },
  // US-H3.8/AC2: owners only.
  { id: "API-SECRET-HISTORY", min: "owner", ok: 200, req: () => ({ method: "GET", url: "/api/workspaces/w/env/history" }) },
  // US-H1.5: the run answers 200 with its result (here blocked: test hubs don't reach the network).
  { id: "API-RUN-START", min: "viewer", ok: 200, req: () => ({ method: "POST", url: `${NB}/run`, payload: { notebook: "base.json", env: "env.json" } }) },
  // US-H2.1/AC5, AC6
  { id: "API-GUIDE-TREE", min: "reader", ok: 200, req: () => ({ method: "GET", url: "/api/workspaces/w/guides" }) },
  { id: "API-GUIDE-GET", min: "reader", ok: 200, req: () => ({ method: "GET", url: "/api/workspaces/w/guides/base" }) },
  { id: "API-GUIDE-ENDPOINTS", min: "reader", ok: 200, req: () => ({ method: "GET", url: "/api/workspaces/w/endpoints" }) },
  // US-H7.3/AC5
  { id: "API-GUIDE-LINKS", min: "reader", ok: 200, req: () => ({ method: "POST", url: "/api/workspaces/w/guides/links", payload: { page: "base", hrefs: ["#hello"] } }) },
  // US-H7.4/AC4, AC5: whoever reads a page reads the images next to it; editors add them.
  { id: "API-GUIDE-ASSET", min: "reader", ok: 200, req: () => ({ method: "GET", url: "/api/workspaces/w/guide-assets/shot.png" }) },
  {
    id: "API-GUIDE-ASSET-UPLOAD", min: "editor", ok: 201,
    req: (i) => ({ method: "POST", url: `/api/workspaces/w/guide-assets?page=base&name=up-${i}.png`, headers: { "content-type": "image/png" }, payload: PNG }),
  },
  { id: "API-GUIDE-SAVE", min: "editor", ok: 201, req: (i) => ({ method: "PUT", url: `/api/workspaces/w/guides/new-${i}`, headers: { ...MD_TYPE, "if-none-match": "*" }, payload: GUIDE }) },
  // US-H7.2/AC4, AC6: editors add pages and folders.
  { id: "API-GUIDE-CREATE", min: "editor", ok: 201, req: (i) => ({ method: "POST", url: "/api/workspaces/w/guides", payload: { kind: "page", parent: "", title: `Made ${i}` } }) },
  // US-H4.6/AC1: editors delete a guide to the trash.
  {
    id: "API-GUIDE-DELETE", min: "editor", ok: 204, before: (i) => guideAt(`del-${i}`),
    req: (i) => ({ method: "DELETE", url: `/api/workspaces/w/guides/del-${i}`, headers: { "if-match": `"${sha256(GUIDE)}"` } }),
  },
  // US-H2.2/AC7
  { id: "API-OPENAPI-PREVIEW", min: "editor", ok: 200, req: () => ({ method: "POST", url: `${OPENAPI}/preview`, payload: { text: SPEC } }) },
  { id: "API-OPENAPI-APPLY", min: "editor", ok: 200, req: () => ({ method: "POST", url: `${OPENAPI}/apply`, payload: { text: SPEC } }) },
  // US-H2.3/AC1, AC6
  { id: "API-APIREF-GET", min: "reader", ok: 200, req: () => ({ method: "GET", url: "/api/workspaces/w/collections/api/apiref?endpoint=GET%20%2Fping" }) },
  { id: "API-APIREF-SPEC", min: "reader", ok: 200, req: () => ({ method: "GET", url: "/api/workspaces/w/collections/api/apiref/openapi" }) },
  // US-H2.4/AC2, AC4: a page's Markdown view needs what the page needs; Open in Melaio a viewer's (markdown.test.ts)
  { id: "API-PAGE-MARKDOWN", min: "reader", ok: 200, req: () => ({ method: "GET", url: "/w/w/guides/base.md" }) },
  { id: "API-MELAIO-OPEN", min: "viewer", ok: 200, req: () => ({ method: "POST", url: "/api/workspaces/w/melaio-open", payload: { page: "c/api/api" } }) },
  // US-H5.2/AC1, AC2: viewers read an audience; setting one needs HUB_PUBLISH_ROLE (owner) on top of ACCESS's editor.
  { id: "API-AUDIENCE-GET", min: "viewer", ok: 200, req: () => ({ method: "GET", url: "/api/workspaces/w/audience?page=base" }) },
  { id: "API-AUDIENCE-SET", min: "editor", need: "owner", ok: 200, req: () => ({ method: "PUT", url: "/api/workspaces/w/audience", payload: { page: "base", audience: "members" } }) },
  // US-H5.5/AC1, AC2: viewers read the site slug; setting a slug needs HUB_PUBLISH_ROLE (owner) on top of ACCESS's editor.
  { id: "API-SITE-SLUG-GET", min: "viewer", ok: 200, req: () => ({ method: "GET", url: "/api/workspaces/w/site" }) },
  { id: "API-SITE-SLUG-SET", min: "editor", need: "owner", ok: 200, req: () => ({ method: "PUT", url: "/api/workspaces/w/site", payload: { slug: "w-docs" } }) },
  { id: "API-PAGE-SLUG-SET", min: "editor", need: "owner", ok: 200, req: () => ({ method: "PUT", url: "/api/workspaces/w/slug", payload: { page: "base", slug: "base" } }) },
  // US-H5.6/AC2: owners only read the publish history.
  { id: "API-PUBLISH-HISTORY", min: "owner", ok: 200, req: () => ({ method: "GET", url: "/api/workspaces/w/publish/history" }) },
  // US-H5.2/AC4: editors move guides (a move that changes who reads them needs the publish role: audience.test.ts).
  {
    id: "API-GUIDE-MOVE", min: "editor", ok: 200, before: (i) => guideAt(`mv-${i}`),
    req: (i) => ({ method: "POST", url: "/api/workspaces/w/guides/move", payload: { from: `mv-${i}`, to: `moved-${i}` } }),
  },
  // H15.1: viewers read who edits a folder; owners set it (folder-editors.test.ts).
  { id: "API-FOLDER-EDITORS-GET", min: "viewer", ok: 200, req: () => ({ method: "GET", url: "/api/workspaces/w/guide-editors?folder=team" }) },
  { id: "API-FOLDER-EDITORS-SET", min: "owner", ok: 200, req: () => ({ method: "PUT", url: "/api/workspaces/w/guide-editors?folder=team", payload: { groups: [groupId] } }) },
  // US-H6.1/AC6: every member comments, and edits and deletes their own comments (others': comments.test.ts). US-H6.4: group
  // readers too (comments-access.test.ts).
  { id: "API-COMMENT-LIST", min: "reader", ok: 200, req: () => ({ method: "GET", url: "/api/workspaces/w/comments?kind=guide&path=base" }) },
  {
    id: "API-COMMENT-CREATE", min: "reader", ok: 201,
    req: (i) => ({ method: "POST", url: "/api/workspaces/w/comments", payload: { target: { kind: "guide", path: "base" }, text: `new ${i}` } }),
  },
  {
    id: "API-COMMENT-UPDATE", min: "reader", ok: 200, before: commented,
    req: (i) => ({ method: "PATCH", url: `/api/workspaces/w/comments/${commentIds.get(i) ?? "none"}`, payload: { text: "edited" } }),
  },
  {
    id: "API-COMMENT-DELETE", min: "reader", ok: 204, before: commented,
    req: (i) => ({ method: "DELETE", url: `/api/workspaces/w/comments/${commentIds.get(i) ?? "none"}` }),
  },
  // US-H6.3/AC1: every member resolves and reopens a thread.
  {
    id: "API-COMMENT-RESOLVE", min: "reader", ok: 200, before: commented,
    req: (i) => ({ method: "PATCH", url: `/api/workspaces/w/comments/threads/${threadIds.get(i) ?? "none"}`, payload: { resolved: true } }),
  },
  // US-H6.6/AC4: whoever may comment gets the counts (comments.test.ts, comments-access.test.ts).
  { id: "API-COMMENT-COUNTS", min: "reader", ok: 200, req: () => ({ method: "GET", url: "/api/workspaces/w/comments/counts?kind=guide" }) },
  // US-H6.7/AC1, AC3: whoever may comment gets the list of what they may read (comments.test.ts).
  { id: "API-COMMENT-INBOX", min: "reader", ok: 200, req: () => ({ method: "GET", url: "/api/workspaces/w/comments/inbox" }) },
  // US-H6.5/AC1: whoever may comment gets the names to mention (notifications.test.ts).
  { id: "API-MENTION-SUGGEST", min: "reader", ok: 200, req: () => ({ method: "GET", url: "/api/workspaces/w/mentions?kind=guide&path=base&q=a" }) },
  { id: "API-COLLECTION-CREATE", min: "editor", ok: 201, req: (i) => ({ method: "POST", url: "/api/workspaces/w/collections", payload: { name: `c${i}` } }) },
  { id: "API-NOTEBOOK-IMPORT", min: "editor", ok: 201, req: (i) => ({ method: "POST", url: `${NB}/notebooks?file=import-${i}.json`, headers: JSON_TYPE, payload: NOTEBOOK }) },
  {
    id: "API-NOTEBOOK-SAVE", min: "editor", ok: 200, before: (i) => imported(`save-${i}.json`),
    req: (i) => ({ method: "PUT", url: `${NB}/notebooks/save-${i}.json`, headers: { ...JSON_TYPE, "if-match": `"${sha256(NOTEBOOK)}"` }, payload: NOTEBOOK }),
  },
  { id: "API-NOTEBOOK-DELETE", min: "editor", ok: 204, before: (i) => imported(`delete-${i}.json`), req: (i) => ({ method: "DELETE", url: `${NB}/notebooks/delete-${i}.json` }) },
  { id: "API-MEMBER-SET", min: "owner", ok: 200, req: () => ({ method: "PUT", url: "/api/workspaces/w/members/temp@hub.test", payload: { role: "viewer" } }) },
  {
    id: "API-MEMBER-REMOVE", min: "owner", ok: 204, before: () => setRole(hub, "temp@hub.test", "viewer"),
    req: () => ({ method: "DELETE", url: "/api/workspaces/w/members/temp@hub.test" }),
  },
  // US-H7.5/AC6: viewers and editors read the git source; owners do the rest (a file:// URL answers 400 once past the
  // check, and with no repo attached the delete answers 404; sources.test.ts attaches real ones).
  { id: "API-SOURCE-GET", min: "viewer", ok: 200, req: () => ({ method: "GET", url: "/api/workspaces/w/source" }) },
  // H14.3 (UC-002/AC11): every member lists the repositories; sources-many.test.ts checks that no secret is in the list.
  { id: "API-SOURCE-LIST", min: "viewer", ok: 200, req: () => ({ method: "GET", url: "/api/workspaces/w/sources" }) },
  { id: "API-SOURCE-KEY", min: "owner", ok: 200, req: () => ({ method: "POST", url: "/api/workspaces/w/source/key" }) },
  { id: "API-SOURCE-TEST", min: "owner", ok: 400, req: () => ({ method: "POST", url: "/api/workspaces/w/source/test", payload: { url: "file:///srv/docs.git" } }) },
  { id: "API-SOURCE-SET", min: "owner", ok: 400, req: () => ({ method: "PUT", url: "/api/workspaces/w/source", payload: { url: "file:///srv/docs.git" } }) },
  // H14.8: a list with no address answers 400 once past the check (sources-many.test.ts attaches real ones).
  { id: "API-SOURCE-SET-MANY", min: "owner", ok: 400, req: () => ({ method: "POST", url: "/api/workspaces/w/sources/many", payload: { parent: "services", urls: [] } }) },
  { id: "API-SOURCE-DELETE", min: "owner", ok: 404, req: () => ({ method: "DELETE", url: "/api/workspaces/w/source" }) },
  // US-H7.6/AC1: editors pull; with no repo attached it answers 404 (sources-pull.test.ts attaches one).
  { id: "API-SOURCE-PULL", min: "editor", ok: 404, req: () => ({ method: "POST", url: "/api/workspaces/w/source/pull" }) },
  // US-H7.6/AC2: owners read the webhook's secret; with no repo attached it answers 404.
  { id: "API-SOURCE-WEBHOOK-GET", min: "owner", ok: 404, req: () => ({ method: "GET", url: "/api/workspaces/w/source/webhook" }) },
  // US-H7.6/AC6: viewers read the sync events (none with no repo attached).
  { id: "API-SOURCE-EVENTS", min: "viewer", ok: 200, req: () => ({ method: "GET", url: "/api/workspaces/w/source/events" }) },
  // US-H11.2/AC2: every member lists the spec repositories; owners do the rest (a file:// URL answers 400 and an unknown
  // repository 404 once past the check; spec-repos.test.ts attaches real ones).
  { id: "API-SPECREPO-LIST", min: "viewer", ok: 200, req: () => ({ method: "GET", url: "/api/workspaces/w/spec-repos" }) },
  { id: "API-SPECREPO-KEY", min: "owner", ok: 200, req: () => ({ method: "POST", url: "/api/workspaces/w/spec-repos/key" }) },
  { id: "API-SPECREPO-ADD", min: "owner", ok: 400, req: () => ({ method: "POST", url: "/api/workspaces/w/spec-repos", payload: { url: "file:///srv/specs.git" } }) },
  { id: "API-SPECREPO-REMOVE", min: "owner", ok: 404, req: () => ({ method: "DELETE", url: "/api/workspaces/w/spec-repos/none" }) },
  { id: "API-SPECREPO-WEBHOOK-GET", min: "owner", ok: 404, req: () => ({ method: "GET", url: "/api/workspaces/w/spec-repos/none/webhook" }) },
  // US-H11.3: every member reads the specs; an unknown repository answers 404 (specs.test.ts attaches real ones).
  { id: "API-SPEC-LIST", min: "viewer", ok: 404, req: () => ({ method: "GET", url: "/api/workspaces/w/spec-repos/none/specs" }) },
  // US-H11.4: and each page of them (spec-pages.test.ts attaches a real one).
  { id: "API-SPEC-GET", min: "viewer", ok: 404, req: () => ({ method: "GET", url: "/api/workspaces/w/spec-repos/none/specs/A1-alpha/spec.md" }) },
  // US-H11.5: every member sees the pull requests and the branch rules; owners preview and save rules (spec-pulls.test.ts).
  { id: "API-SPECPULL-LIST", min: "viewer", ok: 404, req: () => ({ method: "GET", url: "/api/workspaces/w/spec-repos/none/pulls" }) },
  // US-H11.6: and what one changes (spec-pull.test.ts).
  { id: "API-SPECPULL-GET", min: "viewer", ok: 404, req: () => ({ method: "GET", url: "/api/workspaces/w/spec-repos/none/pulls/1" }) },
  // US-H11.8: every member approves, with their own forge account, so never with an API token (spec-approve.test.ts).
  {
    id: "API-SPECPULL-APPROVE", min: "viewer", ok: 404, sessionOnly: true,
    req: () => ({ method: "POST", url: "/api/workspaces/w/spec-repos/none/pulls/1/approve", payload: { commit: "0".repeat(40), specs: [] } }),
  },
  { id: "API-SPECRULE-LIST", min: "viewer", ok: 404, req: () => ({ method: "GET", url: "/api/workspaces/w/spec-repos/none/rules" }) },
  { id: "API-SPECRULE-SET", min: "owner", ok: 404, req: () => ({ method: "PUT", url: "/api/workspaces/w/spec-repos/none/rules", payload: { rules: [] } }) },
  { id: "API-SPECRULE-PREVIEW", min: "owner", ok: 404, req: () => ({ method: "POST", url: "/api/workspaces/w/spec-repos/none/rules/preview", payload: { source: "spec/*", target: "*" } }) },
  // US-H3.1/AC1, AC3: owners rename the workspace (to its own name here, so the other rows keep their URLs) and a collection.
  { id: "API-WORKSPACE-UPDATE", min: "owner", ok: 200, req: () => ({ method: "PATCH", url: "/api/workspaces/w", payload: { name: "w" } }) },
  {
    id: "API-COLLECTION-UPDATE", min: "owner", ok: 200, before: (i) => made(`r${i}`),
    req: (i) => ({ method: "PATCH", url: `/api/workspaces/w/collections/r${i}`, payload: { name: `renamed-${i}` } }),
  },
  // US-H3.1/AC4: the transfer makes the owner an editor; `after` gives the role back for the rows that follow.
  {
    id: "API-WORKSPACE-TRANSFER", min: "owner", ok: 200, before: () => setRole(hub, "temp@hub.test", "viewer"),
    after: async () => {
      await setRole(hub, "owner@hub.test", "owner");
      await setRole(hub, "temp@hub.test", "viewer");
    },
    req: () => ({ method: "POST", url: "/api/workspaces/w/transfer", payload: { userId: tempId } }),
  },
  // US-H3.2/AC1: owners delete a collection and the workspace to the trash; `after` restores w for the rows that follow.
  {
    id: "API-COLLECTION-DELETE", min: "owner", ok: 200, before: (i) => made(`d${i}`),
    req: (i) => ({ method: "DELETE", url: `/api/workspaces/w/collections/d${i}` }),
  },
  { id: "API-WORKSPACE-DELETE", min: "owner", ok: 200, after: () => untrash(), req: () => ({ method: "DELETE", url: "/api/workspaces/w" }) },
];

interface Caller { name: string; role?: Role; send: Send }
const CALLERS: Caller[] = [
  ...ROLES.flatMap((role): Caller[] => [
    { name: `${role} (session)`, role, send: (o) => hub.raw(withSession(sessions[role]!, o)) },
    { name: `${role} (API token)`, role, send: (o) => hub.raw(bearer(tokens[role]!, o)) },
  ]),
  { name: "non-member (session)", send: (o) => hub.raw(withSession(sessions.outsider!, o)) },
  { name: "non-member (API token of workspace x)", send: (o) => hub.raw(bearer(tokens.outsider!, o)) },
];

/** Routes outside a workspace: what an anonymous caller, a member's session, an org admin's session and an API token get. */
interface AccountRoute { id: string; req: (i: number) => InjectOptions; anonymous: number; member: number; admin: number; token: number }
const ACCOUNT_ROUTES: AccountRoute[] = [
  { id: "API-AUTH-SETUP", anonymous: 403, member: 403, admin: 403, token: 403, req: () => ({ method: "POST", url: "/api/auth/setup", payload: { token: "nope", email: "x@hub.test", password: "x-password" } }) },
  { id: "API-AUTH-LOGIN", anonymous: 401, member: 401, admin: 401, token: 401, req: () => ({ method: "POST", url: "/api/auth/login", payload: { email: "ghost@hub.test", password: "wrong-password" } }) },
  { id: "API-AUTH-LOGOUT", anonymous: 401, member: 204, admin: 204, token: 403, req: () => ({ method: "POST", url: "/api/auth/logout" }) },
  { id: "API-AUTH-ME", anonymous: 401, member: 200, admin: 200, token: 200, req: () => ({ method: "GET", url: "/api/auth/me" }) },
  { id: "API-USER-LIST", anonymous: 401, member: 403, admin: 200, token: 403, req: () => ({ method: "GET", url: "/api/users" }) },
  { id: "API-USER-CREATE", anonymous: 401, member: 403, admin: 201, token: 403, req: (i) => ({ method: "POST", url: "/api/users", payload: { email: `new${i}@hub.test`, password: "new-password" } }) },
  { id: "API-USER-UPDATE", anonymous: 401, member: 403, admin: 200, token: 403, req: (i) => ({ method: "PATCH", url: `/api/users/${tempId}`, payload: { name: `Temp ${i}` } }) },
  // US-H3.3/AC1, AC3: org admins only; offboarding an unknown user answers 404 (user-admin.test.ts offboards real ones).
  { id: "API-USER-WORKSPACES", anonymous: 401, member: 403, admin: 200, token: 403, req: () => ({ method: "GET", url: `/api/users/${tempId}/workspaces` }) },
  { id: "API-USER-OFFBOARD", anonymous: 401, member: 403, admin: 404, token: 403, req: () => ({ method: "POST", url: "/api/users/nobody/offboard" }) },
  // US-H5.1/AC5: any signed-in caller lists the groups; the rest is an org admin's (groups.test.ts).
  { id: "API-GROUP-LIST", anonymous: 401, member: 200, admin: 200, token: 200, req: () => ({ method: "GET", url: "/api/groups" }) },
  { id: "API-GROUP-GET", anonymous: 401, member: 403, admin: 200, token: 403, req: () => ({ method: "GET", url: `/api/groups/${groupId}` }) },
  { id: "API-GROUP-CREATE", anonymous: 401, member: 403, admin: 201, token: 403, req: (i) => ({ method: "POST", url: "/api/groups", payload: { name: `group ${i}` } }) },
  { id: "API-GROUP-UPDATE", anonymous: 401, member: 403, admin: 200, token: 403, req: (i) => ({ method: "PATCH", url: `/api/groups/${groupId}`, payload: { name: `Partners ${i}` } }) },
  { id: "API-GROUP-DELETE", anonymous: 401, member: 403, admin: 404, token: 403, req: () => ({ method: "DELETE", url: "/api/groups/nope" }) },
  { id: "API-GROUP-MEMBER-SET", anonymous: 401, member: 403, admin: 200, token: 403, req: () => ({ method: "PUT", url: `/api/groups/${groupId}/members/temp@hub.test` }) },
  { id: "API-GROUP-MEMBER-REMOVE", anonymous: 401, member: 403, admin: 404, token: 403, req: () => ({ method: "DELETE", url: "/api/groups/nope/members/temp@hub.test" }) },
  { id: "API-TOKEN-CREATE", anonymous: 401, member: 201, admin: 201, token: 403, req: (i) => ({ method: "POST", url: "/api/tokens", payload: { name: `t${i}`, workspace: "w", role: "viewer" } }) },
  { id: "API-TOKEN-LIST", anonymous: 401, member: 200, admin: 200, token: 403, req: () => ({ method: "GET", url: "/api/tokens" }) },
  { id: "API-TOKEN-DELETE", anonymous: 401, member: 404, admin: 404, token: 403, req: () => ({ method: "DELETE", url: "/api/tokens/0000000000000000" }) },
  { id: "API-WORKSPACE-CREATE", anonymous: 401, member: 201, admin: 201, token: 403, req: (i) => ({ method: "POST", url: "/api/workspaces", payload: { name: `ws${i}` } }) },
  { id: "API-WORKSPACE-LIST", anonymous: 401, member: 200, admin: 200, token: 200, req: () => ({ method: "GET", url: "/api/workspaces" }) },
  // US-H2.3/AC1: the API picker, filtered to the caller's workspaces (apiref.test.ts)
  { id: "API-APIREF-LIST", anonymous: 401, member: 200, admin: 200, token: 200, req: () => ({ method: "GET", url: "/api/apiref" }) },
  // US-H1.6: public; a test hub has no web build, so every caller gets 404 (web-ui-api.test.ts serves one).
  { id: "API-WEB-STATIC", anonymous: 404, member: 404, admin: 404, token: 404, req: () => ({ method: "GET", url: "/w/w/c/c" }) },
  // US-H1.8/AC2: public, for the image's HEALTHCHECK.
  { id: "API-HEALTH-CHECK", anonymous: 200, member: 200, admin: 200, token: 200, req: () => ({ method: "GET", url: "/healthz" }) },
  // US-H2.4/AC5, AC6: llms.txt and the Copy page menu's settings, for any signed-in caller (markdown.test.ts)
  { id: "API-LLMS-TXT", anonymous: 401, member: 200, admin: 200, token: 200, req: () => ({ method: "GET", url: "/llms.txt" }) },
  // US-H10.3: the hub's logo and favicon: anyone reads them, an org admin's session sets them (brand.test.ts)
  { id: "API-HUBBRAND-GET", anonymous: 200, member: 200, admin: 200, token: 200, req: () => ({ method: "GET", url: "/api/hub/brand" }) },
  { id: "API-HUBBRAND-SET", anonymous: 401, member: 403, admin: 200, token: 403, req: () => ({ method: "PUT", url: "/api/hub/brand", payload: {} }) },
  { id: "API-HUB-CONFIG", anonymous: 200, member: 200, admin: 200, token: 200, req: () => ({ method: "GET", url: "/api/hub/config" }) },
  // US-H4.1/AC2: an API token only, never a session (mcp.test.ts)
  {
    id: "API-MCP-ENDPOINT", anonymous: 401, member: 401, admin: 401, token: 200,
    req: () => ({ method: "POST", url: "/mcp", headers: { accept: "application/json, text/event-stream" }, payload: { jsonrpc: "2.0", id: 1, method: "ping" } }),
  },
  // US-H2.4/AC4: public, the ticket is the credential; an unknown one answers 404 to everyone
  { id: "API-MELAIO-FETCH", anonymous: 404, member: 404, admin: 404, token: 404, req: () => ({ method: "GET", url: "/api/melaio-open/nope" }) },
  // US-H2.5/AC7, AC8: any signed-in caller searches their own workspaces; only an org admin rebuilds the index.
  { id: "API-SEARCH-QUERY", anonymous: 401, member: 200, admin: 200, token: 200, req: () => ({ method: "GET", url: "/api/search?q=refund" }) },
  { id: "API-SEARCH-REINDEX", anonymous: 401, member: 403, admin: 200, token: 403, req: () => ({ method: "POST", url: "/api/search/reindex" }) },
  // US-H5.4: public; this hub has HUB_PUBLIC_DOCS off, so every caller gets 404 (public.test.ts turns it on).
  { id: "API-PUBLIC-TREE", anonymous: 404, member: 404, admin: 404, token: 404, req: () => ({ method: "GET", url: "/api/public/w" }) },
  { id: "API-PUBLIC-PAGE", anonymous: 404, member: 404, admin: 404, token: 404, req: () => ({ method: "GET", url: "/api/public/w/page?path=base" }) },
  { id: "API-PUBLIC-ASSET", anonymous: 404, member: 404, admin: 404, token: 404, req: () => ({ method: "GET", url: "/api/public/w/asset/shot.png?page=base" }) },
  { id: "API-PUBLIC-SEARCH", anonymous: 404, member: 404, admin: 404, token: 404, req: () => ({ method: "GET", url: "/api/public/w/search?q=base" }) },
  { id: "API-PUBLIC-MARKDOWN", anonymous: 404, member: 404, admin: 404, token: 404, req: () => ({ method: "GET", url: "/api/public/w/markdown/base" }) },
  { id: "API-PUBLIC-LLMS", anonymous: 404, member: 404, admin: 404, token: 404, req: () => ({ method: "GET", url: "/api/public/w/llms.txt" }) },
  { id: "API-PUBLIC-ROBOTS", anonymous: 200, member: 200, admin: 200, token: 200, req: () => ({ method: "GET", url: "/robots.txt" }) },
  { id: "API-PUBLIC-SITEMAPS", anonymous: 404, member: 404, admin: 404, token: 404, req: () => ({ method: "GET", url: "/sitemap.xml" }) },
  { id: "API-PUBLIC-SITEMAP", anonymous: 404, member: 404, admin: 404, token: 404, req: () => ({ method: "GET", url: "/api/public/w/sitemap.xml" }) },
  // US-H12.5/AC1: a site's domain is an org admin's to set, not a workspace owner's (domains.test.ts).
  { id: "API-SITE-DOMAIN-SET", anonymous: 401, member: 403, admin: 200, token: 403, req: () => ({ method: "PUT", url: "/api/workspaces/w/site/domain", payload: { domain: "docs.example.com" } }) },
  // US-H7.6/AC2: public, the signature is the credential; w has no repo, so every caller gets 401 (sources-pull.test.ts).
  { id: "API-SOURCE-WEBHOOK", anonymous: 401, member: 401, admin: 401, token: 401, req: () => ({ method: "POST", url: "/api/workspaces/w/source/webhook", payload: { ref: "refs/heads/main" } }) },
  // US-H11.2/AC3: public, the signature is the credential; an unknown repository answers as a bad signature does.
  { id: "API-SPECREPO-WEBHOOK", anonymous: 401, member: 401, admin: 401, token: 401, req: () => ({ method: "POST", url: "/api/workspaces/w/spec-repos/none/webhook", payload: { ref: "refs/heads/main" } }) },
  // US-H6.5/AC4: the caller's own notifications, for sessions.
  { id: "API-NOTIFY-LIST", anonymous: 401, member: 200, admin: 200, token: 403, req: () => ({ method: "GET", url: "/api/notifications" }) },
  { id: "API-NOTIFY-READ", anonymous: 401, member: 200, admin: 200, token: 403, req: () => ({ method: "POST", url: "/api/notifications/read", payload: { all: true } }) },
  // US-H11.7: the caller's own forge accounts, for sessions; this hub has no OAuth client, so there is nothing to connect
  // (forge-accounts.test.ts configures both).
  { id: "API-FORGE-LIST", anonymous: 401, member: 200, admin: 200, token: 403, req: () => ({ method: "GET", url: "/api/forge" }) },
  { id: "API-FORGE-CONNECT", anonymous: 401, member: 404, admin: 404, token: 403, req: () => ({ method: "GET", url: "/api/forge/github/connect" }) },
  { id: "API-FORGE-CALLBACK", anonymous: 401, member: 404, admin: 404, token: 403, req: () => ({ method: "GET", url: "/api/forge/github/callback?code=x&state=y" }) },
  { id: "API-FORGE-DISCONNECT", anonymous: 401, member: 404, admin: 404, token: 403, req: () => ({ method: "DELETE", url: "/api/forge/github" }) },
  // US-H3.2/AC3–AC5: the trash, for sessions; an unknown item answers 404 to everyone (trash.test.ts checks owners).
  { id: "API-TRASH-LIST", anonymous: 401, member: 200, admin: 200, token: 403, req: () => ({ method: "GET", url: "/api/trash" }) },
  { id: "API-TRASH-RESTORE", anonymous: 401, member: 404, admin: 404, token: 403, req: () => ({ method: "POST", url: "/api/trash/nope/restore" }) },
  { id: "API-TRASH-PURGE", anonymous: 401, member: 404, admin: 404, token: 403, req: () => ({ method: "DELETE", url: "/api/trash/nope" }) },
];

describe("US-H1.3/AC5 one access table for every route", () => {
  it("the tables of this file cover ACCESS, and each workspace route needs the role AC5 gives it", () => {
    const tested = [...WORKSPACE_ROUTES.map((r) => r.id), ...ACCOUNT_ROUTES.map((r) => r.id)].sort();
    expect(tested).toEqual(Object.keys(ACCESS).sort());
    for (const r of WORKSPACE_ROUTES) expect(ACCESS[r.id], r.id).toBe(r.min);
  });

  it("refuses to register a route that has no access rule", async () => {
    const app = Fastify();
    accessControl(app, {} as AuthService);
    expect(() => app.get("/api/unlisted", async () => ({}))).toThrow(/no access rule/);
    expect(() => app.get("/api/unknown", { config: { apiId: "API-NOT-IN-TABLE" } }, async () => ({}))).toThrow(/no access rule/);
    await app.close();
  });
});

describe("US-H1.3/AC5 permission matrix: workspace routes", () => {
  for (const route of WORKSPACE_ROUTES) {
    for (const caller of CALLERS) {
      const need = route.need ?? route.min;
      const refused = route.sessionOnly && caller.name.includes("API token");
      const want = !caller.role ? 404 : refused ? 403 : rank(caller.role) >= rank(need === "reader" ? "viewer" : need) ? route.ok : 403;
      it(`${route.id} as ${caller.name} → ${want}`, async () => {
        const i = ++n;
        await route.before?.(i, caller);
        try {
          const res = await caller.send(route.req(i));
          expect(res.statusCode, res.body).toBe(want);
          expect(res.headers["x-api-id"]).toBe(route.id);
        } finally {
          await route.after?.(i);
        }
      });
    }
    it(`${route.id} without a session or token → 401`, async () => {
      expect((await hub.raw(route.req(++n))).statusCode).toBe(401);
    });
  }
});

describe("US-H1.3/AC5 permission matrix: routes outside a workspace", () => {
  for (const route of ACCOUNT_ROUTES) {
    it(`${route.id}: anonymous ${route.anonymous}, member ${route.member}, org admin ${route.admin}, API token ${route.token}`, async () => {
      const callers: Record<"anonymous" | "member" | "admin" | "token", Send> = {
        anonymous: (o) => hub.raw(o),
        member: async (o) => hub.raw(withSession(await login(hub.raw, "viewer@hub.test", "viewer@hub.test-password"), o)),
        admin: async (o) => hub.raw(withSession(await login(hub.raw, ADMIN.email, ADMIN.password), o)),
        token: (o) => hub.raw(bearer(tokens.viewer!, o)),
      };
      for (const who of ["anonymous", "member", "admin", "token"] as const) {
        const res = await callers[who](route.req(++n));
        expect(res.statusCode, `${who}: ${res.body}`).toBe(route[who]);
        expect(res.headers["x-api-id"]).toBe(route.id);
      }
    });
  }

  it("API-WORKSPACE-LIST shows a caller only their workspaces", async () => {
    const names = async (send: Send): Promise<string[]> =>
      (await send({ method: "GET", url: "/api/workspaces" })).json().workspaces.map((w: { name: string }) => w.name);
    const viewer = await names((o) => hub.raw(withSession(sessions.viewer!, o)));
    expect(viewer).toContain("w");
    expect(viewer).not.toContain("x");
    expect(await names((o) => hub.raw(withSession(sessions.outsider!, o)))).toEqual(["x"]);
    expect(await names((o) => hub.raw(bearer(tokens.viewer!, o)))).toEqual(["w"]);
    expect(await names((o) => hub.app.inject(o))).toEqual(expect.arrayContaining(["w", "x"]));
  });
});

/** H13.2: the only non-public endpoints a shared-only token calls: a new one must be added here on purpose. */
const SHARED_ONLY = [
  "API-AUTH-ME", "API-WORKSPACE-LIST", "API-BRAND-GET", "API-GUIDE-TREE", "API-GUIDE-GET", "API-GUIDE-ENDPOINTS", "API-GUIDE-LINKS",
  "API-GUIDE-ASSET", "API-APIREF-LIST", "API-APIREF-GET", "API-APIREF-SPEC", "API-PAGE-MARKDOWN", "API-LLMS-TXT", "API-SEARCH-QUERY",
  "API-MCP-ENDPOINT",
];

describe("H13.2 permission matrix: a shared-only token", () => {
  it("UC-001/RULE-02: an owner's shared-only token calls the reading endpoints of the list; every other one answers 403", async () => {
    // The guide base and the API api are shared with a group the owner is in.
    const setup: InjectOptions[] = [
      { method: "PUT", url: `/api/groups/${groupId}/members/owner@hub.test` },
      { method: "PUT", url: "/api/workspaces/w/audience", payload: { page: "base", audience: "groups", groups: [groupId] } },
      { method: "PUT", url: "/api/workspaces/w/audience", payload: { api: "api", audience: "groups", groups: [groupId] } },
    ];
    for (const opts of setup) {
      const res = await hub.app.inject(opts);
      expect(res.statusCode, res.body).toBe(200);
    }
    const token = await mint(sessions.owner!, "w", "reader");

    const routes = [...WORKSPACE_ROUTES, ...ACCOUNT_ROUTES].filter((r) => ACCESS[r.id] !== "public");
    const want = Object.fromEntries([...routes.map((r) => [r.id, 403]), ...SHARED_ONLY.map((id) => [id, 200])]);
    const got: Record<string, number> = {};
    for (const route of routes) got[route.id] = (await hub.raw(bearer(token, route.req(++n)))).statusCode;
    expect(got).toEqual(want);
  });
});

describe("US-H1.3/AC4 members", () => {
  it("an owner sets members' roles; removing or demoting the last owner answers 409", async () => {
    const owner: Send = (o) => hub.raw(withSession(sessions.owner!, o));
    const editor: Send = (o) => hub.raw(withSession(sessions.editor!, o));
    expect((await owner({ method: "POST", url: "/api/workspaces", payload: { name: "solo" } })).statusCode).toBe(201);
    const members = async (send: Send) => (await send({ method: "GET", url: "/api/workspaces/solo/members" })).json().members;
    expect(await members(owner)).toEqual([{ id: expect.any(String), email: "owner@hub.test", name: "owner", role: "owner" }]);
    const set = (send: Send, email: string, role: unknown) => send({ method: "PUT", url: `/api/workspaces/solo/members/${email}`, payload: { role } });
    const remove = (send: Send, email: string) => send({ method: "DELETE", url: `/api/workspaces/solo/members/${email}` });

    const added = await set(owner, "editor@hub.test", "editor");
    expect(added.statusCode).toBe(200);
    expect(added.headers["x-api-id"]).toBe("API-MEMBER-SET");
    expect(added.json()).toEqual({ id: expect.any(String), email: "editor@hub.test", name: "editor", role: "editor" });
    expect((await set(owner, "owner@hub.test", "editor")).statusCode).toBe(409);
    expect((await remove(owner, "owner@hub.test")).statusCode).toBe(409);
    expect((await set(owner, "viewer@hub.test", "admin")).statusCode).toBe(400);
    expect((await set(owner, "nobody@hub.test", "viewer")).statusCode).toBe(404);
    expect((await set(editor, "viewer@hub.test", "viewer")).statusCode).toBe(403);

    // Two owners: either can step down.
    expect((await set(owner, "editor@hub.test", "owner")).statusCode).toBe(200);
    expect((await set(owner, "owner@hub.test", "viewer")).statusCode).toBe(200);
    expect((await set(owner, "viewer@hub.test", "viewer")).statusCode).toBe(403);
    const removed = await remove(editor, "owner@hub.test");
    expect(removed.statusCode).toBe(204);
    expect(removed.headers["x-api-id"]).toBe("API-MEMBER-REMOVE");
    expect((await remove(editor, "editor@hub.test")).statusCode).toBe(409);
    expect((await set(editor, "editor@hub.test", "viewer")).statusCode).toBe(409);
    expect(await members(editor)).toEqual([{ id: expect.any(String), email: "editor@hub.test", name: "editor", role: "owner" }]);
    expect((await owner({ method: "GET", url: "/api/workspaces/solo/members" })).statusCode).toBe(404);
  });
});
