// Metadata tables (US-H1.2): workspaces → collections → notebooks. The notebooks themselves are files on disk.
// The SQLite and Postgres tables have the same names, columns and JS keys, so one store runs on both (AC8).
import { integer as pgInteger, pgTable, primaryKey as pgPrimaryKey, text as pgText, unique as pgUnique } from "drizzle-orm/pg-core";
import { integer, primaryKey, sqliteTable, text, unique } from "drizzle-orm/sqlite-core";

export const workspaces = sqliteTable("workspaces", {
  id: text("id").primaryKey(),
  /** US-H3.2: `~<id>` while in the trash, so the name is free and no lookup by name finds it. */
  name: text("name").notNull().unique(),
  createdAt: text("created_at").notNull(),
  /** US-H3.2: when it went to the trash; null while it is live. */
  deletedAt: text("deleted_at"),
  /** US-H3.2: its name before it went to the trash. */
  trashedName: text("trashed_name"),
});

export const collections = sqliteTable("collections", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  createdAt: text("created_at").notNull(),
  deletedAt: text("deleted_at"),
  trashedName: text("trashed_name"),
}, (t) => [unique().on(t.workspaceId, t.name)]);

export const notebooks = sqliteTable("notebooks", {
  id: text("id").primaryKey(),
  collectionId: text("collection_id").notNull().references(() => collections.id, { onDelete: "cascade" }),
  path: text("path").notNull(),
  kind: text("kind").notNull(),
  name: text("name").notNull(),
  sha: text("sha").notNull(),
  updatedBy: text("updated_by"),
  updatedAt: text("updated_at").notNull(),
}, (t) => [unique().on(t.collectionId, t.path)]);

// US-H1.3: local users, their sessions and API tokens, and workspace members.
export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  /** "admin" (org admin) or "member". */
  orgRole: text("org_role").notNull(),
  disabledAt: text("disabled_at"),
  createdAt: text("created_at").notNull(),
});

export const sessions = sqliteTable("sessions", {
  /** The sha256 of the session id the cookie holds. */
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  csrf: text("csrf").notNull(),
  createdAt: text("created_at").notNull(),
  expiresAt: text("expires_at").notNull(),
});

export const members = sqliteTable("members", {
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: text("role").notNull(),
}, (t) => [primaryKey({ columns: [t.workspaceId, t.userId] })]);

export const apiTokens = sqliteTable("api_tokens", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  role: text("role").notNull(),
  /** argon2id hash of the token's secret part. */
  secretHash: text("secret_hash").notNull(),
  createdAt: text("created_at").notNull(),
  /** US-H3.4: when a request last used it (written at most once a minute); null when never. */
  lastUsedAt: text("last_used_at"),
});

// US-H1.4: env secrets, sealed with AES-256-GCM under HUB_SECRET_KEY; a key's check value tells a wrong key at start-up.
export const secretKeys = sqliteTable("secret_keys", {
  /** The key's id (src/secrets/cipher.ts). */
  id: text("id").primaryKey(),
  /** A known text sealed with the key. */
  checkValue: text("check_value").notNull(),
  createdAt: text("created_at").notNull(),
});

export const envSecrets = sqliteTable("env_secrets", {
  notebookId: text("notebook_id").notNull().references(() => notebooks.id, { onDelete: "cascade" }),
  /** The profile's id; "" for the env's own vars. */
  profile: text("profile").notNull(),
  name: text("name").notNull(),
  keyId: text("key_id").notNull(),
  /** base64(nonce 12 bytes | ciphertext | GCM tag 16 bytes); never the plain value. */
  value: text("value").notNull(),
  updatedBy: text("updated_by"),
  updatedAt: text("updated_at").notNull(),
}, (t) => [primaryKey({ columns: [t.notebookId, t.profile, t.name] })]);

// US-H3.6: variables every run of a workspace gets under its env; a secret one sealed like env secrets.
export const workspaceEnv = sqliteTable("workspace_env", {
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  /** "1": secret (value sealed, or "" when not set); "0": plain. */
  secret: text("secret").notNull(),
  value: text("value").notNull(),
  /** The key that sealed a secret value; null for a plain or empty one. */
  keyId: text("key_id"),
  updatedBy: text("updated_by"),
  updatedAt: text("updated_at").notNull(),
}, (t) => [primaryKey({ columns: [t.workspaceId, t.name] })]);

// US-H3.8: who revealed which env secret of a workspace and when; never the value.
export const secretReveals = sqliteTable("secret_reveals", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull(),
  collection: text("collection").notNull(),
  env: text("env").notNull(),
  profile: text("profile").notNull(),
  name: text("name").notNull(),
  at: text("at").notNull(),
});

// US-H5.1: org-wide user groups, kept by org admins; doc audiences (US-H5.2) name them. Read access only: no role.
export const userGroups = sqliteTable("user_groups", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  /** The name in lower case: names are unique without regard to case. */
  nameKey: text("name_key").notNull().unique(),
  createdAt: text("created_at").notNull(),
});

