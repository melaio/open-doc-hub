// US-H11.7: the members' GitHub and GitLab accounts (SCR-ACCOUNT-FORGES), connected with OAuth, one per member and forge.
// Their tokens are sealed by SecretService. A sign-in on its way through the forge is kept in memory, under the hub session
// that started it (AC6): after a restart the member starts again.
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { Principal } from "../auth/service";
import { randomToken, sameText } from "../auth/secrets";
import type { Database, Tables } from "../db";
import type { SecretService } from "../secrets/service";
import { HubError } from "../storage/errors";
import { Locks } from "../storage/files";
import { FORGE_KINDS, TokenRejected, type ForgeKind, type Forges, type ForgeTokens } from "./index";

/** SCR-ACCOUNT-FORGES */
const SCREEN = "/account/forges";
const FLOW_MS = 10 * 60 * 1000;
/** A token is refreshed this long before it expires. */
const MARGIN_MS = 30 * 1000;
const MAX_NEXT = 2048;

type Row = Tables["forgeAccounts"]["$inferSelect"];
interface Flow { state: string; verifier: string; next: string; expires: number }

/** disconnected: why the forge no longer takes the account's token; null while it does. */
export interface AccountView { login: string; name: string; avatarUrl: string; disconnected: string | null }
export interface ForgeList {
  forges: { kind: ForgeKind; host: string; account: AccountView | null }[];
  /** The variables to set, for an org admin when no forge is configured. */
  missing: { kind: ForgeKind; vars: string[] }[];
}

const viewOf = (r: Pick<Row, "login" | "name" | "avatarUrl" | "disconnected">): AccountView =>
  ({ login: r.login, name: r.name, avatarUrl: r.avatarUrl, disconnected: r.disconnected });

function kindOf(value: string): ForgeKind {
  const kind = FORGE_KINDS.find((k) => k === value);
  if (!kind) throw new HubError(404, `no forge ${value}`);
  return kind;
}

/** AC6: a page of the hub, read as a browser reads it; the screen instead of anything else. */
function safeNext(next: unknown): string {
  const hub = "http://hub.invalid";
  if (typeof next !== "string" || next.length > MAX_NEXT || !next.startsWith("/") || !URL.canParse(next, hub)) return SCREEN;
  const url = new URL(next, hub);
  // A path that starts with // (from "/.//host") is an address of another host.
  if (url.origin !== hub || url.pathname.startsWith("//") || url.pathname.startsWith("/api/")) return SCREEN;
  return `${url.pathname}${url.search}${url.hash}`;
}

export class ForgeAccounts {
  /** By hub session and forge. */
  private readonly flows = new Map<string, Flow>();
  /** By member and forge: a GitLab refresh token works once, so two refreshes at a time would lose the account. */
  private readonly locks = new Locks();

  constructor(
    private readonly database: Database, private readonly secrets: SecretService, private readonly forges: Forges,
    private readonly publicUrl: string, private readonly warn: (message: string) => void,
  ) {}

  private get db() { return this.database.db; }
  private get t() { return this.database.t.forgeAccounts; }

  /** AC1, AC4: the configured forges with the member's account, which each forge is asked about. */
  async list(p: Principal): Promise<ForgeList> {
    const kinds = FORGE_KINDS.filter((kind) => !this.forges.missing(kind).length);
    return {
      forges: await Promise.all(kinds.map(async (kind) => ({ kind, host: this.forges.host(kind), account: await this.account(p.user.id, kind) }))),
      missing: kinds.length || !p.user.admin ? [] : FORGE_KINDS.map((kind) => ({ kind, vars: this.forges.missing(kind) })),
    };
  }

  /** The forge's consent page, which comes back to `finish` with a state only this hub session can use. */
  start(p: Principal, forge: string, next: unknown): string {
    const kind = this.configured(forge);
    for (const [key, flow] of this.flows) if (flow.expires < Date.now()) this.flows.delete(key);
    const flow: Flow = { state: randomToken(), verifier: randomToken(), next: safeNext(next), expires: Date.now() + FLOW_MS };
    this.flows.set(this.flowKey(p, kind), flow);
    const challenge = createHash("sha256").update(flow.verifier).digest("base64url");
    return this.forges.authorizeUrl(kind, this.callback(kind), flow.state, challenge);
  }

