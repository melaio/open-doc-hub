// The env secret store (US-H1.4): values sealed with AES-256-GCM under HUB_SECRET_KEY (./cipher), one row per env
// notebook, profile and variable; the table never holds a plain value (AC1). A key check value, an encrypted known
// string, tells a wrong key at start-up (AC6).
import { randomUUID } from "node:crypto";
import { and, desc, eq, lt } from "drizzle-orm";
import type { Database, Statement } from "../db";
import { HubError } from "../storage/errors";
import type { SecretCipher } from "./cipher";
import { refLabel, type SecretRef, type SecretValue } from "./env";

/** The known text the key check value seals. */
export const KEY_CHECK = "beepost-hub key check v1";
const KEY_CHECK_AAD = "beepost-hub/key-check";
/** What a secret's ciphertext is bound to: its notebook row, profile and variable. */
export const secretAad = (notebookId: string, r: SecretRef): string => `beepost-hub/env-secret\0${notebookId}\0${r.profile}\0${r.name}`;
/** US-H3.6: what a workspace variable's ciphertext is bound to: its workspace and name. */
export const sharedAad = (workspaceId: string, name: string): string => `beepost-hub/workspace-env\0${workspaceId}\0${name}`;
/** US-H7.5: the secrets of a git source: its token or deploy key; US-H7.6: its webhook secret. */
export type SourceSecret = "token" | "ssh" | "webhook";
/** What a git source's secret is bound to: its seal id (H14.1) and kind. US-H11.2: a spec repository's, to its own id and kind. */
export const sourceAad = (ownerId: string, kind: SourceSecret): string => `beepost-hub/git-source\0${ownerId}\0${kind}`;

/** US-H11.7: what a member's forge token is bound to: the member, the forge and which of the two it is. */
export type ForgeSecret = "access" | "refresh";
export const forgeAad = (userId: string, forge: string, what: ForgeSecret): string => `beepost-hub/forge-account\0${userId}\0${forge}\0${what}`;

/** US-H3.6 (API-WSENV-LIST): a workspace variable; a plain one with its value, a secret one never. */
export interface SharedVar { name: string; secret: boolean; set: boolean; value?: string }
/** US-H3.8 (API-SECRET-HISTORY): one reveal; never the value. */
export interface RevealRow { at: string; user: { email: string; name: string } | null; collection: string; env: string; profile?: string; variable: string }

/** US-H3.8/AC3: how long reveal history is kept, and how many rows one answer holds at most. */
export const REVEAL_DAYS = 90;
const REVEAL_LIMIT = 500;
const DAY_MS = 24 * 60 * 60 * 1000;

const now = () => new Date().toISOString();

export class SecretService {
  constructor(readonly database: Database, readonly cipher: SecretCipher) {}

  private get db() { return this.database.db; }
  private get t() { return this.database.t; }

  /** AC6: on a new hub, records this key's check value; afterwards the key must open its own check value. */
  async checkKey(): Promise<void> {
    let rows = await this.db.select().from(this.t.secretKeys);
    if (!rows.length) {
      await this.db.insert(this.t.secretKeys).values({ id: this.cipher.keyId, checkValue: this.cipher.seal(KEY_CHECK, KEY_CHECK_AAD), createdAt: now() });
      rows = await this.db.select().from(this.t.secretKeys);
    }
    const mine = rows.find((r) => r.id === this.cipher.keyId);
    if (mine && this.cipher.open(mine.checkValue, KEY_CHECK_AAD) === KEY_CHECK) return;
    throw new Error(
      `HUB_SECRET_KEY is not the key this hub's secrets were stored with (stored key id ${rows.map((r) => r.id).join(", ")}, ` +
      `given key id ${this.cipher.keyId}). Start the hub with that key: the secrets can't be read with another one.`,
    );
  }