export const userGroupMembers = sqliteTable("user_group_members", {
  groupId: text("group_id").notNull().references(() => userGroups.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  addedAt: text("added_at").notNull(),
}, (t) => [primaryKey({ columns: [t.groupId, t.userId] })]);

// US-H5.2: who reads each part of a workspace's docs portal (storage/audience.ts gives the paths' form).
export const docAudiences = sqliteTable("doc_audiences", {
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  /** "guide" or "apiref". */
  kind: text("kind").notNull(),
  path: text("path").notNull(),
  /** "members", "groups" or "public". */
  audience: text("audience").notNull(),
  /** A JSON array of user_groups ids; "[]" unless audience is groups. */
  groupIds: text("group_ids").notNull(),
  /** An endpoint's operation key (operationId, else "METHOD path"), how an OpenAPI re-sync finds it again. */
  opKey: text("op_key"),
  updatedBy: text("updated_by"),
  updatedAt: text("updated_at").notNull(),
}, (t) => [primaryKey({ columns: [t.workspaceId, t.kind, t.path] })]);

// US-H5.5: a workspace's own public site slug, unique on the hub (storage/slugs.ts).
export const siteSlugs = sqliteTable("site_slugs", {
  workspaceId: text("workspace_id").primaryKey().references(() => workspaces.id, { onDelete: "cascade" }),
  slug: text("slug").notNull().unique(),
  updatedBy: text("updated_by"),
  updatedAt: text("updated_at").notNull(),
});

// US-H12.5: the domain a workspace's public site has for itself, unique on the hub (storage/slugs.ts).
export const siteDomains = sqliteTable("site_domains", {
  workspaceId: text("workspace_id").primaryKey().references(() => workspaces.id, { onDelete: "cascade" }),
  domain: text("domain").notNull().unique(),
  updatedBy: text("updated_by"),
  updatedAt: text("updated_at").notNull(),
});

// US-H5.5: an old site slug, redirecting to its workspace's current site.
export const siteRedirects = sqliteTable("site_redirects", {
  slug: text("slug").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  createdAt: text("created_at").notNull(),
});

// US-H5.5: a guide page's or folder's own slug (kind "guide", path as in doc_audiences) or an API's (kind "api", its
// collection's id).
export const docSlugs = sqliteTable("doc_slugs", {
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  path: text("path").notNull(),
  slug: text("slug").notNull(),
  updatedBy: text("updated_by"),
  updatedAt: text("updated_at").notNull(),
}, (t) => [primaryKey({ columns: [t.workspaceId, t.kind, t.path] })]);

// US-H5.5: an old URL inside a site: a guide page's (kind "guide": the old path after /<site>/ → the page's guide path)
// or an API's (kind "api": the old slug → the collection's id).
export const docRedirects = sqliteTable("doc_redirects", {
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  fromPath: text("from_path").notNull(),
  toPath: text("to_path").notNull(),
  createdAt: text("created_at").notNull(),
}, (t) => [primaryKey({ columns: [t.workspaceId, t.kind, t.fromPath] })]);

// US-H5.6: who changed which audience or slug of a workspace, when, and from what to what (storage/history.ts). The
// values are JSON ("null": none of its own); user_id is no reference, so an entry outlives anything.
export const publishEvents = sqliteTable("publish_events", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  userId: text("user_id"),
  /** "audience", "slug" or "site". */
  kind: text("kind").notNull(),
  target: text("target").notNull(),
  oldValue: text("old_value").notNull(),
  newValue: text("new_value").notNull(),
  at: text("at").notNull(),
});

// US-H4.6: the notebooks and guides in the trash. A trashed notebook keeps its row (and so its secrets) under the path
// `~<id>`; a trashed guide's audience and slug wait under that path too.
export const trashItems = sqliteTable("trash_items", {
  /** A notebook's is its id in `notebooks`. */
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  /** A notebook's collection; null for a guide. */
  collectionId: text("collection_id").references(() => collections.id, { onDelete: "cascade" }),
  /** "notebook" or "guide". */
  kind: text("kind").notNull(),
  /** Its path before it went to the trash. */
  path: text("path").notNull(),
  deletedBy: text("deleted_by"),
  deletedAt: text("deleted_at").notNull(),
});

// US-H6.1: comment threads on the docs' pages (storage/comments.ts). User ids are no references, as in publish_events.
export const commentThreads = sqliteTable("comment_threads", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  /** "guide", "apiref" or "notebook". */
  targetKind: text("target_kind").notNull(),
  /** A guide's or API Reference page's path in doc_audiences; a notebook's id. US-H6.3: `~…` once the page went (storage/threads.ts). */
  targetKey: text("target_key").notNull(),
  /** The selected text it is about, as JSON (US-H6.2); null: the whole page. */
  anchor: text("anchor"),
  /** "open", "outdated" (US-H6.2), "resolved" or "orphaned" (US-H6.3). */
  state: text("state").notNull(),
  /** "members" (US-H6.4 adds "shared"). */
  visibility: text("visibility").notNull(),
  /** US-H6.3: an endpoint's operation key, as in doc_audiences; null on any other page and on older threads. */
  opKey: text("op_key"),
  /** US-H6.3: who resolved it and when, kept while it is orphaned; null when it isn't resolved. */
  resolvedBy: text("resolved_by"),
  resolvedAt: text("resolved_at"),
  createdBy: text("created_by").notNull(),
  createdAt: text("created_at").notNull(),
});

export const comments = sqliteTable("comments", {
  id: text("id").primaryKey(),
  threadId: text("thread_id").notNull().references(() => commentThreads.id, { onDelete: "cascade" }),
  authorId: text("author_id").notNull(),
  /** Markdown; "" once deleted. */
  markdown: text("markdown").notNull(),
  createdAt: text("created_at").notNull(),
  editedAt: text("edited_at"),
  /** Set on a deleted first comment whose replies are kept; any other deleted comment's row goes. */
  deletedAt: text("deleted_at"),
});

// US-H6.5: who is told of which comment (storage/notifications.ts); one per user and comment.
export const notifications = sqliteTable("notifications", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  commentId: text("comment_id").notNull().references(() => comments.id, { onDelete: "cascade" }),
  /** "mention", or "reply" in a thread they commented in. */
  kind: text("kind").notNull(),
  createdAt: text("created_at").notNull(),
  readAt: text("read_at"),
}, (t) => [unique().on(t.userId, t.commentId)]);

