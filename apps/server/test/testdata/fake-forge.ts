// US-H11.7 — a fake GitHub Enterprise and a fake self-managed GitLab (under a path of its host): HTTPS servers, with a
// self-signed certificate the hub is told to trust, that answer the OAuth token endpoint and the API's /user. Their consent
// page is `consent`, called in place of the browser's visit. Browser keeps a member's cookies as a real one does.
// US-H11.8: `more` answers what else a test needs of them (fake-repo.ts: a repository with its pull requests).
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { InjectOptions, LightMyRequestResponse } from "fastify";
import type { ForgeKind } from "../../src/forge";
import type { Send } from "../hub";

export const KINDS: ForgeKind[] = ["github", "gitlab"];
export const LABEL: Record<ForgeKind, string> = { github: "GitHub", gitlab: "GitLab" };
/** HUB_PUBLIC_URL of the hubs that use the fake forges. */
export const PUBLIC_URL = "https://hub.example.test";
export const CLIENT_SECRET = "client-secret-0123456789";

export interface Account { id: number; login: string; name: string | null; avatarUrl: string }
export const OCTO: Account = { id: 7, login: "octo", name: "Octo Cat", avatarUrl: "https://img.example.test/octo.png" };

const PATHS: Record<ForgeKind, { authorize: string; token: string; user: string; scope: string }> = {
  github: { authorize: "/login/oauth/authorize", token: "/login/oauth/access_token", user: "/api/v3/user", scope: "repo" },
  gitlab: { authorize: "/oauth/authorize", token: "/oauth/token", user: "/api/v4/user", scope: "api" },
};

export class FakeForge {
  /** Its address, as in HUB_GITHUB_URL and HUB_GITLAB_URL. */
  url = "";
  /** Who agrees on the consent page. */
  account = OCTO;
  /** expires_in of the tokens a code is traded for. */
  expiresIn = 7200;
  /** Whether a refresh token comes with them. */
  refreshable = true;
  /** Every request answers 503. */
  down = false;
  /** The requests that trade a code, and those that refresh a token, refused ones included. */
  exchanges = 0;
  refreshes = 0;
  /** US-H11.8: tried before the 404; false: not its path either. */
  more?: (req: IncomingMessage, res: ServerResponse, body: string) => Promise<boolean>;
  private issued = 0;
  private readonly access = new Map<string, Account>();
  private readonly refresh = new Map<string, Account>();
  private readonly codes = new Map<string, { challenge: string; redirect: string; account: Account }>();

  constructor(readonly kind: ForgeKind) {}

  get clientId(): string {
    return `${this.kind}-client`;
  }

  /** The settings and counters of a new test; the tokens stay. */
  reset(): void {
    Object.assign(this, { account: OCTO, expiresIn: 7200, refreshable: true, down: false, exchanges: 0, refreshes: 0 });
  }

  /** US-H11.8: whose access token a request has. */
  sender(req: IncomingMessage): Account | undefined {
    return this.access.get(String(req.headers.authorization).replace("Bearer ", ""));
  }

  /** The access tokens stop working; the refresh tokens still do. */
  revokeAccess(): void {
    this.access.clear();
  }

  revokeAll(): void {
    this.access.clear();
    this.refresh.clear();
  }