  /**
   * US-H3.7: re-seals every env secret and secret workspace variable held under `previous` (HUB_SECRET_KEY_PREVIOUS) with
   * this key and swaps the key's check value, in one transaction (AC1). Throws, with nothing changed, naming the step,
   * when a value doesn't open or the write fails (AC3), or when `previous` matches no stored key (AC4). undefined: this
   * key already holds every secret (a rotation done before; the variable can be dropped).
   */
  async rotate(previous: SecretCipher): Promise<{ resealed: number } | undefined> {
    if (previous.keyId === this.cipher.keyId) {
      throw new Error("HUB_SECRET_KEY_PREVIOUS is the same key as HUB_SECRET_KEY: put the old key in HUB_SECRET_KEY_PREVIOUS and the new one in HUB_SECRET_KEY");
    }
    const keys = await this.db.select().from(this.t.secretKeys);
    const old = keys.find((k) => k.id === previous.keyId);
    if (!old) {
      const mine = keys.find((k) => k.id === this.cipher.keyId);
      if (mine && keys.length === 1 && this.cipher.open(mine.checkValue, KEY_CHECK_AAD) === KEY_CHECK) return undefined;
      throw new Error(
        `key rotation, step "check the previous key": HUB_SECRET_KEY_PREVIOUS (key id ${previous.keyId}) matches no key this hub's ` +
        `secrets were stored with (stored key id ${keys.map((k) => k.id).join(", ") || "none"}). Nothing was changed.`,
      );
    }
    if (previous.open(old.checkValue, KEY_CHECK_AAD) !== KEY_CHECK) {
      throw new Error(`key rotation, step "check the previous key": HUB_SECRET_KEY_PREVIOUS doesn't open its stored check value. Nothing was changed.`);
    }
    const statements: Statement[] = [];
    const env = this.t.envSecrets;
    for (const r of await this.db.select().from(env).where(eq(env.keyId, previous.keyId))) {
      const ref = { profile: r.profile, name: r.name };
      const aad = secretAad(r.notebookId, ref);
      const plain = previous.open(r.value, aad);
      if (plain === undefined) {
        throw new Error(`key rotation, step "re-seal env secret ${refLabel(ref)} of notebook ${r.notebookId}": it doesn't open with HUB_SECRET_KEY_PREVIOUS. Nothing was changed.`);
      }
      statements.push({
        sql: "UPDATE env_secrets SET key_id = ?, value = ? WHERE notebook_id = ? AND profile = ? AND name = ?",
        params: [this.cipher.keyId, this.cipher.seal(plain, aad), r.notebookId, r.profile, r.name],
      });
    }
    const shared = this.t.workspaceEnv;
    for (const r of await this.db.select().from(shared).where(eq(shared.keyId, previous.keyId))) {
      const aad = sharedAad(r.workspaceId, r.name);
      const plain = previous.open(r.value, aad);
      if (plain === undefined) {
        throw new Error(`key rotation, step "re-seal workspace variable ${r.name} of workspace ${r.workspaceId}": it doesn't open with HUB_SECRET_KEY_PREVIOUS. Nothing was changed.`);
      }
      statements.push({
        sql: "UPDATE workspace_env SET key_id = ?, value = ? WHERE workspace_id = ? AND name = ?",
        params: [this.cipher.keyId, this.cipher.seal(plain, aad), r.workspaceId, r.name],
      });
    }
    // US-H7.5: the git sources' tokens and deploy keys; US-H11.2/AC7: those of the spec repositories.
    const resealGit = (ownerId: string, label: string, r: { token: string | null; privateKey: string | null; webhookSecret: string | null }) => {
      const reseal = (kind: SourceSecret, sealed: string | null): string | null => {
        if (!sealed) return null;
        const plain = previous.open(sealed, sourceAad(ownerId, kind));
        if (plain === undefined) {
          throw new Error(`key rotation, step "re-seal the git ${kind} of ${label}": it doesn't open with HUB_SECRET_KEY_PREVIOUS. Nothing was changed.`);
        }
        return this.cipher.seal(plain, sourceAad(ownerId, kind));
      };
      return [this.cipher.keyId, reseal("token", r.token), reseal("ssh", r.privateKey), reseal("webhook", r.webhookSecret)];
    };
    const git = this.t.docsSources;
    for (const r of await this.db.select().from(git).where(eq(git.keyId, previous.keyId))) {
      statements.push({
        sql: "UPDATE docs_sources SET key_id = ?, token = ?, private_key = ?, webhook_secret = ? WHERE id = ?",
        params: [...resealGit(r.sealId, `workspace ${r.workspaceId}`, r), r.id],
      });
    }
    const specs = this.t.specRepos;
    for (const r of await this.db.select().from(specs).where(eq(specs.keyId, previous.keyId))) {
      statements.push({
        sql: "UPDATE spec_repos SET key_id = ?, token = ?, private_key = ?, webhook_secret = ? WHERE id = ?",
        params: [...resealGit(r.id, `spec repository ${r.id}`, r), r.id],
      });
    }
    // US-H11.7/AC7: the members' forge tokens.
    const forge = this.t.forgeAccounts;
    for (const r of await this.db.select().from(forge).where(eq(forge.keyId, previous.keyId))) {
      const reseal = (what: ForgeSecret, sealed: string | null): string | null => {
        if (!sealed) return null;
        const aad = forgeAad(r.userId, r.forge, what);
        const plain = previous.open(sealed, aad);
        if (plain === undefined) {
          throw new Error(`key rotation, step "re-seal the ${r.forge} ${what} token of user ${r.userId}": it doesn't open with HUB_SECRET_KEY_PREVIOUS. Nothing was changed.`);
        }
        return this.cipher.seal(plain, aad);
      };
      statements.push({
        sql: "UPDATE forge_accounts SET key_id = ?, access_token = ?, refresh_token = ? WHERE user_id = ? AND forge = ?",
        params: [this.cipher.keyId, reseal("access", r.accessToken), reseal("refresh", r.refreshToken), r.userId, r.forge],
      });
    }
    const resealed = statements.length;
    statements.push({ sql: "DELETE FROM secret_keys WHERE id = ?", params: [previous.keyId] });
    if (!keys.some((k) => k.id === this.cipher.keyId)) {
      statements.push({
        sql: "INSERT INTO secret_keys (id, check_value, created_at) VALUES (?, ?, ?)",
        params: [this.cipher.keyId, this.cipher.seal(KEY_CHECK, KEY_CHECK_AAD), now()],
      });
    }
    try {
      await this.database.batch(statements);
    } catch (e) {
      throw new Error(`key rotation, step "write the re-sealed secrets": ${e instanceof Error ? e.message : String(e)}. Nothing was changed.`);
    }
    return { resealed };
  }

