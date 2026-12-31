// US-H3.7 — rotating HUB_SECRET_KEY: started with the new key and the old one in HUB_SECRET_KEY_PREVIOUS, the hub
// re-seals every env and workspace secret in one transaction and logs how many (AC1); afterwards the new key alone runs
// and reveals them, the old one alone is refused (AC2); a value that doesn't open stops the start-up, naming the step,
// and changes nothing (AC3); a previous key that matches no stored key is refused (AC4). US-H11.2/AC7: the credentials and
// webhook secrets of spec repositories are re-sealed with the others. US-H11.7/AC7: so are the members' forge tokens.
import { execFile } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { newDeployKey } from "../src/git/run";
import { SecretCipher } from "../src/secrets/cipher";
import { ADMIN, collection, fixture, importBytes, NB, SECRET_KEY, startHub, type Hub, type StartOptions } from "./hub";
import { Browser, KINDS, startForges, type FakeForges } from "./testdata/fake-forge";
import { docsSources, olderDatabase, oldSource, workspaceIds } from "./testdata/older-sources";

/** US-H11.2: a fake `ssh` that lets in only the deploy key in `authorized`; on PATH before src/git/run.ts reads it. */
const sshDir = await vi.hoisted(async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "beepost-hub-ssh-"));
  fs.writeFileSync(path.join(folder, "authorized"), "");
  fs.writeFileSync(path.join(folder, "ssh"), [
    "#!/bin/sh",
    "key=; prev=",
    'for last; do [ "$prev" = -i ] && key=$last; prev=$last; done',
    "mine=$(ssh-keygen -y -f \"$key\" | cut -d' ' -f2)",
    `grep -qF "$mine" '${folder}/authorized' || { echo 'fatal: Permission denied (publickey).' >&2; exit 255; }`,
    'eval "exec git ${last#git-}"',
    "",
  ].join("\n"), { mode: 0o755 });
  process.env.PATH = `${folder}:${process.env.PATH}`;
  return folder;
});

const OLD = SECRET_KEY;
const NEW = Buffer.alloc(32, 9).toString("base64");
const OTHER = Buffer.alloc(32, 3).toString("base64");
const OLD_ID = SecretCipher.fromText(OLD).keyId;
const NEW_ID = SecretCipher.fromText(NEW).keyId;

let dir: string;
let hub: Hub | undefined;

/** A restart on the same data folder and database. */
const restart = (opts: StartOptions) => startHub(dir, { keepDatabase: true, ...opts });
const stop = async () => {
  await hub?.app.close();
  hub = undefined;
};

/** A logger that keeps each line. */
const logInto = (lines: string[]) => ({ level: "info", stream: { write: (line: string) => void lines.push(line) } });

const reveal = (h: Hub, name: string, profile?: string) =>
  h.app.inject({ method: "POST", url: `${NB}/reveal/env.json`, payload: { name, ...(profile ? { profile } : {}) } });

async function keyIds(h: Hub) {
  const { db, t } = h.app.store.database;
  const ids = (rows: { keyId: string | null }[]) => [...new Set(rows.map((r) => r.keyId))];
  return {
    env: ids(await db.select().from(t.envSecrets)),
    shared: ids(await db.select().from(t.workspaceEnv)),
    keys: (await db.select().from(t.secretKeys)).map((r) => r.id),
  };
}

beforeEach(async () => {
  const first = await startHub();
  dir = first.dataDir;
  await collection(first.app);
  // Four env secrets (apiKey, admin/password, user/password, user/apiKey) and one secret workspace variable.
  expect((await importBytes(first.app, "env.json", fixture("env/staging.json"))).json().secretsMoved).toBe(4);
  expect((await first.app.inject({ method: "PUT", url: "/api/workspaces/w/env/shared/token", payload: { value: "tok-1", secret: true } })).statusCode).toBe(200);
  await first.app.close();
});
afterEach(async () => {
  await stop();
  await rm(dir, { recursive: true, force: true });
});