  /** The consent page the hub sent the browser to: the address on the hub it sends the browser back to. */
  consent(location: string, answer: "agree" | "deny" = "agree"): string {
    const url = new URL(location);
    const q = url.searchParams;
    const want = {
      page: `${this.url}${PATHS[this.kind].authorize}`, client_id: this.clientId, response_type: "code", scope: PATHS[this.kind].scope,
      redirect_uri: `${PUBLIC_URL}/api/forge/${this.kind}/callback`, code_challenge_method: "S256",
    };
    const got = {
      page: `${url.origin}${url.pathname}`, client_id: q.get("client_id"), response_type: q.get("response_type"), scope: q.get("scope"),
      redirect_uri: q.get("redirect_uri"), code_challenge_method: q.get("code_challenge_method"),
    };
    if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`the consent page got ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
    const back = new URL(want.redirect_uri);
    if (answer === "deny") back.searchParams.set("error", "access_denied");
    else {
      const code = `code-${++this.issued}`;
      this.codes.set(code, { challenge: q.get("code_challenge") ?? "", redirect: want.redirect_uri, account: this.account });
      back.searchParams.set("code", code);
    }
    back.searchParams.set("state", q.get("state") ?? "");
    return `${back.pathname}${back.search}`;
  }

  async answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let body = "";
    for await (const chunk of req) body += String(chunk);
    const json = (status: number, value: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(value));
    };
    const at = `https://${req.headers.host}${(req.url ?? "/").split("?")[0]}`;
    if (this.down) return json(503, { message: "down" });
    if (req.method === "POST" && at === `${this.url}${PATHS[this.kind].token}`) {
      const out = this.token(new URLSearchParams(body));
      if (this.kind === "gitlab") return json("error" in out ? 400 : 200, out);
      // GitHub refuses with a 200 too, and answers as a form unless it is asked for JSON.
      if (String(req.headers.accept).includes("json")) return json(200, out);
      res.writeHead(200, { "content-type": "application/x-www-form-urlencoded" });
      res.end(new URLSearchParams(Object.entries(out).map(([k, v]): [string, string] => [k, String(v)])).toString());
      return;
    }
    if (req.method === "GET" && at === `${this.url}${PATHS[this.kind].user}`) {
      const who = this.sender(req);
      if (!who) return json(401, { message: "Bad credentials" });
      return json(200, { id: who.id, [this.kind === "github" ? "login" : "username"]: who.login, name: who.name, avatar_url: who.avatarUrl });
    }
    if (await this.more?.(req, res, body)) return;
    json(404, { message: "Not Found" });
  }

  private token(form: URLSearchParams): Record<string, unknown> {
    const grant = form.get("grant_type");
    const refreshing = grant === "refresh_token";
    if (refreshing) this.refreshes++;
    else this.exchanges++;
    if (form.get("client_id") !== this.clientId || form.get("client_secret") !== CLIENT_SECRET) return { error: "invalid_client" };
    let account: Account | undefined;
    if (refreshing) {
      // Works once, like GitLab's.
      const old = form.get("refresh_token") ?? "";
      account = this.refresh.get(old);
      this.refresh.delete(old);
    } else {
      const code = this.codes.get(form.get("code") ?? "");
      this.codes.delete(form.get("code") ?? "");
      const challenge = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
      if (code && code.challenge === challenge && code.redirect === form.get("redirect_uri")) account = code.account;
    }
    // The answer repeats what it was sent, as a careless forge would.
    if (!account) return { error: "invalid_grant", error_description: `refused ${form.toString()}` };
    const n = ++this.issued;
    this.access.set(`access-secret-${n}`, account);
    if (this.refreshable) this.refresh.set(`refresh-secret-${n}`, account);
    return {
      token_type: "bearer", access_token: `access-secret-${n}`, scope: PATHS[this.kind].scope, expires_in: refreshing ? 7200 : this.expiresIn,
      ...(this.refreshable ? { refresh_token: `refresh-secret-${n}` } : {}),
    };
  }
}

/** What no answer, log line or table row may hold. */
export const SECRETS = ["access-secret", "refresh-secret", CLIENT_SECRET];

export interface FakeForges {
  github: FakeForge;
  gitlab: FakeForge;
  caFile: string;
  /** The OAuth clients, as the hub's options. */
  clients: { githubClientId: string; githubClientSecret: string; gitlabClientId: string; gitlabClientSecret: string };
  /** The options of a hub that uses both forges. */
  options: FakeForges["clients"] & { publicUrl: string; githubUrl: string; gitlabUrl: string; git: { allowPrivate: boolean; caFile: string; pullInterval: number } };
  close(): Promise<void>;
}

