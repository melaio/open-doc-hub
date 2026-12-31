// H14.1 — a hub started on a database from before docs_sources: each git_sources row becomes the workspace's source at the
// root, once (AC1), and its token, deploy key and webhook secret still open (AC2; after a key rotation: key-rotation.test.ts).
// H14.3 — a push to the webhook address the git host has stored is still pulled (UC-002/AC12).
// CI runs the file on SQLite and on Postgres.
import { execFile } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { newDeployKey } from "../src/git/run";
import { SecretCipher } from "../src/secrets/cipher";
import { filesUnder, SECRET_KEY, startHub, type Hub, type StartOptions } from "./hub";
import { startGitRemote, type GitRemote } from "./testdata/git-remote";
import { AT, docsSources, olderDatabase, oldSource, workspaceIds, type OldSource } from "./testdata/older-sources";

const run = promisify(execFile);
const GIT_ENV = {
  ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Docs", GIT_AUTHOR_EMAIL: "docs@example.test", GIT_COMMITTER_NAME: "Docs", GIT_COMMITTER_EMAIL: "docs@example.test",
};
const TOKEN = "glpat-older-token-0123456789";
const HOOK = { w: "a".repeat(64), k: "b".repeat(64) };
// No scheduled pull: the remotes don't exist.
const git = { pullInterval: 0 };

let hub: Hub | undefined;
let dir = "";
let head = "";
let ids: Record<string, string> = {};
let key: { privateKey: string; publicKey: string };
/** The rows the older hub left: `w` with a token and a docs folder, `k` with a deploy key, `draft` with only a generated key. */
let old: OldSource[] = [];

const cli = async (args: string[], cwd: string): Promise<string> => (await run("git", args, { cwd, env: GIT_ENV })).stdout.trim();
const src = (ws: string): string => `/api/workspaces/${ws}/source`;
const stop = async () => {
  await hub?.app.close();
  hub = undefined;
};
/** A start on the same data folder and database. */
async function start(options: StartOptions["git"] = git): Promise<Hub> {
  await stop();
  hub = await startHub(dir, { keepDatabase: true, git: options });
  return hub;
}
async function get(h: Hub, url: string) {
  const res = await h.app.inject({ method: "GET", url });
  expect(res.statusCode, `${url} ${res.body}`).toBe(200);
  return res.json();
}
const rowsOf = (h: Hub) => docsSources(h.app.store.database);
const oldRowsOf = (h: Hub) => h.app.store.database.query("SELECT workspace_id FROM git_sources");

beforeEach(async () => {
  const first = await startHub(undefined, { git });
  hub = first;
  dir = first.dataDir;
  for (const name of ["w", "k", "draft"]) {
    const res = await first.app.inject({ method: "POST", url: "/api/workspaces", payload: { name } });
    expect(res.statusCode, res.body).toBe(201);
  }
  const guides = join(dir, "w", "guides");
  await mkdir(join(guides, "docs"), { recursive: true });
  await writeFile(join(guides, "README.md"), "# Not a guide\n");
  await writeFile(join(guides, "docs", "install.md"), "# Install the CLI\n");
  await cli(["init", "-q", "-b", "main"], guides);
  await cli(["add", "-A"], guides);
  await cli(["commit", "-q", "-m", "docs"], guides);
  head = await cli(["rev-parse", "HEAD"], guides);

  key = await newDeployKey("beepost-hub k");
  const cipher = SecretCipher.fromText(SECRET_KEY);
  const { database } = first.app.store;
  ids = await workspaceIds(database);
  old = [
    oldSource(ids.w!, cipher, { url: "https://git.example.test/docs.git", folder: "docs", credential: "token", head }, { token: TOKEN, webhook: HOOK.w }),
    oldSource(ids.k!, cipher, { url: "git@git.example.test:acme/k.git", credential: "ssh", public_key: key.publicKey }, { ssh: key.privateKey, webhook: HOOK.k }),
    oldSource(ids.draft!, cipher, {
      state: "key", branch: "", credential: "ssh", public_key: key.publicKey, last_pull_at: null, attached_at: null, attached_by: null,
    }, { ssh: key.privateKey }),
  ].sort((a, b) => (a.workspace_id < b.workspace_id ? -1 : 1));
  await olderDatabase(database, old);
  await database.batch([{
    sql: "INSERT INTO git_sync_events (id, workspace_id, kind, result, commit_id, error, at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    params: ["event-1", ids.w!, "manual", "unchanged", head, null, AT],
  }]);
  await stop();
});
afterEach(async () => {
  await stop();
  await rm(dir, { recursive: true, force: true });
});