  /** AC1: each value sealed with its own nonce; a value already stored for the same place is replaced. */
  async put(notebookId: string, values: SecretValue[], user?: string): Promise<void> {
    const t = this.t.envSecrets;
    for (const v of values) {
      const where = and(eq(t.notebookId, notebookId), eq(t.profile, v.profile), eq(t.name, v.name));
      const set = { keyId: this.cipher.keyId, value: this.cipher.seal(v.value, secretAad(notebookId, v)), updatedBy: user ?? null, updatedAt: now() };
      const [row] = await this.db.select({ name: t.name }).from(t).where(where);
      if (row) await this.db.update(t).set(set).where(where);
      else await this.db.insert(t).values({ notebookId, profile: v.profile, name: v.name, ...set });
    }
  }

  /** The places that hold a value (AC4: names only). */
  async refs(notebookId: string): Promise<SecretRef[]> {
    const t = this.t.envSecrets;
    return await this.db.select({ profile: t.profile, name: t.name }).from(t).where(eq(t.notebookId, notebookId));
  }

  /** AC5: the plain value, undefined when none is stored. A value that doesn't open with this key is an error, never garbage (AC6). */
  async reveal(notebookId: string, ref: SecretRef): Promise<string | undefined> {
    const t = this.t.envSecrets;
    const [row] = await this.db.select().from(t)
      .where(and(eq(t.notebookId, notebookId), eq(t.profile, ref.profile), eq(t.name, ref.name)));
    if (!row) return undefined;
    const value = row.keyId === this.cipher.keyId ? this.cipher.open(row.value, secretAad(notebookId, ref)) : undefined;
    if (value === undefined) throw new HubError(500, `secret ${refLabel(ref)} can't be decrypted with HUB_SECRET_KEY`);
    return value;
  }

  /** US-H3.5/AC2 (API-SECRET-DELETE): removes one stored value; false when there was none. */
  async remove(notebookId: string, ref: SecretRef): Promise<boolean> {
    const t = this.t.envSecrets;
    const where = and(eq(t.notebookId, notebookId), eq(t.profile, ref.profile), eq(t.name, ref.name));
    const [row] = await this.db.select({ name: t.name }).from(t).where(where);
    if (!row) return false;
    await this.db.delete(t).where(where);
    return true;
  }

  // Git sources (US-H7.5)

  /** AC3: a git source's token or deploy key, sealed under the key and bound to its owner (sourceAad) and kind. */
  sealSource(ownerId: string, kind: SourceSecret, plain: string): string {
    return this.cipher.seal(plain, sourceAad(ownerId, kind));
  }

  /** The plain token or key; an error, never garbage, when it doesn't open with this key. */
  openSource(ownerId: string, kind: SourceSecret, sealed: string, keyId: string | null): string {
    const plain = keyId === this.cipher.keyId ? this.cipher.open(sealed, sourceAad(ownerId, kind)) : undefined;
    const label = kind === "ssh" ? "deploy key" : kind === "webhook" ? "webhook secret" : "token";
    if (plain === undefined) throw new HubError(500, `the git ${label} can't be decrypted with HUB_SECRET_KEY`);
    return plain;
  }

  // Forge accounts (US-H11.7)

  sealForge(userId: string, forge: string, what: ForgeSecret, plain: string): string {
    return this.cipher.seal(plain, forgeAad(userId, forge, what));
  }

  /** The plain token; an error, never garbage, when it doesn't open with this key. */
  openForge(userId: string, forge: string, what: ForgeSecret, sealed: string, keyId: string | null): string {
    const plain = keyId === this.cipher.keyId ? this.cipher.open(sealed, forgeAad(userId, forge, what)) : undefined;
    if (plain === undefined) throw new HubError(500, `the ${forge} token can't be decrypted with HUB_SECRET_KEY`);
    return plain;
  }

