// The hub's HTTP server (Fastify).
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import { NetGuard, type Resolver, type RunLimits } from "@beepost-hub/runner";
import { EnvSetup } from "./auth/envsetup";
import { GroupService } from "./auth/groups";
import { accessControl } from "./auth/hook";
import { Publish } from "./auth/publish";
import { envSetupRoleOf, publishRoleOf, type Role } from "./auth/roles";
import { authRoutes } from "./auth/routes";
import { AuthService } from "./auth/service";
import { DEFAULT_COMMENT_RATE_LIMIT, DEFAULT_TRASH_DAYS, defaultDatabaseUrl, MAX_NOTEBOOK_BYTES } from "./config";
import { openDatabase } from "./db";
import { Forges } from "./forge";
import { ForgeAccounts } from "./forge/accounts";
import { GitSources, type GitOptions } from "./git/source";
import { editorRoutes } from "./routes/editors";
import { forgeRoutes } from "./routes/forge";
import { groupRoutes } from "./routes/groups";
import { guideRoutes, trashGuide } from "./routes/guides";
import { searchRoutes } from "./routes/search";
import { SearchService } from "./search";
import { markdownRoutes } from "./routes/markdown";
import { healthRoutes } from "./routes/health";
import { mcpRoutes } from "./routes/mcp";
import type { Tool } from "./mcp/tools";
import { deleteTools } from "./mcp/tools/delete";
import { guideTools } from "./mcp/tools/guides";
import { notebookTools } from "./mcp/tools/notebooks";
import { openapiTools } from "./mcp/tools/openapi";
import { readTools } from "./mcp/tools/read";
import { runTools } from "./mcp/tools/run";
import { memberRoutes } from "./routes/members";
import { notebookRoutes } from "./routes/notebooks";
import { apirefRoutes } from "./routes/apiref";
import { audienceRoutes } from "./routes/audience";
import { commentRoutes } from "./routes/comments";
import { notificationRoutes } from "./routes/notifications";
import { feedbackRoutes } from "./routes/feedback";
import { insightRoutes } from "./routes/insights";
import { brandRoutes } from "./routes/brand";
import { linkReportRoutes } from "./routes/linkreport";
import { openapiRoutes } from "./routes/openapi";
import { overviewRoutes } from "./routes/overview";
import { hubUrl, PublicSite, publicRoutes, siteDomains } from "./routes/public";
import { runRoutes } from "./routes/run";
import { secretRoutes } from "./routes/secrets";
import { sourceRoutes } from "./routes/sources";
import { specPullRoutes } from "./routes/specpulls";
import { specRepoRoutes } from "./routes/specrepos";
import { specRoutes } from "./routes/specs";
import { trashRoutes } from "./routes/trash";
import { userRoutes } from "./routes/users";
import { webRoutes } from "./routes/web";
import { workspaceRoutes } from "./routes/workspaces";
import { previousCipherOf, SecretCipher } from "./secrets/cipher";
import { SecretService } from "./secrets/service";
import { SpecLists } from "./specs/lists";
import { SpecPulls } from "./specs/pulls";
import { SpecRepos } from "./specs/repos";
import { HubError } from "./storage/errors";
import { ApiRefStore } from "./storage/apiref";
import { AudienceStore } from "./storage/audience";
import { CommentStore } from "./storage/comments";
import { FolderEditors } from "./storage/editors";
import { FeedbackStore } from "./storage/feedback";
import { InsightStore } from "./storage/insights";
import { BrandStore } from "./storage/brand";
import { GuideStore } from "./storage/guides";
import { PublishHistory } from "./storage/history";
import { NotificationStore } from "./storage/notifications";
import { OpenApiSync } from "./storage/openapi";
import { SlugStore } from "./storage/slugs";
import { slugRoutes } from "./routes/slugs";
import { HubStore } from "./storage/store";

declare module "fastify" {
  interface FastifyContextConfig { /** The endpoint's correlation ID (AGENTS.md); also its key in auth/roles.ts ACCESS. */ apiId?: string }
  interface FastifyInstance { store: HubStore; auth: AuthService }
}