describe("H14.1/AC1 a hub started on an older database", () => {
  it("has each git source at the root, with the same state, pages and sync events", async () => {
    const h = await start();
    expect(await rowsOf(h)).toMatchObject(old.map((r) => ({ ...r, id: r.workspace_id, mount: "", seal_id: r.workspace_id })));
    expect(await oldRowsOf(h)).toHaveLength(0);

    expect(await get(h, src("w"))).toMatchObject({
      source: {
        url: "https://git.example.test/docs.git", branch: "main", folder: "docs", credential: "token", publicKey: null,
        lastPullAt: AT, lastPushAt: null, head, lastError: null, attachedAt: AT, attachedBy: "someone",
      },
      deployKey: null,
    });
    expect(await get(h, src("k"))).toMatchObject({ source: { credential: "ssh", publicKey: key.publicKey }, deployKey: key.publicKey });
    expect(await get(h, src("draft"))).toMatchObject({ source: null, deployKey: key.publicKey });
    // The guides are still read from the source's folder.
    expect((await get(h, "/api/workspaces/w/guides/install")).text).toBe("# Install the CLI\n");
    expect((await get(h, `${src("w")}/events`)).events).toMatchObject([{ at: AT, kind: "manual", result: "unchanged", commit: head, error: null }]);
  });

  it("changes nothing when it is started again", async () => {
    let h = await start();
    const rows = await rowsOf(h);
    expect(rows).toHaveLength(3);
    const source = await get(h, src("w"));
    const files = await filesUnder(join(dir, "w"));
    h = await start();
    expect(await rowsOf(h)).toEqual(rows);
    expect(await oldRowsOf(h)).toHaveLength(0);
    expect(await get(h, src("w"))).toEqual(source);
    expect(await filesUnder(join(dir, "w"))).toEqual(files);
  });

  it("doesn't bring a carried-over source back once it is detached", async () => {
    let h = await start();
    expect((await rowsOf(h)).map((r) => r.workspace_id)).toContain(ids.w);
    const res = await h.app.inject({ method: "DELETE", url: src("w") });
    expect(res.statusCode, res.body).toBe(204);
    h = await start();
    expect(await get(h, src("w"))).toMatchObject({ source: null, deployKey: null });
    expect((await rowsOf(h)).map((r) => r.workspace_id).sort()).toEqual([ids.k, ids.draft].sort());
  });
});

describe("H14.1/AC2 the secrets of a carried-over source", () => {
  it("the token, the deploy key and the webhook secret still open, and a signed webhook call is accepted", async () => {
    const h = await start();
    const rows = await rowsOf(h);
    expect(rows).toHaveLength(3);
    const { secrets } = h.app.store;
    const w = rows.find((r) => r.workspace_id === ids.w)!;
    const k = rows.find((r) => r.workspace_id === ids.k)!;
    expect(secrets.openSource(w.seal_id, "token", w.token!, w.key_id)).toBe(TOKEN);
    expect(secrets.openSource(k.seal_id, "ssh", k.private_key!, k.key_id)).toBe(key.privateKey);
    for (const ws of ["w", "k"] as const) {
      expect(await get(h, `${src(ws)}/webhook`)).toEqual({ path: `/api/workspaces/${ws}/source/webhook`, secret: HOOK[ws] });
      // A ping: the signature is checked, and nothing is pulled.
      const payload = JSON.stringify({ zen: "hello" });
      const signature = `sha256=${createHmac("sha256", HOOK[ws]).update(payload).digest("hex")}`;
      const res = await h.raw({
        method: "POST", url: `${src(ws)}/webhook`, payload,
        headers: { "content-type": "application/json", "x-github-event": "ping", "x-hub-signature-256": signature },
      });
      expect(res.statusCode, res.body).toBe(202);
      expect(res.json()).toMatchObject({ queued: false });
    }
  });
});