describe("US-H3.7 secret key rotation", () => {
  it("AC1: the new key with the old one as HUB_SECRET_KEY_PREVIOUS re-seals every secret and logs how many", async () => {
    const lines: string[] = [];
    hub = await restart({ secretKey: NEW, secretKeyPrevious: OLD, logger: logInto(lines) });
    expect(lines.join("")).toMatch(/re-sealed 5 secret\(s\)/);
    expect(await keyIds(hub)).toEqual({ env: [NEW_ID], shared: [NEW_ID], keys: [NEW_ID] });
    expect((await reveal(hub, "apiKey")).json().value).toBe("sk-staging-123");
    expect((await reveal(hub, "password", "admin")).json().value).toBe("hunter2");
    expect(await hub.app.store.sharedEnv("w")).toEqual({ env: { token: "tok-1" }, secrets: ["tok-1"] });
  });

  it("AC2: afterwards the new key alone reveals every secret; the old key alone is refused", async () => {
    hub = await restart({ secretKey: NEW, secretKeyPrevious: OLD });
    await stop();
    hub = await restart({ secretKey: NEW });
    expect((await reveal(hub, "apiKey")).json().value).toBe("sk-staging-123");
    expect((await reveal(hub, "apiKey", "user")).json().value).toBe("sk-user-456");
    expect(await hub.app.store.sharedEnv("w")).toEqual({ env: { token: "tok-1" }, secrets: ["tok-1"] });
    await stop();
    await expect(restart({ secretKey: OLD })).rejects.toThrow(/HUB_SECRET_KEY is not the key/);
  });

  it("AC3: a value that doesn't open stops the start-up, naming the step, and changes nothing", async () => {
    hub = await restart({});
    const { db, t } = hub.app.store.database;
    await db.update(t.envSecrets).set({ value: Buffer.alloc(40, 1).toString("base64") })
      .where(and(eq(t.envSecrets.profile, "admin"), eq(t.envSecrets.name, "password")));
    await stop();
    await expect(restart({ secretKey: NEW, secretKeyPrevious: OLD })).rejects.toThrow(/key rotation, step "re-seal env secret admin\/password.*Nothing was changed/);
    hub = await restart({});
    expect(await keyIds(hub)).toEqual({ env: [OLD_ID], shared: [OLD_ID], keys: [OLD_ID] });
    expect((await reveal(hub, "apiKey")).json().value).toBe("sk-staging-123");
  });

  it("AC4: a previous key that matches no stored key, an invalid one or the same key stops the start-up", async () => {
    await expect(restart({ secretKey: NEW, secretKeyPrevious: OTHER })).rejects.toThrow(/HUB_SECRET_KEY_PREVIOUS .*matches no key/);
    await expect(restart({ secretKey: NEW, secretKeyPrevious: "nope" })).rejects.toThrow(/HUB_SECRET_KEY_PREVIOUS is not a valid key/);
    await expect(restart({ secretKey: OLD, secretKeyPrevious: OLD })).rejects.toThrow(/same key/);
    hub = await restart({});
    expect(await keyIds(hub)).toEqual({ env: [OLD_ID], shared: [OLD_ID], keys: [OLD_ID] });
    await stop();

    // Left set after a rotation, the previous key only warns.
    hub = await restart({ secretKey: NEW, secretKeyPrevious: OLD });
    await stop();
    const lines: string[] = [];
    hub = await restart({ secretKey: NEW, secretKeyPrevious: OLD, logger: logInto(lines) });
    expect(lines.join("")).toMatch(/drop HUB_SECRET_KEY_PREVIOUS/);
  });
});

describe("US-H11.2/AC7 spec repositories in a key rotation", () => {
  const run = promisify(execFile);
  const TOKEN = "glpat-rotated-token-0123456789";
  const BASIC = `Basic ${Buffer.from(`x-access-token:${TOKEN}`).toString("base64")}`;
  const REPOS = "/api/workspaces/w/spec-repos";
  let root = "";
  let server: Server;
  let git: StartOptions["git"];
  let url = "";

  const cli = async (args: string[], cwd: string): Promise<string> => (await run("git", args, {
    cwd,
    env: {
      ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Specs", GIT_AUTHOR_EMAIL: "specs@example.test", GIT_COMMITTER_NAME: "Specs", GIT_COMMITTER_EMAIL: "specs@example.test",
    },
  })).stdout.trim();
  /** A commit on the remote's main branch: its id. */
  async function push(text: string): Promise<string> {
    const work = join(root, "work");
    await writeFile(join(work, "a.md"), text);
    await cli(["add", "-A"], work);
    await cli(["commit", "-q", "-m", text], work);
    await cli(["push", "-q", join(root, "specs.git"), "HEAD:refs/heads/main"], work);
    await cli(["update-server-info"], join(root, "specs.git"));
    return cli(["rev-parse", "HEAD"], work);
  }

  // A private repo served as static files over HTTPS (git's dumb protocol).
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "beepost-hub-rotation-"));
    await mkdir(join(root, "work"));
    await cli(["init", "-q", "-b", "main"], join(root, "work"));
    await cli(["init", "-q", "--bare", "-b", "main", "specs.git"], root);
    await push("first");
    const key = join(root, "tls.key");
    const caFile = join(root, "tls.crt");
    await run("openssl", [
      "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1",
      "-keyout", key, "-out", caFile, "-days", "1",
    ]);
    server = createServer({ key: await readFile(key), cert: await readFile(caFile) }, async (req, res) => {
      if (req.headers.authorization !== BASIC) {
        res.writeHead(401, { "www-authenticate": 'Basic realm="specs"' });
        res.end();
        return;
      }
      const bytes = await readFile(join(root, new URL(req.url ?? "/", "https://127.0.0.1").pathname)).catch(() => undefined);
      res.writeHead(bytes ? 200 : 404);
      res.end(bytes);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    url = `https://127.0.0.1:${(server.address() as AddressInfo).port}/specs.git`;
    git = { allowPrivate: true, caFile, pullInterval: 0 };
  });
  afterAll(async () => {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    for (const folder of [root, sshDir]) if (folder) await rm(folder, { recursive: true, force: true });
  });

  it("re-seals the token, the deploy key and the webhook secret: each still works with the new key alone", async () => {
    hub = await restart({ git });
    const added = await hub.app.inject({ method: "POST", url: REPOS, payload: { url, credential: "token", token: TOKEN } });
    expect(added.statusCode, added.body).toBe(201);
    const hookUrl = `${REPOS}/${added.json().id}/webhook`;
    const { secret } = (await hub.app.inject({ method: "GET", url: hookUrl })).json();
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    const made = await hub.app.inject({ method: "POST", url: `${REPOS}/key` });
    expect(made.statusCode, made.body).toBe(200);
    await stop();

    hub = await restart({ git, secretKey: NEW, secretKeyPrevious: OLD });
    await stop();
    hub = await restart({ git, secretKey: NEW });
    const h = hub;
    const info = await h.app.inject({ method: "GET", url: hookUrl });
    expect(info.statusCode, info.body).toBe(200);
    expect(info.json().secret).toBe(secret);

    // The webhook secret checks the push, and the token fetches it.
    const head = await push("after the rotation");
    const body = JSON.stringify({ ref: "refs/heads/main" });
    const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
    const pushed = await h.raw({ method: "POST", url: hookUrl, headers: { "content-type": "application/json", "x-hub-signature-256": signature }, payload: body });
    expect(pushed.statusCode, pushed.body).toBe(202);
    await vi.waitFor(async () => {
      const [repo] = (await h.app.inject({ method: "GET", url: REPOS })).json().repos;
      expect(repo).toMatchObject({ head, lastError: null });
    }, { timeout: 8_000, interval: 100 });

    // The deploy key generated before the rotation attaches a repository.
    await writeFile(join(sshDir, "authorized"), `${made.json().publicKey}\n`);
    const ssh = await h.app.inject({ method: "POST", url: REPOS, payload: { url: `git@specs.example.test:${join(root, "specs.git")}`, credential: "ssh" } });
    expect(ssh.statusCode, ssh.body).toBe(201);
    expect(ssh.json()).toMatchObject({ head, publicKey: made.json().publicKey });
  });

  it("H14.1/AC2: the token, deploy key and webhook secret of git sources carried over from an older database still work with the new key alone", async () => {
    hub = await restart({ git });
    expect((await hub.app.inject({ method: "POST", url: "/api/workspaces", payload: { name: "k" } })).statusCode).toBe(201);
    for (const ws of ["w", "k"]) {
      const guides = join(dir, ws, "guides");
      await rm(guides, { recursive: true, force: true });
      await cli(["clone", "-q", join(root, "specs.git"), guides], root);
    }
    const key = await newDeployKey("beepost-hub k");
    await writeFile(join(sshDir, "authorized"), `${key.publicKey}\n`);
    const { database } = hub.app.store;
    const ids = await workspaceIds(database);
    const cipher = SecretCipher.fromText(OLD);
    const hooks = { w: "a".repeat(64), k: "b".repeat(64) };
    await olderDatabase(database, [
      oldSource(ids.w!, cipher, { url, credential: "token" }, { token: TOKEN, webhook: hooks.w }),
      oldSource(ids.k!, cipher, { url: `git@specs.example.test:${join(root, "specs.git")}`, credential: "ssh", public_key: key.publicKey }, { ssh: key.privateKey, webhook: hooks.k }),
    ]);
    await stop();

    // The first start on the older database is the one that rotates the key.
    hub = await restart({ git, secretKey: NEW, secretKeyPrevious: OLD });
    expect((await docsSources(hub.app.store.database)).map((r) => r.key_id)).toEqual([NEW_ID, NEW_ID]);
    await stop();
    hub = await restart({ git, secretKey: NEW });
    const head = await push("after the carry-over");
    for (const ws of ["w", "k"] as const) {
      const info = await hub.app.inject({ method: "GET", url: `/api/workspaces/${ws}/source/webhook` });
      expect(info.statusCode, info.body).toBe(200);
      expect(info.json().secret).toBe(hooks[ws]);
      const pulled = await hub.app.inject({ method: "POST", url: `/api/workspaces/${ws}/source/pull` });
      expect(pulled.statusCode, `${ws} ${pulled.body}`).toBe(200);
      expect(pulled.json()).toMatchObject({ result: "updated", head });
    }
  });
});

