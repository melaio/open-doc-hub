// Starts the hub from env vars (HUB_DATA_DIR, HUB_DATABASE_URL, HUB_SECRET_KEY, HUB_PORT, ...).
import { buildApp } from "./app";
import { configFromEnv } from "./config";

const config = configFromEnv();
const app = await buildApp({
  dataDir: config.dataDir,
  databaseUrl: config.databaseUrl,
  maxNotebookBytes: config.maxNotebookBytes,
  logger: true,
  adminEmail: config.adminEmail,
  adminPassword: config.adminPassword,
  publicUrl: config.publicUrl,
  secretKey: config.secretKey,
  secretKeyPrevious: config.secretKeyPrevious,
  run: { allow: config.runAllow, denyPublic: config.runDenyPublic, limits: config.runLimits },
  webDir: config.webDir,
  aiLinks: config.aiLinks,
  envSetupRole: config.envSetupRole,
  trashDays: config.trashDays,
  publishRole: config.publishRole,
  publicDocs: config.publicDocs,
  publicRateLimit: config.publicRateLimit,
  trustProxy: config.trustProxy,
  commentRateLimit: config.commentRateLimit,
  mcp: config.mcp,
  assetMaxBytes: config.assetMaxBytes,
  git: { allowPrivate: config.gitAllowPrivate, maxMb: config.gitMaxMb, pullInterval: config.gitPullInterval },
  githubUrl: config.githubUrl,
  gitlabUrl: config.gitlabUrl,
  githubClientId: config.githubClientId,
  githubClientSecret: config.githubClientSecret,
  gitlabClientId: config.gitlabClientId,
  gitlabClientSecret: config.gitlabClientSecret,
});
await app.listen({ port: config.port, host: config.host });

// US-H1.8: `docker stop` and `docker compose down` send SIGTERM: close the server and the database, then exit.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    app.log.info(`${signal}: closing`);
    app.close().then(() => process.exit(0), () => process.exit(1));
  });
}