// US-H7.5, H14.1: a workspace's git sources (SCR-MANAGE-SOURCES), each at its own guide folder. Its token and deploy key are
// sealed by SecretService like env secrets (key_id: the key that sealed them); the content stays files in the guides folder.
export const docsSources = sqliteTable("docs_sources", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  /** The guide folder it is shown at; '' is the root. */
  mount: text("mount").notNull(),
  /** The owner id its secrets are sealed with (SecretService.sealSource): the workspace's for a carried-over source. */
  sealId: text("seal_id").notNull(),
  /** "attached": the repo is shown; "key": only a deploy key generated for it so far; "failed": its clone failed (H14.8). */
  state: text("state").notNull(),
  url: text("url").notNull(),
  branch: text("branch").notNull(),
  folder: text("folder"),
  /** "none", "token" or "ssh". */
  credential: text("credential").notNull(),
  token: text("token"),
  privateKey: text("private_key"),
  keyId: text("key_id"),
  publicKey: text("public_key"),
  head: text("head"),
  lastPullAt: text("last_pull_at"),
  lastPushAt: text("last_push_at"),
  lastError: text("last_error"),
  attachedBy: text("attached_by"),
  attachedAt: text("attached_at"),
  updatedAt: text("updated_at").notNull(),
  /** US-H7.6/AC2: the secret API-SOURCE-WEBHOOK checks a push's signature with, sealed like the token (key_id). */
  webhookSecret: text("webhook_secret"),
  /** US-H12.4: 1 while its guides are read only in the hub; 0, or null on a source attached before it: editable. */
  readOnly: integer("read_only"),
}, (t) => [unique().on(t.workspaceId, t.mount)]);

// US-H7.6/AC6: a git source's sync events (the attach and each pull); SCR-MANAGE-SOURCES shows the last 20, older ones
// are deleted.
export const gitSyncEvents = sqliteTable("git_sync_events", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  /** What started it: "attach", "manual" (Pull now), "webhook" or "schedule". */
  kind: text("kind").notNull(),
  /** "updated", "unchanged", "rebased" or "failed". */
  result: text("result").notNull(),
  /** The head commit after it; before it, for a failure. */
  commit: text("commit_id"),
  error: text("error"),
  at: text("at").notNull(),
  /** H14.1: the docs source; none, from before docs_sources: the workspace's root. */
  sourceId: text("source_id"),
});

// US-H11.2: a workspace's spec repositories (SCR-MANAGE-SPECREPOS); each one's bare clone is .spec-repos/<id>. A row with an
// empty url is a deploy key no repository uses yet, one per workspace at most (the unique pair).
export const specRepos = sqliteTable("spec_repos", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  url: text("url").notNull(),
  /** "none", "token" or "ssh". */
  credential: text("credential").notNull(),
  /** token, private_key and webhook_secret are sealed by SecretService (key_id: the key that sealed them). */
  token: text("token"),
  privateKey: text("private_key"),
  webhookSecret: text("webhook_secret"),
  keyId: text("key_id"),
  publicKey: text("public_key"),
  defaultBranch: text("default_branch"),
  head: text("head"),
  lastFetchAt: text("last_fetch_at"),
  lastError: text("last_error"),
  addedBy: text("added_by"),
  addedAt: text("added_at").notNull(),
}, (t) => [unique().on(t.workspaceId, t.url)]);