describe("H14.3 API-SOURCE-WEBHOOK, API-SOURCE-LIST on a hub with a repository attached before the update", () => {
  let remote: GitRemote;
  beforeAll(async () => {
    remote = await startGitRemote();
    await remote.repo("docs", { "README.md": "# Not a guide\n", "docs/install.md": "# Install the CLI\n" });
    await remote.repo("billing", { "invoices.md": "# Invoices\n" });
  });
  afterAll(() => remote?.close());

  /** A push event as GitHub sends it to the address it has stored, then the pull it queued. */
  async function pushed(h: Hub, commit: string): Promise<void> {
    const payload = JSON.stringify({ ref: "refs/heads/main", after: commit });
    const res = await h.raw({
      method: "POST", url: "/api/workspaces/w/source/webhook", payload,
      headers: {
        "content-type": "application/json", "x-github-event": "push",
        "x-hub-signature-256": `sha256=${createHmac("sha256", HOOK.w).update(payload).digest("hex")}`,
      },
    });
    expect(res.statusCode, res.body).toBe(202);
    expect(res.json()).toEqual({ queued: true });
    await expect.poll(async () => (await get(h, src("w"))).source.head, { timeout: 15_000, interval: 100 }).toBe(commit);
  }

  it("UC-002/AC12 has its pages, credential and history, and a push to the stored webhook address is still pulled", async () => {
    // The older hub of this test has a repository that can be pulled, instead of the ones of beforeEach.
    await rm(dir, { recursive: true, force: true });
    const options = { pullInterval: 0, allowPrivate: true, caFile: remote.caFile };
    const first = await startHub(undefined, { git: options });
    hub = first;
    dir = first.dataDir;
    const made = await first.app.inject({ method: "POST", url: "/api/workspaces", payload: { name: "w" } });
    expect(made.statusCode, made.body).toBe(201);
    const guides = join(dir, "w", "guides");
    await rm(guides, { recursive: true, force: true });
    await mkdir(join(dir, "w"), { recursive: true });
    await cli(["-c", `http.sslCAInfo=${remote.caFile}`, "clone", "-q", remote.url("docs"), guides], dir);
    head = await cli(["rev-parse", "HEAD"], guides);
    const { database } = first.app.store;
    ids = await workspaceIds(database);
    await olderDatabase(database, [oldSource(
      ids.w!, SecretCipher.fromText(SECRET_KEY), { url: remote.url("docs"), folder: "docs", credential: "token", head }, { token: TOKEN, webhook: HOOK.w },
    )]);
    await database.batch([{
      sql: "INSERT INTO git_sync_events (id, workspace_id, kind, result, commit_id, error, at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      params: ["event-1", ids.w!, "manual", "unchanged", head, null, AT],
    }]);

    const h = await start(options);
    const old = { at: AT, kind: "manual", result: "unchanged", commit: head, error: null };
    expect((await get(h, "/api/workspaces/w/guides/install")).text).toBe("# Install the CLI\n");
    expect((await get(h, `${src("w")}/events`)).events).toEqual([old]);
    const [row] = await rowsOf(h);
    expect(h.app.store.secrets.openSource(row!.seal_id, "token", row!.token!, row!.key_id)).toBe(TOKEN);

    const second = await remote.commit("docs", { "docs/install.md": "# Install the CLI, again\n" });
    await pushed(h, second);
    expect((await get(h, "/api/workspaces/w/guides/install")).text).toBe("# Install the CLI, again\n");
    await expect.poll(async () => (await get(h, `${src("w")}/events`)).events, { timeout: 5_000 })
      .toMatchObject([{ kind: "webhook", result: "updated", commit: second }, old]);
    // It is listed as the workspace's source at the root.
    expect((await get(h, "/api/workspaces/w/sources")).sources)
      .toMatchObject([{ id: ids.w, mount: "", url: remote.url("docs"), credential: "token", head: second }]);

    // Another repository that comes and goes leaves the stored address and its secret as they are.
    const attached = await h.app.inject({
      method: "PUT", url: "/api/workspaces/w/sources", payload: { mount: "services/billing", url: remote.url("billing"), credential: "none" },
    });
    expect(attached.statusCode, attached.body).toBe(200);
    const billing = (await rowsOf(h)).find((r) => r.mount === "services/billing")!;
    const detached = await h.app.inject({ method: "DELETE", url: `/api/workspaces/w/sources/${billing.id}?confirm=true` });
    expect(detached.statusCode, detached.body).toBe(204);
    await pushed(h, await remote.commit("docs", { "docs/upgrade.md": "# Upgrade the CLI\n" }));
    expect((await get(h, "/api/workspaces/w/guides/upgrade")).text).toBe("# Upgrade the CLI\n");
  }, 60_000);
});