describe("US-H11.7/AC7 forge accounts in a key rotation", () => {
  let forges: FakeForges;
  beforeAll(async () => {
    forges = await startForges();
  });
  afterAll(() => forges?.close());

  it("re-seals the access and refresh tokens: both still work with the new key alone", async () => {
    hub = await restart(forges.options);
    const before = new Browser(hub.raw);
    await before.signIn(ADMIN.email, ADMIN.password);
    for (const kind of KINDS) await before.connect(forges[kind]);
    await stop();

    hub = await restart({ ...forges.options, secretKey: NEW, secretKeyPrevious: OLD });
    await stop();
    hub = await restart({ ...forges.options, secretKey: NEW });
    const h = hub;
    const accounts = async () => {
      const res = await h.app.inject({ method: "GET", url: "/api/forge" });
      expect(res.statusCode, res.body).toBe(200);
      return res.json().forges.map((f: { account: unknown }) => f.account);
    };
    const connected = expect.objectContaining({ login: "octo", disconnected: null });
    // The forge takes the access tokens as they were, without a refresh.
    expect(await accounts()).toEqual([connected, connected]);
    for (const kind of KINDS) {
      expect(forges[kind].refreshes, kind).toBe(0);
      forges[kind].revokeAccess();
    }
    // And then the refresh tokens.
    expect(await accounts()).toEqual([connected, connected]);
    for (const kind of KINDS) expect(forges[kind].refreshes, kind).toBe(1);
  });
});
