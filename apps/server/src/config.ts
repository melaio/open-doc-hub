// Server config from env vars (spec H1 NFR "Config").
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_LIMITS, type RunLimits } from "@beepost-hub/runner";
import { publicDocsOf } from "./auth/publish";
import { PUBLIC_RATE_LIMIT } from "./auth/ratelimit";
import { envSetupRoleOf, publishRoleOf, type Role } from "./auth/roles";

export interface HubConfig {
  dataDir: string;
  databaseUrl: string;
  maxNotebookBytes: number;
  port: number;
  host: string;
  /** US-H1.3/AC1: the first org admin, created on an empty database. */
  adminEmail?: string;
  adminPassword?: string;
  /** The hub's public URL (the one-time setup link). */
  publicUrl: string;
  /** US-H1.4: HUB_SECRET_KEY, the env secrets' key; buildApp refuses to start without it. */
  secretKey?: string;
  /** US-H3.7: HUB_SECRET_KEY_PREVIOUS, the key being rotated out. */
  secretKeyPrevious?: string;
  /** US-H1.5/AC5: HUB_RUN_ALLOW (CIDRs and host names, comma-separated) and HUB_RUN_DENY_PUBLIC=true. */
  runAllow?: string;
  runDenyPublic: boolean;
  /** US-H1.5/AC8: HUB_RUN_TIMEOUT_MS, HUB_RUN_FLOW_TIMEOUT_MS, HUB_RUN_MAX_BODY_BYTES, HUB_RUN_SCRIPT_TIMEOUT_MS. */
  runLimits: RunLimits;
  /** US-H1.6: the built web UI the hub serves (HUB_WEB_DIR; default apps/web/dist beside this server). */
  webDir: string;
  /** US-H2.4/AC6: HUB_AI_LINKS=off hides Open in ChatGPT, Claude and Perplexity. */
  aiLinks: boolean;
  /** HUB_ENV_SETUP_ROLE: who sets up an environment (SCR-BEEPOST-TOOL), editor (default) or owner. */
  envSetupRole: Role;
  /** US-H3.2/AC5: HUB_TRASH_DAYS, how long a deleted workspace or collection can be restored. */
  trashDays: number;
  /** US-H5.2: HUB_PUBLISH_ROLE, who sets a docs audience: owner (default) or editor. */
  publishRole: Role;
  /** US-H5.2: HUB_PUBLIC_DOCS=on lets owners make docs public; off by default. */
  publicDocs: boolean;
  /** US-H5.4/AC5: HUB_PUBLIC_RATE_LIMIT, the public site's requests a minute per IP (default 0: no limit). */
  publicRateLimit: number;
  /**
   * HUB_TRUST_PROXY: whose X-Forwarded-… headers give a visitor's address, protocol and host: the proxies' addresses
   * (CIDRs, `loopback`, `uniquelocal`; comma-separated), or on for any sender. Off by default.
   */
  trustProxy: boolean | string;
  /** US-H6.1/AC5: HUB_COMMENT_RATE_LIMIT, the comment writes a minute per user (default 30). */
  commentRateLimit: number;
  /** US-H4.1/AC7: HUB_MCP=off removes the MCP endpoint `/mcp`; on by default. */
  mcp: boolean;
  /** US-H7.4/AC5: HUB_ASSET_MAX_MB (default 5), the largest image or PDF pasted next to a page, in bytes. */
  assetMaxBytes: number;
  /** US-H7.5/AC4: HUB_GIT_ALLOW_PRIVATE=1 lets a git source's host resolve to a private or loopback address; off by default. */
  gitAllowPrivate: boolean;
  /** US-H7.5/AC4: HUB_GIT_MAX_MB, the largest repository a git source clones (default 200). */
  gitMaxMb: number;
  /** US-H7.6/AC3: HUB_GIT_PULL_INTERVAL, seconds between the scheduled pulls of each attached workspace (default 300; 0: off). */
  gitPullInterval: number;
  /** US-H11.5: HUB_GITHUB_URL and HUB_GITLAB_URL, the forges whose pull requests the hub reads. */
  githubUrl: string;
  gitlabUrl: string;
  /** US-H11.7: HUB_GITHUB_CLIENT_ID, …_SECRET, HUB_GITLAB_CLIENT_ID and …_SECRET, the OAuth clients members connect with. */
  githubClientId?: string;
  githubClientSecret?: string;
  gitlabClientId?: string;
  gitlabClientSecret?: string;
}

export const MAX_NOTEBOOK_BYTES = 2 * 1024 * 1024;
export const DEFAULT_TRASH_DAYS = 30;
export const DEFAULT_COMMENT_RATE_LIMIT = 30;
export const DEFAULT_GIT_MAX_MB = 200;
export const DEFAULT_GIT_PULL_INTERVAL = 300;
export const DEFAULT_ASSET_MAX_MB = 5;
export const DEFAULT_GITHUB_URL = "https://github.com";
export const DEFAULT_GITLAB_URL = "https://gitlab.com";

/** With no HUB_DATABASE_URL, a SQLite file in the data folder (a dot file, so never taken for a workspace). */
export const defaultDatabaseUrl = (dataDir: string): string => `file:${join(dataDir, ".hub.sqlite")}`;