export interface HubOptions {
  dataDir: string;
  databaseUrl?: string;
  maxNotebookBytes?: number;
  logger?: FastifyServerOptions["logger"];
  /** US-H1.3/AC1: the first org admin, created when the database has no user (HUB_ADMIN_EMAIL, HUB_ADMIN_PASSWORD). */
  adminEmail?: string;
  adminPassword?: string;
  /** The hub's public URL, for the one-time setup link (HUB_PUBLIC_URL). */
  publicUrl?: string;
  /**
   * US-H1.4: HUB_SECRET_KEY, the AES-256-GCM key of the env secrets (32 bytes, hex or base64). The hub doesn't start
   * without it, nor with another key than the one its secrets were stored with (AC6).
   */
  secretKey?: string;
  /**
   * US-H3.7: HUB_SECRET_KEY_PREVIOUS, the key being rotated out: at start-up every secret it holds is re-sealed with
   * `secretKey` in one transaction; once done the variable can be dropped.
   */
  secretKeyPrevious?: string;
  /**
   * US-H1.5: the runner's way out — HUB_RUN_ALLOW (CIDRs and host names), HUB_RUN_DENY_PUBLIC — and its limits.
   * resolve: a fixed DNS answer, for tests. An invalid HUB_RUN_ALLOW stops the start-up.
   */
  run?: { allow?: string; denyPublic?: boolean; limits?: Partial<RunLimits>; resolve?: Resolver };
  /** Dev build: answers with `X-Api-Id`. Defaults to NODE_ENV !== "production". */
  dev?: boolean;
  /** US-H1.6: the built web UI (HUB_WEB_DIR), served from the same origin; without one its paths answer 404. */
  webDir?: string;
  /** US-H2.4/AC6: HUB_AI_LINKS; false hides the Copy page menu's Open in ChatGPT, Claude and Perplexity. Default true. */
  aiLinks?: boolean;
  /** HUB_ENV_SETUP_ROLE (SCR-BEEPOST-TOOL): who sets up an environment, editor (default) or owner. */
  envSetupRole?: Role;
  /** US-H3.2/AC5: HUB_TRASH_DAYS (default 30); 0 purges every trashed item at start-up. */
  trashDays?: number;
  /** US-H5.2: HUB_PUBLISH_ROLE, who sets a docs audience: owner (default) or editor. */
  publishRole?: Role;
  /** US-H5.2: HUB_PUBLIC_DOCS; `public` audiences can't be set (409) until it is on. Default false. */
  publicDocs?: boolean;
  /** US-H5.4/AC5: HUB_PUBLIC_RATE_LIMIT, the public site's requests a minute per IP (default 0: no limit). */
  publicRateLimit?: number;
  /** HUB_TRUST_PROXY: the proxies whose X-Forwarded-… headers count (Fastify's trustProxy). Default false: none. */
  trustProxy?: boolean | string;
  /** US-H6.1/AC5: HUB_COMMENT_RATE_LIMIT, the comment writes a minute per user (default 30). */
  commentRateLimit?: number;
  /** US-H4.1/AC7: HUB_MCP; false leaves `/mcp` unregistered. Default true. */
  mcp?: boolean;
  /** US-H7.4/AC5: HUB_ASSET_MAX_MB in bytes, the largest image or PDF pasted next to a page (default 5 MiB). */
  assetMaxBytes?: number;
  /** US-H4.1: the MCP tools instead of the hub's own, for tests. */
  mcpTools?: readonly Tool[];
  /**
   * US-H7.5: git sources — HUB_GIT_ALLOW_PRIVATE and HUB_GIT_MAX_MB; for tests a fixed DNS answer, the test remote's TLS
   * CA and git's timeout.
   */
  git?: GitOptions;
  /** US-H11.5: HUB_GITHUB_URL and HUB_GITLAB_URL (default github.com and gitlab.com); one that isn't https:// stops the start-up. */
  githubUrl?: string;
  gitlabUrl?: string;
  /** US-H11.7: the OAuth clients members connect their accounts with; a forge without both of its values isn't offered. */
  githubClientId?: string;
  githubClientSecret?: string;
  gitlabClientId?: string;
  gitlabClientSecret?: string;
}