export async function startForges(): Promise<FakeForges> {
  const root = await mkdtemp(join(tmpdir(), "beepost-hub-forges-"));
  const key = join(root, "tls.key");
  const caFile = join(root, "tls.crt");
  await promisify(execFile)("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1",
    "-keyout", key, "-out", caFile, "-days", "1",
  ]);
  const tls = { key: await readFile(key), cert: await readFile(caFile) };
  const github = new FakeForge("github");
  const gitlab = new FakeForge("gitlab");
  const servers: Server[] = [];
  for (const forge of [github, gitlab]) {
    const server = createServer(tls, (req, res) => void forge.answer(req, res));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    servers.push(server);
    forge.url = `https://127.0.0.1:${(server.address() as AddressInfo).port}${forge.kind === "gitlab" ? "/gitlab" : ""}`;
  }
  const clients = {
    githubClientId: github.clientId, githubClientSecret: CLIENT_SECRET, gitlabClientId: gitlab.clientId, gitlabClientSecret: CLIENT_SECRET,
  };
  return {
    github, gitlab, caFile, clients,
    options: { ...clients, publicUrl: PUBLIC_URL, githubUrl: github.url, gitlabUrl: gitlab.url, git: { allowPrivate: true, caFile, pullInterval: 0 } },
    async close() {
      for (const server of servers) await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(root, { recursive: true, force: true });
    },
  };
}

/** Where a redirect takes the browser; throws unless it stays on the hub. */
export function landed(res: LightMyRequestResponse): URL {
  if (![302, 303].includes(res.statusCode)) throw new Error(`no redirect: ${res.statusCode} ${res.body}`);
  const url = new URL(String(res.headers.location), PUBLIC_URL);
  if (url.origin !== PUBLIC_URL) throw new Error(`the hub sent the browser to ${url.href}`);
  return url;
}

/** One browser on the hub: it keeps the cookies it is given and sends the session's CSRF token. */
export class Browser {
  private readonly jar = new Map<string, string>();
  private csrf = "";

  constructor(private readonly raw: Send) {}

  async send(opts: InjectOptions): Promise<LightMyRequestResponse> {
    const cookie = [...this.jar].map(([name, value]) => `${name}=${value}`).join("; ");
    const res = await this.raw({ ...opts, headers: { ...(cookie ? { cookie } : {}), "x-csrf-token": this.csrf } });
    for (const line of [res.headers["set-cookie"] ?? []].flat()) {
      const pair = line.split(";")[0]!;
      const name = pair.slice(0, pair.indexOf("=")).trim();
      const value = pair.slice(pair.indexOf("=") + 1).trim();
      if (!value || /max-age=0/i.test(line)) this.jar.delete(name);
      else this.jar.set(name, value);
    }
    return res;
  }

  get(url: string): Promise<LightMyRequestResponse> {
    return this.send({ method: "GET", url });
  }

  async signIn(email: string, password: string): Promise<void> {
    const res = await this.send({ method: "POST", url: "/api/auth/login", payload: { email, password } });
    if (res.statusCode !== 200) throw new Error(`login ${email}: ${res.statusCode} ${res.body}`);
    this.csrf = res.json().csrfToken;
  }

  /** API-FORGE-CONNECT: the forge's consent page the hub sends the browser to. */
  async start(forge: FakeForge, next?: string): Promise<string> {
    const res = await this.get(`/api/forge/${forge.kind}/connect${next === undefined ? "" : `?next=${encodeURIComponent(next)}`}`);
    if (![302, 303].includes(res.statusCode)) throw new Error(`connect ${forge.kind}: ${res.statusCode} ${res.body}`);
    return String(res.headers.location);
  }

  /** The whole way through the forge: the page of the hub it ends on. */
  async connect(forge: FakeForge, next?: string): Promise<URL> {
    return landed(await this.get(forge.consent(await this.start(forge, next))));
  }
}