const positive = (value: string | undefined, fallback: number): number => {
  const n = Number(value);
  return value && Number.isInteger(n) && n > 0 ? n : fallback;
};

/** Whole seconds, 0 included; anything else is the fallback. */
const seconds = (value: string | undefined, fallback: number): number => {
  const n = Number(value);
  return value?.trim() && Number.isInteger(n) && n >= 0 ? n : fallback;
};

/**
 * HUB_TRUST_PROXY: a switch, else the proxies' addresses as written (Fastify checks them at start-up). A number of proxies
 * stops the start-up: Fastify ignores one, since anyone reaching the hub directly could send that many addresses.
 */
function trustProxyOf(value: string | undefined): boolean | string {
  const v = (value ?? "").trim();
  if (!v || /^(off|false|0|no)$/i.test(v)) return false;
  if (/^(on|true|yes)$/i.test(v)) return true;
  if (/^\d+$/.test(v)) throw new Error(`HUB_TRUST_PROXY must be the proxies' addresses (such as uniquelocal or 10.0.0.0/8) or on, not ${v}`);
  return v;
}

/** A switch that is on unless the variable turns it off. */
const onUnlessOff = (value: string | undefined): boolean => !/^(off|false|0|no)$/i.test((value ?? "").trim());

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): HubConfig {
  const dataDir = resolve(env.HUB_DATA_DIR || "./data");
  const port = positive(env.HUB_PORT, 8080);
  return {
    dataDir,
    databaseUrl: env.HUB_DATABASE_URL || defaultDatabaseUrl(dataDir),
    maxNotebookBytes: positive(env.HUB_MAX_NOTEBOOK_BYTES, MAX_NOTEBOOK_BYTES),
    port,
    host: env.HUB_HOST || "0.0.0.0",
    adminEmail: env.HUB_ADMIN_EMAIL || undefined,
    adminPassword: env.HUB_ADMIN_PASSWORD || undefined,
    publicUrl: env.HUB_PUBLIC_URL || `http://localhost:${port}`,
    secretKey: env.HUB_SECRET_KEY || undefined,
    secretKeyPrevious: env.HUB_SECRET_KEY_PREVIOUS || undefined,
    runAllow: env.HUB_RUN_ALLOW || undefined,
    runDenyPublic: env.HUB_RUN_DENY_PUBLIC === "true",
    webDir: resolve(env.HUB_WEB_DIR || fileURLToPath(new URL("../../web/dist", import.meta.url))),
    aiLinks: onUnlessOff(env.HUB_AI_LINKS),
    envSetupRole: envSetupRoleOf((env.HUB_ENV_SETUP_ROLE ?? "").trim().toLowerCase()),
    trashDays: positive(env.HUB_TRASH_DAYS, DEFAULT_TRASH_DAYS),
    publishRole: publishRoleOf((env.HUB_PUBLISH_ROLE ?? "").trim().toLowerCase()),
    publicDocs: publicDocsOf(env.HUB_PUBLIC_DOCS ?? ""),
    publicRateLimit: positive(env.HUB_PUBLIC_RATE_LIMIT, PUBLIC_RATE_LIMIT),
    trustProxy: trustProxyOf(env.HUB_TRUST_PROXY),
    commentRateLimit: positive(env.HUB_COMMENT_RATE_LIMIT, DEFAULT_COMMENT_RATE_LIMIT),
    mcp: onUnlessOff(env.HUB_MCP),
    gitAllowPrivate: /^(1|true|on|yes)$/i.test((env.HUB_GIT_ALLOW_PRIVATE ?? "").trim()),
    gitMaxMb: positive(env.HUB_GIT_MAX_MB, DEFAULT_GIT_MAX_MB),
    gitPullInterval: seconds(env.HUB_GIT_PULL_INTERVAL, DEFAULT_GIT_PULL_INTERVAL),
    githubUrl: env.HUB_GITHUB_URL || DEFAULT_GITHUB_URL,
    gitlabUrl: env.HUB_GITLAB_URL || DEFAULT_GITLAB_URL,
    githubClientId: env.HUB_GITHUB_CLIENT_ID || undefined,
    githubClientSecret: env.HUB_GITHUB_CLIENT_SECRET || undefined,
    gitlabClientId: env.HUB_GITLAB_CLIENT_ID || undefined,
    gitlabClientSecret: env.HUB_GITLAB_CLIENT_SECRET || undefined,
    assetMaxBytes: positive(env.HUB_ASSET_MAX_MB, DEFAULT_ASSET_MAX_MB) * 1024 * 1024,
    runLimits: {
      ...DEFAULT_LIMITS,
      requestMs: positive(env.HUB_RUN_TIMEOUT_MS, DEFAULT_LIMITS.requestMs),
      flowMs: positive(env.HUB_RUN_FLOW_TIMEOUT_MS, DEFAULT_LIMITS.flowMs),
      bodyBytes: positive(env.HUB_RUN_MAX_BODY_BYTES, DEFAULT_LIMITS.bodyBytes),
      scriptMs: positive(env.HUB_RUN_SCRIPT_TIMEOUT_MS, DEFAULT_LIMITS.scriptMs),
    },
  };
}