export async function buildApp(opts: HubOptions): Promise<FastifyInstance> {
  // US-H1.4: no HUB_SECRET_KEY, or not a 32-byte key: the hub doesn't start (spec H1 NFR "Config").
  const cipher = SecretCipher.fromText(opts.secretKey);
  const previous = opts.secretKeyPrevious ? previousCipherOf(opts.secretKeyPrevious) : undefined;
  // US-H1.5/AC4, AC5: every address a run connects to goes through this guard.
  const net = new NetGuard(opts.run ?? {});
  const dataDir = resolve(opts.dataDir);
  await mkdir(dataDir, { recursive: true });
  const maxBytes = opts.maxNotebookBytes ?? MAX_NOTEBOOK_BYTES;
  const database = await openDatabase(opts.databaseUrl || defaultDatabaseUrl(dataDir));
  // US-H2.4/AC2: `/w/<ws>/<page>.md` is the page's Markdown view (routes/markdown.ts), under the page's access rule.
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: maxBytes, trustProxy: opts.trustProxy ?? false, rewriteUrl: (req) => hubUrl(req) });
  app.addHook("onClose", async () => database.close());
  app.addHook("onClose", async () => net.close());
  try {
    await database.migrate();
    // US-H1.4/AC6: another key than the one the secrets were stored with stops the start-up here.
    const secrets = new SecretService(database, cipher);
    // US-H3.7: rotate first, so the check below finds the new key's check value; a failure stops the start-up.
    if (previous) {
      const rotated = await secrets.rotate(previous);
      if (rotated) app.log.info(`HUB_SECRET_KEY rotation: re-sealed ${rotated.resealed} secret(s) with key ${cipher.keyId}; HUB_SECRET_KEY_PREVIOUS can be dropped now`);
      else app.log.warn("HUB_SECRET_KEY_PREVIOUS is set but every secret is already sealed with HUB_SECRET_KEY: drop HUB_SECRET_KEY_PREVIOUS");
    }
    await secrets.checkKey();
    const trashDays = opts.trashDays ?? DEFAULT_TRASH_DAYS;
    const store = new HubStore(database, dataDir, maxBytes, secrets, trashDays);
    await store.scan((message) => app.log.warn(message));
    // US-H3.2/AC5: what has been in the trash longer than HUB_TRASH_DAYS goes at start-up, then once a day.
    // US-H3.8/AC3: the same job drops secret reveal history older than 90 days.
    const purge = async () => {
      const n = await store.purgeExpired();
      if (n) app.log.info(`purged ${n} trashed item(s) older than ${trashDays} days`);
      await secrets.forgetReveals();
    };
    await purge();
    const daily = setInterval(() => void purge().catch((err: unknown) => app.log.error({ err }, "trash purge failed")), 24 * 60 * 60 * 1000);
    daily.unref();
    app.addHook("onClose", async () => clearInterval(daily));
    app.decorate("store", store);
    const auth = new AuthService(database);
    await auth.bootstrap(
      { adminEmail: opts.adminEmail, adminPassword: opts.adminPassword, publicUrl: opts.publicUrl ?? "http://localhost:8080" },
      { info: (m) => app.log.info(m), warn: (m) => app.log.warn(m) },
    );
    app.decorate("auth", auth);
    const envSetup = new EnvSetup(auth, store, envSetupRoleOf(opts.envSetupRole));
    // US-H5.2: an invalid HUB_PUBLISH_ROLE stops the start-up.
    const publish = new Publish(auth, publishRoleOf(opts.publishRole), opts.publicDocs ?? false);

    if (opts.dev ?? process.env.NODE_ENV !== "production") {
      app.addHook("onSend", async (req, reply) => {
        const id = req.routeOptions.config?.apiId;
        if (id) reply.header("x-api-id", id);
      });
    }

    app.setErrorHandler((err, _req, reply) => {
      if (err instanceof HubError) return reply.code(err.status).send({ error: err.message, ...err.extra });
      const e = err as Error & { statusCode?: number };
      const status = typeof e.statusCode === "number" && e.statusCode >= 400 ? e.statusCode : 500;
      if (status >= 500) app.log.error(err);
      return reply.code(status).send({ error: status >= 500 ? "internal error" : e.message });
    });

    // US-H2.1: guides, beside the collections in each workspace's folder.
    const guides = new GuideStore(database, dataDir, maxBytes);
    // UC-004: the groups that may edit a guide folder, asked before each write of a page, a file or a folder.
    const editors = new FolderEditors(database, guides, auth);
    guides.checkEdit = (who, ws, path, kind) => editors.check(who, ws, path, kind);
    // US-H7.5: SCR-MANAGE-SOURCES's git repository; made before the search index is built, as GuideStore reads the docs
    // from its folder. Attaching moves the pages already there to the trash, then the index is rebuilt.
    const sources = new GitSources(database, dataDir, secrets, guides, opts.git ?? {}, {
      trashPage: async (ws, path, version, user, detach) => {
        await trashGuide({ guides, search, audiences, slugs }, ws, path, { ifMatch: version, user, detach });
      },
      sharedAt: (ws, folder) => audiences.sharedAt(ws, folder),
      changed: async () => {
        await search.reindex();
      },
      // US-H7.6/AC1: a pull refreshes only the pages it changed (git diff --name-only old..new).
      pulled: async (ws, pages) => {
        for (const page of pages) await search.guide(ws, page).catch(() => undefined);
      },
    });
    // US-H2.3: the API Reference pages, built from the stored OpenAPI documents.
    const apiref = new ApiRefStore(store);
    // US-H5.2: who reads each guide folder and page, API, tag folder and endpoint; US-H5.3: the access check asks it
    // what a group reader reads.
    const audiences = new AudienceStore(database, guides, apiref, publish.publicDocs);
    // US-H5.5: the public site's slugs and the redirects from old URLs.
    const slugs = new SlugStore(database, guides);
    // US-H12.5: a site's own domain answers that site only; the first hook, so nothing else sees such a request.
    siteDomains(app, slugs, opts.publicUrl);
    // US-H1.3: one access check for every route, set before any route is registered.
    accessControl(app, auth, audiences);
    await app.register(authRoutes, { auth, readers: audiences });
    await app.register(userRoutes, { auth });
    // US-H5.1: SCR-ADMIN-GROUPS; the audiences of US-H5.2 name these groups.
    await app.register(groupRoutes, { groups: new GroupService(database) });
    // US-H2.5: the search index over guides, endpoints and notebooks, built at start-up and refreshed on every write
    // (US-H3.1: and on a workspace or collection rename).
    // US-H6.2: the same writes store where the comment threads' anchors are now; a save never fails because that did.
    const notifications = new NotificationStore(database, audiences);
    const comments = new CommentStore(database, audiences, { guides, apiref, store }, notifications);
    const search = new SearchService(database, store, guides, apiref, (ws, page) =>
      comments.saved(ws, page).catch((err: unknown) => app.log.warn({ err }, "comment anchors not stored")));
    await search.start();
    await app.register(workspaceRoutes, { store, auth, search, audiences, slugs });
    await app.register(memberRoutes, { auth });
    // US-H3.2: SCR-WORKSPACE-TRASH.
    await app.register(trashRoutes, { store, auth, search, envSetup, guides, audiences, slugs });
    await app.register(notebookRoutes, { store, search, envSetup });
    await app.register(guideRoutes, { guides, search, audiences, publish, editors, slugs, ...(opts.assetMaxBytes ? { assetMaxBytes: opts.assetMaxBytes } : {}) });
    await app.register(editorRoutes, { editors });
    await app.register(sourceRoutes, { sources });
    // US-H7.6/AC3: the scheduled pulls; closing the hub stops them and waits for the git work in progress.
    sources.start();
    app.addHook("onClose", async () => sources.stop());
    // US-H11.2: SCR-MANAGE-SPECREPOS, fetched on the same schedule; the sweep deletes the clones of the workspaces purged at
    // start-up, then after each purge.
    const specRepos = new SpecRepos(database, dataDir, secrets, opts.git ?? {});
    await app.register(specRepoRoutes, { specRepos });
    // US-H11.3: SCR-SPEC-LIST
    await app.register(specRoutes, { specLists: new SpecLists(specRepos) });
    // US-H11.5: SCR-SPEC-PULLS and the branch rules of SCR-MANAGE-SPECREPOS
    const { githubUrl, gitlabUrl, githubClientId, githubClientSecret, gitlabClientId, gitlabClientSecret } = opts;
    const forges = new Forges({ ...opts.git, githubUrl, gitlabUrl, githubClientId, githubClientSecret, gitlabClientId, gitlabClientSecret });
    const accounts = new ForgeAccounts(database, secrets, forges, opts.publicUrl ?? "http://localhost:8080", (m) => app.log.warn(m));
    await app.register(specPullRoutes, { specPulls: new SpecPulls(database, specRepos, forges, accounts) });
    // US-H11.7: SCR-ACCOUNT-FORGES
    await app.register(forgeRoutes, { accounts });
    await specRepos.sweep();
    store.workspacePurged = () => specRepos.sweep();
    specRepos.start();
    app.addHook("onClose", async () => specRepos.stop());
    // US-H2.2: OpenAPI documents imported into collections; a URL is fetched through the runner's guard.
    // One instance for the routes and the MCP tools: its lock keeps two imports into a collection apart.
    const sync = new OpenApiSync(store, net, audiences);
    await app.register(openapiRoutes, { sync, search });
    // US-H5.2: SCR-AUDIENCE-DIALOG; US-H5.6: SCR-PUBLISH-HISTORY.
    await app.register(audienceRoutes, { audiences, publish, slugs, publicUrl: opts.publicUrl, history: new PublishHistory(database) });
    // US-H5.5: SCR-WORKSPACE-SETTINGS's site slug and SCR-AUDIENCE-DIALOG's page slug.
    await app.register(slugRoutes, { slugs, publish, publicUrl: opts.publicUrl });
    // US-H6.1: comment threads on guide pages, API Reference pages and notebooks.
    await app.register(commentRoutes, { comments, auth, rateLimit: opts.commentRateLimit ?? DEFAULT_COMMENT_RATE_LIMIT });
    // US-H6.5: SCR-NOTIFY-BELL.
    await app.register(notificationRoutes, { notifications, auth, audiences });
    await app.register(apirefRoutes, { apiref, store, auth, audiences });
    // US-H9.1: readers' page feedback (SCR-MANAGE-FEEDBACK); US-H7.8: SCR-MANAGE-OVERVIEW, which counts it.
    const feedback = new FeedbackStore(database, store);
    await app.register(feedbackRoutes, { feedback });
    // US-H9.2: the guides' broken links (SCR-MANAGE-OVERVIEW, beepost links).
    await app.register(linkReportRoutes, { guides });
    await app.register(overviewRoutes, { store, auth, guides, apiref, feedback });
    // US-H9.3: page views and the searches that found nothing (SCR-MANAGE-OVERVIEW).
    const insights = new InsightStore(database, store);
    await app.register(insightRoutes, { insights });
    // US-H10.2: the workspace's logo, site name and colour (SCR-WORKSPACE-SETTINGS, the portal, the public site).
    const brand = new BrandStore(database, store);
    await app.register(brandRoutes, { brand });
    // US-H2.5: SCR-DOC-SEARCH, over the caller's workspaces.
    await app.register(searchRoutes, { search, auth, audiences, insights });
    // US-H5.4: the public site, for signed-out visitors.
    // US-H5.5: under its site and page slugs, with redirects from old URLs.
    const publicSite = new PublicSite({ guides, apiref, audiences, slugs }, { rateLimit: opts.publicRateLimit, publicUrl: opts.publicUrl });
    await app.register(publicRoutes, { pub: publicSite, search, insights, brand });
    // US-H2.4: every page as Markdown, llms.txt, the Copy page menu's settings and Open in Melaio.
    await app.register(markdownRoutes, { guides, apiref, store, auth, aiLinks: opts.aiLinks ?? true, publicUrl: opts.publicUrl, envSetupRole: envSetup.role, audiences });
    await app.register(secretRoutes, { store, envSetup });
    await app.register(runRoutes, { store, net, limits: opts.run?.limits });
    await app.register(healthRoutes, { store });
    // US-H4.1: AI assistants, over MCP.
    const tools = opts.mcpTools ?? [
      ...readTools({ store, guides, apiref, search, audiences }),
      ...guideTools({ store, guides, search, envSetup }),
      ...notebookTools({ store, search, envSetup }),
      ...deleteTools({ store, guides, search, envSetup, audiences, slugs }),
      ...runTools({ store, net, limits: opts.run?.limits }),
      ...openapiTools({ sync, search }),
    ];
    if (opts.mcp ?? true) await app.register(mcpRoutes, { auth, audiences, tools });
    // US-H5.4/AC1: a public page's URL gets its title and description in the HTML head.
    await app.register(webRoutes, { dir: opts.webDir, site: publicSite });
    await app.ready();
  } catch (e) {
    await app.close();
    throw e;
  }
  return app;
}