  /** AC2, AC6: connects the account the forge sent the member back with; the page of the hub to go to. */
  async finish(p: Principal, forge: string, q: Record<string, unknown>): Promise<string> {
    const kind = this.configured(forge);
    const key = this.flowKey(p, kind);
    const flow = this.flows.get(key);
    const failed = (error: "denied" | "failed" | "state", next?: string) =>
      `${SCREEN}?${new URLSearchParams({ error, forge: kind, ...(next ? { next } : {}) }).toString()}`;
    if (!flow || flow.expires < Date.now() || typeof q.state !== "string" || !sameText(q.state, flow.state)) return failed("state");
    this.flows.delete(key);
    if (q.error === "access_denied") return failed("denied", flow.next);
    if (typeof q.code !== "string") return failed("failed", flow.next);
    try {
      const tokens = await this.forges.exchange(kind, q.code, flow.verifier, this.callback(kind));
      const profile = await this.forges.profile(kind, tokens.access);
      await this.locks.run(`${p.user.id}:${kind}`, () => this.save(p.user.id, kind, profile, tokens));
    } catch (e) {
      if (!(e instanceof HubError)) throw e;
      this.warn(`connecting a ${kind} account failed: ${e.message}`);
      return failed("failed", flow.next);
    }
    return flow.next;
  }

  /** AC5: deletes the account with its tokens. */
  async disconnect(userId: string, forge: string): Promise<void> {
    const kind = kindOf(forge);
    await this.locks.run(`${userId}:${kind}`, async () => {
      if (!(await this.row(userId, kind))) throw new HubError(404, `no ${kind} account is connected`);
      await this.db.delete(this.t).where(this.at(userId, kind));
    });
  }

  /**
   * Calls `use` with the member's token. One the forge rejects is refreshed and `use` runs once more; when that doesn't help
   * either, the account is disconnected and TokenRejected says why (AC4).
   */
  async withToken<T>(userId: string, kind: ForgeKind, use: (token: string) => Promise<T>): Promise<T> {
    const first = await this.token(userId, kind);
    try {
      return await use(first);
    } catch (e) {
      if (!(e instanceof TokenRejected)) throw e;
    }
    const second = await this.token(userId, kind, first);
    try {
      return await use(second);
    } catch (e) {
      if (e instanceof TokenRejected) {
        await this.locks.run(`${userId}:${kind}`, async () => {
          // Not when the member connected again meanwhile.
          const row = await this.row(userId, kind);
          if (row?.accessToken && this.open(row, "access", row.accessToken) === second) await this.drop(userId, kind, e.message);
        });
      }
      throw e;
    }
  }

  private async account(userId: string, kind: ForgeKind): Promise<AccountView | null> {
    const row = await this.row(userId, kind);
    if (!row || row.disconnected) return row ? viewOf(row) : null;
    try {
      const profile = await this.withToken(userId, kind, (token) => this.forges.profile(kind, token));
      if (profile.login !== row.login || profile.name !== row.name || profile.avatarUrl !== row.avatarUrl) {
        await this.db.update(this.t).set(profile).where(this.at(userId, kind));
      }
      return { ...profile, disconnected: null };
    } catch (e) {
      if (e instanceof TokenRejected) {
        const now = await this.row(userId, kind);
        return now ? viewOf(now) : null;
      }
      // A forge that is down (502) or whose name doesn't resolve (400) for now disconnects nobody.
      if (e instanceof HubError && (e.status === 502 || e.status === 400)) return viewOf(row);
      throw e;
    }
  }