  // Workspace variables (US-H3.6)

  /** AC1 (API-WSENV-SET): a secret value sealed under the key, bound to the workspace and name; a plain one as it is. */
  async putShared(workspaceId: string, name: string, value: string, secret: boolean, user?: string): Promise<void> {
    const t = this.t.workspaceEnv;
    const where = and(eq(t.workspaceId, workspaceId), eq(t.name, name));
    const sealed = secret && value !== "";
    const set = {
      secret: secret ? "1" : "0",
      value: sealed ? this.cipher.seal(value, sharedAad(workspaceId, name)) : value,
      keyId: sealed ? this.cipher.keyId : null,
      updatedBy: user ?? null,
      updatedAt: now(),
    };
    const [row] = await this.db.select({ name: t.name }).from(t).where(where);
    if (row) await this.db.update(t).set(set).where(where);
    else await this.db.insert(t).values({ workspaceId, name, ...set });
  }

  /** AC1 (API-WSENV-LIST): names, kind and whether each is set; a plain variable's value, never a secret's. */
  async listShared(workspaceId: string): Promise<SharedVar[]> {
    const t = this.t.workspaceEnv;
    const rows = await this.db.select().from(t).where(eq(t.workspaceId, workspaceId)).orderBy(t.name);
    return rows.map((r) => (r.secret === "1"
      ? { name: r.name, secret: true, set: r.value !== "" }
      : { name: r.name, secret: false, set: r.value !== "", value: r.value }));
  }

  /** AC2 (API-WSENV-DELETE): false when there was no such variable. */
  async removeShared(workspaceId: string, name: string): Promise<boolean> {
    const t = this.t.workspaceEnv;
    const where = and(eq(t.workspaceId, workspaceId), eq(t.name, name));
    const [row] = await this.db.select({ name: t.name }).from(t).where(where);
    if (!row) return false;
    await this.db.delete(t).where(where);
    return true;
  }

  /** AC3, AC4: the workspace's variables for a run, secret values opened; `secrets`: the values to mask in its result. */
  async sharedScope(workspaceId: string): Promise<{ env: Record<string, string>; secrets: string[] }> {
    const env: Record<string, string> = {};
    const secrets: string[] = [];
    for (const r of await this.db.select().from(this.t.workspaceEnv).where(eq(this.t.workspaceEnv.workspaceId, workspaceId))) {
      if (r.secret !== "1" || r.value === "") {
        env[r.name] = r.value;
        continue;
      }
      const value = r.keyId === this.cipher.keyId ? this.cipher.open(r.value, sharedAad(workspaceId, r.name)) : undefined;
      if (value === undefined) throw new HubError(500, `workspace variable ${r.name} can't be decrypted with HUB_SECRET_KEY`);
      env[r.name] = value;
      if (value) secrets.push(value);
    }
    return { env, secrets };
  }

  // Reveal history (US-H3.8)

  /** AC1: one row per API-SECRET-REVEAL: who, when and which variable; never the value. */
  async recordReveal(r: { workspaceId: string; userId: string; collection: string; env: string; profile: string; name: string }): Promise<void> {
    await this.db.insert(this.t.secretReveals).values({ id: randomUUID(), ...r, at: now() });
  }

  /** AC2 (API-SECRET-HISTORY): the workspace's reveals, newest first, filtered by variable and by the user's email. */
  async revealHistory(workspaceId: string, filter: { variable?: string; user?: string } = {}): Promise<RevealRow[]> {
    const s = this.t.secretReveals;
    const u = this.t.users;
    const where = [eq(s.workspaceId, workspaceId)];
    if (filter.variable) where.push(eq(s.name, filter.variable));
    if (filter.user) where.push(eq(u.email, filter.user.trim().toLowerCase()));
    const rows = await this.db
      .select({ at: s.at, email: u.email, userName: u.name, collection: s.collection, env: s.env, profile: s.profile, name: s.name })
      .from(s).leftJoin(u, eq(u.id, s.userId))
      .where(and(...where))
      .orderBy(desc(s.at))
      .limit(REVEAL_LIMIT);
    return rows.map((r) => ({
      at: r.at,
      user: r.email ? { email: r.email, name: r.userName ?? "" } : null,
      collection: r.collection,
      env: r.env,
      ...(r.profile ? { profile: r.profile } : {}),
      variable: r.name,
    }));
  }

  /** AC3: drops the rows older than REVEAL_DAYS before `at` (the daily job). */
  async forgetReveals(at = Date.now()): Promise<void> {
    const cutoff = new Date(at - REVEAL_DAYS * DAY_MS).toISOString();
    await this.db.delete(this.t.secretReveals).where(lt(this.t.secretReveals.at, cutoff));
  }
}