// US-H11.5: a spec repository's branch rules, in the owner's order; they filter its pull requests (SCR-SPEC-PULLS).
export const specRules = sqliteTable("spec_rules", {
  specRepoId: text("spec_repo_id").notNull().references(() => specRepos.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  /** Branch patterns, where * matches any text. */
  source: text("source").notNull(),
  target: text("target").notNull(),
}, (t) => [primaryKey({ columns: [t.specRepoId, t.position] })]);

// US-H11.7: a member's GitHub and GitLab accounts (SCR-ACCOUNT-FORGES), one per forge. The tokens are sealed by SecretService
// (key_id: the key that sealed them); a disconnected account keeps its name and the reason, and has none.
export const forgeAccounts = sqliteTable("forge_accounts", {
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  forge: text("forge").notNull(),
  login: text("login").notNull(),
  name: text("name").notNull(),
  avatarUrl: text("avatar_url").notNull(),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  expiresAt: text("expires_at"),
  keyId: text("key_id"),
  disconnected: text("disconnected"),
  connectedAt: text("connected_at").notNull(),
}, (t) => [primaryKey({ columns: [t.userId, t.forge] })]);

export const sqliteTables = {
  workspaces, collections, notebooks, users, sessions, members, apiTokens, secretKeys, envSecrets, workspaceEnv, secretReveals,
  userGroups, userGroupMembers, docAudiences, siteSlugs, siteDomains, siteRedirects, docSlugs, docRedirects, publishEvents, trashItems,
  commentThreads, comments, notifications, docsSources, gitSyncEvents, specRepos, specRules, forgeAccounts,
};

const pgWorkspaces = pgTable("workspaces", {
  id: pgText("id").primaryKey(),
  name: pgText("name").notNull().unique(),
  createdAt: pgText("created_at").notNull(),
  deletedAt: pgText("deleted_at"),
  trashedName: pgText("trashed_name"),
});

const pgCollections = pgTable("collections", {
  id: pgText("id").primaryKey(),
  workspaceId: pgText("workspace_id").notNull().references(() => pgWorkspaces.id, { onDelete: "cascade" }),
  name: pgText("name").notNull(),
  createdAt: pgText("created_at").notNull(),
  deletedAt: pgText("deleted_at"),
  trashedName: pgText("trashed_name"),
}, (t) => [pgUnique().on(t.workspaceId, t.name)]);

const pgNotebooks = pgTable("notebooks", {
  id: pgText("id").primaryKey(),
  collectionId: pgText("collection_id").notNull().references(() => pgCollections.id, { onDelete: "cascade" }),
  path: pgText("path").notNull(),
  kind: pgText("kind").notNull(),
  name: pgText("name").notNull(),
  sha: pgText("sha").notNull(),
  updatedBy: pgText("updated_by"),
  updatedAt: pgText("updated_at").notNull(),
}, (t) => [pgUnique().on(t.collectionId, t.path)]);

const pgUsers = pgTable("users", {
  id: pgText("id").primaryKey(),
  email: pgText("email").notNull().unique(),
  name: pgText("name").notNull(),
  passwordHash: pgText("password_hash").notNull(),
  orgRole: pgText("org_role").notNull(),
  disabledAt: pgText("disabled_at"),
  createdAt: pgText("created_at").notNull(),
});

const pgSessions = pgTable("sessions", {
  id: pgText("id").primaryKey(),
  userId: pgText("user_id").notNull().references(() => pgUsers.id, { onDelete: "cascade" }),
  csrf: pgText("csrf").notNull(),
  createdAt: pgText("created_at").notNull(),
  expiresAt: pgText("expires_at").notNull(),
});

const pgMembers = pgTable("members", {
  workspaceId: pgText("workspace_id").notNull().references(() => pgWorkspaces.id, { onDelete: "cascade" }),
  userId: pgText("user_id").notNull().references(() => pgUsers.id, { onDelete: "cascade" }),
  role: pgText("role").notNull(),
}, (t) => [pgPrimaryKey({ columns: [t.workspaceId, t.userId] })]);

const pgApiTokens = pgTable("api_tokens", {
  id: pgText("id").primaryKey(),
  userId: pgText("user_id").notNull().references(() => pgUsers.id, { onDelete: "cascade" }),
  workspaceId: pgText("workspace_id").notNull().references(() => pgWorkspaces.id, { onDelete: "cascade" }),
  name: pgText("name").notNull(),
  role: pgText("role").notNull(),
  secretHash: pgText("secret_hash").notNull(),
  createdAt: pgText("created_at").notNull(),
  lastUsedAt: pgText("last_used_at"),
});

const pgSecretKeys = pgTable("secret_keys", {
  id: pgText("id").primaryKey(),
  checkValue: pgText("check_value").notNull(),
  createdAt: pgText("created_at").notNull(),
});

const pgEnvSecrets = pgTable("env_secrets", {
  notebookId: pgText("notebook_id").notNull().references(() => pgNotebooks.id, { onDelete: "cascade" }),
  profile: pgText("profile").notNull(),
  name: pgText("name").notNull(),
  keyId: pgText("key_id").notNull(),
  value: pgText("value").notNull(),
  updatedBy: pgText("updated_by"),
  updatedAt: pgText("updated_at").notNull(),
}, (t) => [pgPrimaryKey({ columns: [t.notebookId, t.profile, t.name] })]);

const pgWorkspaceEnv = pgTable("workspace_env", {
  workspaceId: pgText("workspace_id").notNull().references(() => pgWorkspaces.id, { onDelete: "cascade" }),
  name: pgText("name").notNull(),
  secret: pgText("secret").notNull(),
  value: pgText("value").notNull(),
  keyId: pgText("key_id"),
  updatedBy: pgText("updated_by"),
  updatedAt: pgText("updated_at").notNull(),
}, (t) => [pgPrimaryKey({ columns: [t.workspaceId, t.name] })]);

const pgSecretReveals = pgTable("secret_reveals", {
  id: pgText("id").primaryKey(),
  workspaceId: pgText("workspace_id").notNull().references(() => pgWorkspaces.id, { onDelete: "cascade" }),
  userId: pgText("user_id").notNull(),
  collection: pgText("collection").notNull(),
  env: pgText("env").notNull(),
  profile: pgText("profile").notNull(),
  name: pgText("name").notNull(),
  at: pgText("at").notNull(),
});

const pgUserGroups = pgTable("user_groups", {
  id: pgText("id").primaryKey(),
  name: pgText("name").notNull(),
  nameKey: pgText("name_key").notNull().unique(),
  createdAt: pgText("created_at").notNull(),
});

const pgUserGroupMembers = pgTable("user_group_members", {
  groupId: pgText("group_id").notNull().references(() => pgUserGroups.id, { onDelete: "cascade" }),
  userId: pgText("user_id").notNull().references(() => pgUsers.id, { onDelete: "cascade" }),
  addedAt: pgText("added_at").notNull(),
}, (t) => [pgPrimaryKey({ columns: [t.groupId, t.userId] })]);

const pgDocAudiences = pgTable("doc_audiences", {
  workspaceId: pgText("workspace_id").notNull().references(() => pgWorkspaces.id, { onDelete: "cascade" }),
  kind: pgText("kind").notNull(),
  path: pgText("path").notNull(),
  audience: pgText("audience").notNull(),
  groupIds: pgText("group_ids").notNull(),
  opKey: pgText("op_key"),
  updatedBy: pgText("updated_by"),
  updatedAt: pgText("updated_at").notNull(),
}, (t) => [pgPrimaryKey({ columns: [t.workspaceId, t.kind, t.path] })]);

const pgSiteSlugs = pgTable("site_slugs", {
  workspaceId: pgText("workspace_id").primaryKey().references(() => pgWorkspaces.id, { onDelete: "cascade" }),
  slug: pgText("slug").notNull().unique(),
  updatedBy: pgText("updated_by"),
  updatedAt: pgText("updated_at").notNull(),
});

const pgSiteDomains = pgTable("site_domains", {
  workspaceId: pgText("workspace_id").primaryKey().references(() => pgWorkspaces.id, { onDelete: "cascade" }),
  domain: pgText("domain").notNull().unique(),
  updatedBy: pgText("updated_by"),
  updatedAt: pgText("updated_at").notNull(),
});

const pgSiteRedirects = pgTable("site_redirects", {
  slug: pgText("slug").primaryKey(),
  workspaceId: pgText("workspace_id").notNull().references(() => pgWorkspaces.id, { onDelete: "cascade" }),
  createdAt: pgText("created_at").notNull(),
});

const pgDocSlugs = pgTable("doc_slugs", {
  workspaceId: pgText("workspace_id").notNull().references(() => pgWorkspaces.id, { onDelete: "cascade" }),
  kind: pgText("kind").notNull(),
  path: pgText("path").notNull(),
  slug: pgText("slug").notNull(),
  updatedBy: pgText("updated_by"),
  updatedAt: pgText("updated_at").notNull(),
}, (t) => [pgPrimaryKey({ columns: [t.workspaceId, t.kind, t.path] })]);

const pgDocRedirects = pgTable("doc_redirects", {
  workspaceId: pgText("workspace_id").notNull().references(() => pgWorkspaces.id, { onDelete: "cascade" }),
  kind: pgText("kind").notNull(),
  fromPath: pgText("from_path").notNull(),
  toPath: pgText("to_path").notNull(),
  createdAt: pgText("created_at").notNull(),
}, (t) => [pgPrimaryKey({ columns: [t.workspaceId, t.kind, t.fromPath] })]);

const pgPublishEvents = pgTable("publish_events", {
  id: pgText("id").primaryKey(),
  workspaceId: pgText("workspace_id").notNull().references(() => pgWorkspaces.id, { onDelete: "cascade" }),
  userId: pgText("user_id"),
  kind: pgText("kind").notNull(),
  target: pgText("target").notNull(),
  oldValue: pgText("old_value").notNull(),
  newValue: pgText("new_value").notNull(),
  at: pgText("at").notNull(),
});

const pgTrashItems = pgTable("trash_items", {
  id: pgText("id").primaryKey(),
  workspaceId: pgText("workspace_id").notNull().references(() => pgWorkspaces.id, { onDelete: "cascade" }),
  collectionId: pgText("collection_id").references(() => pgCollections.id, { onDelete: "cascade" }),
  kind: pgText("kind").notNull(),
  path: pgText("path").notNull(),
  deletedBy: pgText("deleted_by"),
  deletedAt: pgText("deleted_at").notNull(),
});

const pgCommentThreads = pgTable("comment_threads", {
  id: pgText("id").primaryKey(),
  workspaceId: pgText("workspace_id").notNull().references(() => pgWorkspaces.id, { onDelete: "cascade" }),
  targetKind: pgText("target_kind").notNull(),
  targetKey: pgText("target_key").notNull(),
  anchor: pgText("anchor"),
  state: pgText("state").notNull(),
  visibility: pgText("visibility").notNull(),
  opKey: pgText("op_key"),
  resolvedBy: pgText("resolved_by"),
  resolvedAt: pgText("resolved_at"),
  createdBy: pgText("created_by").notNull(),
  createdAt: pgText("created_at").notNull(),
});

const pgComments = pgTable("comments", {
  id: pgText("id").primaryKey(),
  threadId: pgText("thread_id").notNull().references(() => pgCommentThreads.id, { onDelete: "cascade" }),
  authorId: pgText("author_id").notNull(),
  markdown: pgText("markdown").notNull(),
  createdAt: pgText("created_at").notNull(),
  editedAt: pgText("edited_at"),
  deletedAt: pgText("deleted_at"),
});

const pgNotifications = pgTable("notifications", {
  id: pgText("id").primaryKey(),
  userId: pgText("user_id").notNull().references(() => pgUsers.id, { onDelete: "cascade" }),
  commentId: pgText("comment_id").notNull().references(() => pgComments.id, { onDelete: "cascade" }),
  kind: pgText("kind").notNull(),
  createdAt: pgText("created_at").notNull(),
  readAt: pgText("read_at"),
}, (t) => [pgUnique().on(t.userId, t.commentId)]);

const pgDocsSources = pgTable("docs_sources", {
  id: pgText("id").primaryKey(),
  workspaceId: pgText("workspace_id").notNull().references(() => pgWorkspaces.id, { onDelete: "cascade" }),
  mount: pgText("mount").notNull(),
  sealId: pgText("seal_id").notNull(),
  state: pgText("state").notNull(),
  url: pgText("url").notNull(),
  branch: pgText("branch").notNull(),
  folder: pgText("folder"),
  credential: pgText("credential").notNull(),
  token: pgText("token"),
  privateKey: pgText("private_key"),
  keyId: pgText("key_id"),
  publicKey: pgText("public_key"),
  head: pgText("head"),
  lastPullAt: pgText("last_pull_at"),
  lastPushAt: pgText("last_push_at"),
  lastError: pgText("last_error"),
  attachedBy: pgText("attached_by"),
  attachedAt: pgText("attached_at"),
  updatedAt: pgText("updated_at").notNull(),
  webhookSecret: pgText("webhook_secret"),
  readOnly: pgInteger("read_only"),
}, (t) => [pgUnique().on(t.workspaceId, t.mount)]);

const pgGitSyncEvents = pgTable("git_sync_events", {
  id: pgText("id").primaryKey(),
  workspaceId: pgText("workspace_id").notNull().references(() => pgWorkspaces.id, { onDelete: "cascade" }),
  kind: pgText("kind").notNull(),
  result: pgText("result").notNull(),
  commit: pgText("commit_id"),
  error: pgText("error"),
  at: pgText("at").notNull(),
  sourceId: pgText("source_id"),
});

const pgSpecRepos = pgTable("spec_repos", {
  id: pgText("id").primaryKey(),
  workspaceId: pgText("workspace_id").notNull().references(() => pgWorkspaces.id, { onDelete: "cascade" }),
  url: pgText("url").notNull(),
  credential: pgText("credential").notNull(),
  token: pgText("token"),
  privateKey: pgText("private_key"),
  webhookSecret: pgText("webhook_secret"),
  keyId: pgText("key_id"),
  publicKey: pgText("public_key"),
  defaultBranch: pgText("default_branch"),
  head: pgText("head"),
  lastFetchAt: pgText("last_fetch_at"),
  lastError: pgText("last_error"),
  addedBy: pgText("added_by"),
  addedAt: pgText("added_at").notNull(),
}, (t) => [pgUnique().on(t.workspaceId, t.url)]);

const pgSpecRules = pgTable("spec_rules", {
  specRepoId: pgText("spec_repo_id").notNull().references(() => pgSpecRepos.id, { onDelete: "cascade" }),
  position: pgInteger("position").notNull(),
  source: pgText("source").notNull(),
  target: pgText("target").notNull(),
}, (t) => [pgPrimaryKey({ columns: [t.specRepoId, t.position] })]);

const pgForgeAccounts = pgTable("forge_accounts", {
  userId: pgText("user_id").notNull().references(() => pgUsers.id, { onDelete: "cascade" }),
  forge: pgText("forge").notNull(),
  login: pgText("login").notNull(),
  name: pgText("name").notNull(),
  avatarUrl: pgText("avatar_url").notNull(),
  accessToken: pgText("access_token"),
  refreshToken: pgText("refresh_token"),
  expiresAt: pgText("expires_at"),
  keyId: pgText("key_id"),
  disconnected: pgText("disconnected"),
  connectedAt: pgText("connected_at").notNull(),
}, (t) => [pgPrimaryKey({ columns: [t.userId, t.forge] })]);

export const pgTables = {
  workspaces: pgWorkspaces, collections: pgCollections, notebooks: pgNotebooks,
  users: pgUsers, sessions: pgSessions, members: pgMembers, apiTokens: pgApiTokens,
  secretKeys: pgSecretKeys, envSecrets: pgEnvSecrets, workspaceEnv: pgWorkspaceEnv, secretReveals: pgSecretReveals,
  userGroups: pgUserGroups, userGroupMembers: pgUserGroupMembers, docAudiences: pgDocAudiences,
  siteSlugs: pgSiteSlugs, siteDomains: pgSiteDomains, siteRedirects: pgSiteRedirects, docSlugs: pgDocSlugs, docRedirects: pgDocRedirects,
  publishEvents: pgPublishEvents, trashItems: pgTrashItems,
  commentThreads: pgCommentThreads, comments: pgComments, notifications: pgNotifications,
  docsSources: pgDocsSources, gitSyncEvents: pgGitSyncEvents, specRepos: pgSpecRepos, specRules: pgSpecRules, forgeAccounts: pgForgeAccounts,
};

/** The tables as SQL; the same statements run on SQLite and Postgres. */
export const DDL = [
  `CREATE TABLE IF NOT EXISTS workspaces (
    id text PRIMARY KEY,
    name text NOT NULL UNIQUE,
    created_at text NOT NULL,
    deleted_at text,
    trashed_name text
  )`,
  `CREATE TABLE IF NOT EXISTS collections (
    id text PRIMARY KEY,
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name text NOT NULL,
    created_at text NOT NULL,
    deleted_at text,
    trashed_name text,
    UNIQUE (workspace_id, name)
  )`,
  `CREATE TABLE IF NOT EXISTS notebooks (
    id text PRIMARY KEY,
    collection_id text NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    path text NOT NULL,
    kind text NOT NULL,
    name text NOT NULL,
    sha text NOT NULL,
    updated_by text,
    updated_at text NOT NULL,
    UNIQUE (collection_id, path)
  )`,
  `CREATE TABLE IF NOT EXISTS users (
    id text PRIMARY KEY,
    email text NOT NULL UNIQUE,
    name text NOT NULL,
    password_hash text NOT NULL,
    org_role text NOT NULL,
    disabled_at text,
    created_at text NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id text PRIMARY KEY,
    user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    csrf text NOT NULL,
    created_at text NOT NULL,
    expires_at text NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS members (
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role text NOT NULL,
    PRIMARY KEY (workspace_id, user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS api_tokens (
    id text PRIMARY KEY,
    user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name text NOT NULL,
    role text NOT NULL,
    secret_hash text NOT NULL,
    created_at text NOT NULL,
    last_used_at text
  )`,
  `CREATE TABLE IF NOT EXISTS secret_keys (
    id text PRIMARY KEY,
    check_value text NOT NULL,
    created_at text NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS env_secrets (
    notebook_id text NOT NULL REFERENCES notebooks(id) ON DELETE CASCADE,
    profile text NOT NULL,
    name text NOT NULL,
    key_id text NOT NULL,
    value text NOT NULL,
    updated_by text,
    updated_at text NOT NULL,
    PRIMARY KEY (notebook_id, profile, name)
  )`,
  `CREATE TABLE IF NOT EXISTS workspace_env (
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name text NOT NULL,
    secret text NOT NULL,
    value text NOT NULL,
    key_id text,
    updated_by text,
    updated_at text NOT NULL,
    PRIMARY KEY (workspace_id, name)
  )`,
  `CREATE TABLE IF NOT EXISTS secret_reveals (
    id text PRIMARY KEY,
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id text NOT NULL,
    collection text NOT NULL,
    env text NOT NULL,
    profile text NOT NULL,
    name text NOT NULL,
    at text NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS secret_reveals_ws ON secret_reveals (workspace_id, at)",
  `CREATE TABLE IF NOT EXISTS user_groups (
    id text PRIMARY KEY,
    name text NOT NULL,
    name_key text NOT NULL UNIQUE,
    created_at text NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS user_group_members (
    group_id text NOT NULL REFERENCES user_groups(id) ON DELETE CASCADE,
    user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    added_at text NOT NULL,
    PRIMARY KEY (group_id, user_id)
  )`,
  "CREATE INDEX IF NOT EXISTS user_group_members_user ON user_group_members (user_id)",
  `CREATE TABLE IF NOT EXISTS doc_audiences (
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    kind text NOT NULL,
    path text NOT NULL,
    audience text NOT NULL,
    group_ids text NOT NULL,
    op_key text,
    updated_by text,
    updated_at text NOT NULL,
    PRIMARY KEY (workspace_id, kind, path)
  )`,
  `CREATE TABLE IF NOT EXISTS site_slugs (
    workspace_id text PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
    slug text NOT NULL UNIQUE,
    updated_by text,
    updated_at text NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS site_domains (
    workspace_id text PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
    domain text NOT NULL UNIQUE,
    updated_by text,
    updated_at text NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS site_redirects (
    slug text PRIMARY KEY,
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    created_at text NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS doc_slugs (
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    kind text NOT NULL,
    path text NOT NULL,
    slug text NOT NULL,
    updated_by text,
    updated_at text NOT NULL,
    PRIMARY KEY (workspace_id, kind, path)
  )`,
  `CREATE TABLE IF NOT EXISTS doc_redirects (
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    kind text NOT NULL,
    from_path text NOT NULL,
    to_path text NOT NULL,
    created_at text NOT NULL,
    PRIMARY KEY (workspace_id, kind, from_path)
  )`,
  `CREATE TABLE IF NOT EXISTS publish_events (
    id text PRIMARY KEY,
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id text,
    kind text NOT NULL,
    target text NOT NULL,
    old_value text NOT NULL,
    new_value text NOT NULL,
    at text NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS publish_events_ws ON publish_events (workspace_id, at)",
  `CREATE TABLE IF NOT EXISTS trash_items (
    id text PRIMARY KEY,
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    collection_id text REFERENCES collections(id) ON DELETE CASCADE,
    kind text NOT NULL,
    path text NOT NULL,
    deleted_by text,
    deleted_at text NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS comment_threads (
    id text PRIMARY KEY,
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    target_kind text NOT NULL,
    target_key text NOT NULL,
    anchor text,
    state text NOT NULL,
    visibility text NOT NULL,
    op_key text,
    resolved_by text,
    resolved_at text,
    created_by text NOT NULL,
    created_at text NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS comment_threads_target ON comment_threads (workspace_id, target_kind, target_key)",
  `CREATE TABLE IF NOT EXISTS comments (
    id text PRIMARY KEY,
    thread_id text NOT NULL REFERENCES comment_threads(id) ON DELETE CASCADE,
    author_id text NOT NULL,
    markdown text NOT NULL,
    created_at text NOT NULL,
    edited_at text,
    deleted_at text
  )`,
  "CREATE INDEX IF NOT EXISTS comments_thread ON comments (thread_id, created_at)",
  `CREATE TABLE IF NOT EXISTS notifications (
    id text PRIMARY KEY,
    user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    comment_id text NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
    kind text NOT NULL,
    created_at text NOT NULL,
    read_at text,
    UNIQUE (user_id, comment_id)
  )`,
  // US-H7.5: the git sources before docs_sources (H14.1), only read by CARRY_OVER; the same statement on SQLite and Postgres.
  `CREATE TABLE IF NOT EXISTS git_sources (
    workspace_id text PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
    state text NOT NULL,
    url text NOT NULL,
    branch text NOT NULL,
    folder text,
    credential text NOT NULL,
    token text,
    private_key text,
    key_id text,
    public_key text,
    head text,
    last_pull_at text,
    last_push_at text,
    last_error text,
    attached_by text,
    attached_at text,
    updated_at text NOT NULL,
    webhook_secret text,
    read_only integer
  )`,
  // H14.1: a workspace's docs sources, each at its own guide folder (mount; '' is the root); seal_id is the owner id its
  // secrets were sealed with. The same statement on SQLite and Postgres.
  `CREATE TABLE IF NOT EXISTS docs_sources (
    id text PRIMARY KEY,
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    mount text NOT NULL,
    seal_id text NOT NULL,
    state text NOT NULL,
    url text NOT NULL,
    branch text NOT NULL,
    folder text,
    credential text NOT NULL,
    token text,
    private_key text,
    key_id text,
    public_key text,
    head text,
    last_pull_at text,
    last_push_at text,
    last_error text,
    attached_by text,
    attached_at text,
    updated_at text NOT NULL,
    webhook_secret text,
    read_only integer,
    UNIQUE (workspace_id, mount)
  )`,
  // US-H7.6/AC6: the git sync events, the same statement on SQLite and Postgres.
  `CREATE TABLE IF NOT EXISTS git_sync_events (
    id text PRIMARY KEY,
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    kind text NOT NULL,
    result text NOT NULL,
    commit_id text,
    error text,
    at text NOT NULL,
    source_id text
  )`,
  "CREATE INDEX IF NOT EXISTS git_sync_events_ws ON git_sync_events (workspace_id, at)",
  // US-H11.2: the spec repositories, the same statement on SQLite and Postgres.
  `CREATE TABLE IF NOT EXISTS spec_repos (
    id text PRIMARY KEY,
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    url text NOT NULL,
    credential text NOT NULL,
    token text,
    private_key text,
    webhook_secret text,
    key_id text,
    public_key text,
    default_branch text,
    head text,
    last_fetch_at text,
    last_error text,
    added_by text,
    added_at text NOT NULL,
    UNIQUE (workspace_id, url)
  )`,
  // US-H11.5: their branch rules.
  `CREATE TABLE IF NOT EXISTS spec_rules (
    spec_repo_id text NOT NULL REFERENCES spec_repos(id) ON DELETE CASCADE,
    position integer NOT NULL,
    source text NOT NULL,
    target text NOT NULL,
    PRIMARY KEY (spec_repo_id, position)
  )`,
  // US-H11.7: the members' forge accounts, the same statement on SQLite and Postgres.
  `CREATE TABLE IF NOT EXISTS forge_accounts (
    user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    forge text NOT NULL,
    login text NOT NULL,
    name text NOT NULL,
    avatar_url text NOT NULL,
    access_token text,
    refresh_token text,
    expires_at text,
    key_id text,
    disconnected text,
    connected_at text NOT NULL,
    PRIMARY KEY (user_id, forge)
  )`,
  // US-H9.1: readers' page feedback (storage/feedback.ts, raw SQL): one row per member and page, a new vote replaces it.
  `CREATE TABLE IF NOT EXISTS page_feedback (
    id text PRIMARY KEY,
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    target_kind text NOT NULL,
    target text NOT NULL,
    user_id text NOT NULL,
    helpful integer NOT NULL,
    comment text,
    status text NOT NULL,
    at text NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS page_feedback_ws ON page_feedback (workspace_id, at)",
  // US-H9.1/AC2: a table made before the unique index may hold a member's vote twice; the newest stays.
  `DELETE FROM page_feedback WHERE EXISTS (
    SELECT 1 FROM page_feedback n
    WHERE n.workspace_id = page_feedback.workspace_id AND n.target_kind = page_feedback.target_kind
      AND n.target = page_feedback.target AND n.user_id = page_feedback.user_id
      AND (n.at > page_feedback.at OR (n.at = page_feedback.at AND n.id > page_feedback.id))
  )`,
  "CREATE UNIQUE INDEX IF NOT EXISTS page_feedback_vote ON page_feedback (workspace_id, target_kind, target, user_id)",
  // UC-004: the groups that may edit a guide folder (storage/editors.ts, raw SQL); path as in doc_audiences, group_ids JSON.
  `CREATE TABLE IF NOT EXISTS folder_editors (
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    path text NOT NULL,
    group_ids text NOT NULL,
    updated_by text,
    updated_at text NOT NULL,
    PRIMARY KEY (workspace_id, path)
  )`,
  // US-H9.3: page views per page and day, and the searches that found nothing (storage/insights.ts, raw SQL). Counts
  // only: no reader is stored.
  `CREATE TABLE IF NOT EXISTS page_views (
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    target_kind text NOT NULL,
    target text NOT NULL,
    day text NOT NULL,
    views integer NOT NULL,
    PRIMARY KEY (workspace_id, target_kind, target, day)
  )`,
  `CREATE TABLE IF NOT EXISTS search_misses (
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    term text NOT NULL,
    day text NOT NULL,
    misses integer NOT NULL,
    PRIMARY KEY (workspace_id, term, day)
  )`,
  // US-H10.2: a workspace's logo, site name and brand colour (storage/brand.ts, raw SQL).
  `CREATE TABLE IF NOT EXISTS workspace_brand (
    workspace_id text PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
    color text,
    logo text,
    favicon text,
    title text,
    updated_by text,
    updated_at text NOT NULL
  )`,
  // US-H10.3: the hub's own logo and favicon (storage/brand.ts, raw SQL): one row, id 'hub'.
  `CREATE TABLE IF NOT EXISTS hub_brand (
    id text PRIMARY KEY,
    logo text,
    favicon text,
    updated_by text,
    updated_at text NOT NULL
  )`,
];

/**
 * Columns added after a table's first release: migrate() adds each one a database made earlier doesn't have yet
 * (CREATE TABLE IF NOT EXISTS leaves an existing table as it is).
 */
export const ADDED_COLUMNS: readonly { table: string; column: string; type: string }[] = [
  // US-H3.4: SCR-ACCOUNT-TOKENS shows a token's last use.
  { table: "api_tokens", column: "last_used_at", type: "text" },
  // US-H3.2: the trash.
  { table: "workspaces", column: "deleted_at", type: "text" },
  { table: "workspaces", column: "trashed_name", type: "text" },
  { table: "collections", column: "deleted_at", type: "text" },
  { table: "collections", column: "trashed_name", type: "text" },
  // US-H6.3: resolved threads, and endpoints found again by operationId.
  { table: "comment_threads", column: "op_key", type: "text" },
  { table: "comment_threads", column: "resolved_by", type: "text" },
  { table: "comment_threads", column: "resolved_at", type: "text" },
  // US-H7.6/AC2: the webhook's secret, on a git_sources table made by US-H7.5.
  { table: "git_sources", column: "webhook_secret", type: "text" },
  // US-H12.4/AC6: null on the sources attached before it, which stay editable.
  { table: "git_sources", column: "read_only", type: "integer" },
  { table: "docs_sources", column: "read_only", type: "integer" },
  // H14.1: the docs source of a sync event.
  { table: "git_sync_events", column: "source_id", type: "text" },
  // US-H10.3: a workspace's favicon, on a workspace_brand table made by US-H10.2.
  { table: "workspace_brand", column: "favicon", type: "text" },
];

const SOURCE_COLUMNS = `state, url, branch, folder, credential, token, private_key, key_id, public_key, head, last_pull_at,
  last_push_at, last_error, attached_by, attached_at, updated_at, webhook_secret, read_only`;

/**
 * H14.1: each row of git_sources becomes the workspace's source at the root, then goes, so a detached root never comes back.
 * migrate() runs them in one transaction, after DDL and ADDED_COLUMNS; with git_sources empty they change nothing.
 */
export const CARRY_OVER: readonly string[] = [
  `INSERT INTO docs_sources (id, workspace_id, mount, seal_id, ${SOURCE_COLUMNS})
    SELECT workspace_id, workspace_id, '', workspace_id, ${SOURCE_COLUMNS} FROM git_sources
    WHERE workspace_id NOT IN (SELECT workspace_id FROM docs_sources WHERE mount = '')`,
  "DELETE FROM git_sources WHERE workspace_id IN (SELECT workspace_id FROM docs_sources WHERE mount = '')",
];