  /** An access token other than `rejected`, refreshed when it has to be. */
  private async token(userId: string, kind: ForgeKind, rejected?: string): Promise<string> {
    const current = async (): Promise<{ row: Row; access?: string }> => {
      const row = await this.row(userId, kind);
      if (!row) throw new HubError(409, `no ${kind} account is connected`);
      if (row.disconnected || !row.accessToken) throw new TokenRejected(kind);
      const access = this.open(row, "access", row.accessToken);
      const fresh = !row.expiresAt || Date.parse(row.expiresAt) - Date.now() > MARGIN_MS;
      return { row, ...(fresh && access !== rejected ? { access } : {}) };
    };
    const { access } = await current();
    if (access) return access;
    return this.locks.run(`${userId}:${kind}`, async () => {
      // Another request may have refreshed it while this one waited.
      const { row, access: renewed } = await current();
      if (renewed) return renewed;
      try {
        if (!row.refreshToken) throw new TokenRejected(kind);
        const tokens = await this.forges.refresh(kind, this.open(row, "refresh", row.refreshToken));
        // An UPDATE, so an account deleted meanwhile (offboarding) doesn't come back.
        await this.db.update(this.t).set({
          ...this.seal(userId, kind, tokens), ...(tokens.refresh ? {} : { refreshToken: row.refreshToken }),
        }).where(this.at(userId, kind));
        return tokens.access;
      } catch (e) {
        if (e instanceof TokenRejected) await this.drop(userId, kind, e.message);
        throw e;
      }
    });
  }

  /** AC4: the account stays, with the reason; its tokens are of no more use. */
  private async drop(userId: string, kind: ForgeKind, reason: string): Promise<void> {
    await this.db.update(this.t).set({ disconnected: reason, accessToken: null, refreshToken: null, expiresAt: null, keyId: null }).where(this.at(userId, kind));
  }

  /** Replaces the member's account; nothing is stored for a user who was disabled or offboarded meanwhile. */
  private async save(userId: string, kind: ForgeKind, profile: Omit<AccountView, "disconnected">, tokens: ForgeTokens): Promise<void> {
    const s = this.seal(userId, kind, tokens);
    await this.database.batch([
      { sql: "DELETE FROM forge_accounts WHERE user_id = ? AND forge = ?", params: [userId, kind] },
      {
        sql: "INSERT INTO forge_accounts (user_id, forge, login, name, avatar_url, access_token, refresh_token, expires_at, key_id, connected_at) " +
          "SELECT id, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM users WHERE id = ? AND disabled_at IS NULL",
        params: [kind, profile.login, profile.name, profile.avatarUrl, s.accessToken, s.refreshToken, s.expiresAt, s.keyId, new Date().toISOString(), userId],
      },
    ]);
  }

  private seal(userId: string, kind: ForgeKind, tokens: ForgeTokens) {
    return {
      accessToken: this.secrets.sealForge(userId, kind, "access", tokens.access),
      refreshToken: tokens.refresh ? this.secrets.sealForge(userId, kind, "refresh", tokens.refresh) : null,
      expiresAt: tokens.expiresAt,
      keyId: this.secrets.cipher.keyId,
    };
  }

  private open(row: Row, what: "access" | "refresh", sealed: string): string {
    return this.secrets.openForge(row.userId, row.forge, what, sealed, row.keyId);
  }

  private configured(forge: string): ForgeKind {
    const kind = kindOf(forge);
    if (this.forges.missing(kind).length) throw new HubError(404, `${kind} is not configured on this hub`);
    return kind;
  }

  private flowKey(p: Principal, kind: ForgeKind): string {
    if (!p.session) throw new HubError(403, "sign in with a session to connect an account");
    return `${p.session.id}:${kind}`;
  }

  private callback(kind: ForgeKind): string {
    return `${this.publicUrl.replace(/\/+$/, "")}/api/forge/${kind}/callback`;
  }

  private at(userId: string, kind: ForgeKind) {
    return and(eq(this.t.userId, userId), eq(this.t.forge, kind));
  }

  private async row(userId: string, kind: ForgeKind): Promise<Row | undefined> {
    const [row] = await this.db.select().from(this.t).where(this.at(userId, kind));
    return row;
  }
}
