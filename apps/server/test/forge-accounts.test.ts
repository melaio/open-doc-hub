// US-H11.7 — a member's GitHub and GitLab accounts through the hub's HTTP API, against a fake GitHub Enterprise and a fake
// self-managed GitLab (testdata/fake-forge.ts). AC1, AC4: API-FORGE-LIST; AC2, AC3, AC6: API-FORGE-CONNECT and
// API-FORGE-CALLBACK; AC5: API-FORGE-DISCONNECT (offboarding: user-admin.test.ts). AC7: key-rotation.test.ts. Who may call
// each: roles.test.ts.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { configFromEnv } from "../src/config";
import type { ForgeKind } from "../src/forge";
import { addUser, startHub, type Hub, type StartOptions } from "./hub";
import { Browser, KINDS, LABEL, landed, OCTO, PUBLIC_URL, SECRETS, startForges, type FakeForges } from "./testdata/fake-forge";

/** API-FORGE-LIST's answer. disconnected: why the forge no longer takes the account's token. */
interface Connected { login: string; name: string; avatarUrl: string; disconnected: string | null }
interface ForgeList {
  forges: { kind: ForgeKind; host: string; account: Connected | null }[];
  missing: { kind: ForgeKind; vars: string[] }[];
}

const SCREEN = "/account/forges";
const OCTO_SHOWN: Connected = { login: "octo", name: "Octo Cat", avatarUrl: OCTO.avatarUrl, disconnected: null };
const GITHUB_VARS = { kind: "github", vars: ["HUB_GITHUB_CLIENT_ID", "HUB_GITHUB_CLIENT_SECRET"] };
const GITLAB_VARS = { kind: "gitlab", vars: ["HUB_GITLAB_CLIENT_ID", "HUB_GITLAB_CLIENT_SECRET"] };

let forges: FakeForges;
let hub: Hub;
const lines: string[] = [];
let n = 0;

/** A new member's browser, signed in. */
async function member(): Promise<{ browser: Browser; email: string; password: string }> {
  const user = await addUser(hub, `member${++n}@hub.test`);
  const browser = new Browser(hub.raw);
  await browser.signIn(user.email, user.password);
  return { browser, ...user };
}

async function listed(browser: Browser): Promise<ForgeList> {
  const res = await browser.get("/api/forge");
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
}
const accountOf = async (browser: Browser, kind: ForgeKind) => (await listed(browser)).forges.find((f) => f.kind === kind)?.account;
const rows = () => hub.app.store.database.query("SELECT * FROM forge_accounts");

/** Another hub on the same data, with other options. */
async function other(options: StartOptions, use: (h: Hub) => Promise<void>): Promise<void> {
  const h = await startHub(hub.dataDir, { keepDatabase: true, publicUrl: PUBLIC_URL, ...options });
  try {
    await use(h);
  } finally {
    // Not h.close(), which deletes the data folder.
    await h.app.close();
  }
}

/** Lands on the screen, which says why nothing was connected. */
function refused(url: URL, error: string): void {
  expect(url.pathname).toBe(SCREEN);
  expect(url.searchParams.get("error")).toBe(error);
}

beforeAll(async () => {
  forges = await startForges();
  hub = await startHub(undefined, { ...forges.options, logger: { level: "info", stream: { write: (line: string) => void lines.push(line) } } });
}, 60_000);
beforeEach(() => {
  for (const kind of KINDS) forges[kind].reset();
});
afterAll(async () => {
  await hub?.close();
  await forges?.close();
});

describe("US-H11.7/AC1 API-FORGE-LIST: the forges to connect", () => {
  it("offers both forges, at their addresses, when both OAuth clients are configured", async () => {
    const { browser } = await member();
    const res = await browser.get("/api/forge");
    expect(res.headers["x-api-id"]).toBe("API-FORGE-LIST");
    expect(await listed(browser)).toEqual({
      forges: KINDS.map((kind) => ({ kind, host: new URL(forges[kind].url).host, account: null })), missing: [],
    });
  });

  it("offers only the configured one, and the other can't be connected", async () => {
    const { githubClientId, githubClientSecret } = forges.clients;
    const { email, password } = await member();
    await other({ ...{ githubClientId, githubClientSecret } }, async (h) => {
      const browser = new Browser(h.raw);
      await browser.signIn(email, password);
      expect(await listed(browser)).toEqual({ forges: [{ kind: "github", host: "github.com", account: null }], missing: [] });
      expect((await browser.get("/api/forge/gitlab/connect")).statusCode).toBe(404);
    });
  });

  it("with none, tells an org admin which variables are missing, and a member only that there is none", async () => {
    const { email, password } = await member();
    await other({}, async (h) => {
      const admin = await h.app.inject({ method: "GET", url: "/api/forge" });
      expect(admin.statusCode, admin.body).toBe(200);
      expect(admin.json()).toEqual({ forges: [], missing: [GITHUB_VARS, GITLAB_VARS] });
      const browser = new Browser(h.raw);
      await browser.signIn(email, password);
      expect(await listed(browser)).toEqual({ forges: [], missing: [] });
    });
  });

  it("a client without its secret is not offered: only the secret is missing", async () => {
    const { gitlabClientId } = forges.clients;
    await other({ ...{ gitlabClientId } }, async (h) => {
      const res = await h.app.inject({ method: "GET", url: "/api/forge" });
      expect(res.json()).toEqual({ forges: [], missing: [GITHUB_VARS, { kind: "gitlab", vars: ["HUB_GITLAB_CLIENT_SECRET"] }] });
    });
  });

  it("reads the clients from the environment", () => {
    expect(configFromEnv({
      HUB_GITHUB_CLIENT_ID: "a", HUB_GITHUB_CLIENT_SECRET: "b", HUB_GITLAB_CLIENT_ID: "c", HUB_GITLAB_CLIENT_SECRET: "d",
    })).toMatchObject({ githubClientId: "a", githubClientSecret: "b", gitlabClientId: "c", gitlabClientSecret: "d" });
  });
});

describe.each(KINDS)("US-H11.7 connecting %s", (kind) => {
  it("AC2: the member sees the account's name and avatar, back on the page they started from; no token shows anywhere", async () => {
    const { browser } = await member();
    const next = "/w/w/specs/r1/pulls/12?tab=diff";
    const start = await browser.get(`/api/forge/${kind}/connect?next=${encodeURIComponent(next)}`);
    expect(start.headers["x-api-id"]).toBe("API-FORGE-CONNECT");
    const back = await browser.get(forges[kind].consent(String(start.headers.location)));
    expect(back.headers["x-api-id"]).toBe("API-FORGE-CALLBACK");
    const at = landed(back);
    expect(`${at.pathname}${at.search}`).toBe(next);
    // The second is a reload.
    for (let i = 0; i < 2; i++) expect(await accountOf(browser, kind)).toEqual(OCTO_SHOWN);
    const stored = await rows();
    expect(stored.length).toBeGreaterThan(0);
    const answers = [start, back, await browser.get("/api/forge")].map((r) => `${JSON.stringify(r.headers)}${r.body}`);
    for (const secret of SECRETS) {
      expect(JSON.stringify(stored), secret).not.toContain(secret);
      expect(lines.join(""), secret).not.toContain(secret);
      expect(answers.join(""), secret).not.toContain(secret);
    }
  });

  it("AC2: an account without a name shows its login; connecting again replaces it, for that member only", async () => {
    const [ana, bob] = [(await member()).browser, (await member()).browser];
    await bob.connect(forges[kind]);
    forges[kind].account = { id: 8, login: "hexa", name: null, avatarUrl: "https://img.example.test/hexa.png" };
    expect((await ana.connect(forges[kind])).pathname).toBe(SCREEN);
    expect(await accountOf(ana, kind)).toMatchObject({ login: "hexa", name: "hexa" });
    const before = (await rows()).length;
    forges[kind].account = OCTO;
    await ana.connect(forges[kind]);
    expect(await accountOf(ana, kind)).toEqual(OCTO_SHOWN);
    expect((await rows()).length).toBe(before);
    expect(await accountOf(bob, kind)).toEqual(OCTO_SHOWN);
  });

  it("AC2: a member who refuses on the forge, or a code the forge refuses, connects nothing and says why", async () => {
    const { browser } = await member();
    refused(landed(await browser.get(forges[kind].consent(await browser.start(forges[kind]), "deny"))), "denied");
    const back = new URL(forges[kind].consent(await browser.start(forges[kind])), PUBLIC_URL);
    back.searchParams.set("code", "another-code");
    refused(landed(await browser.get(`${back.pathname}${back.search}`)), "failed");
    expect(await accountOf(browser, kind)).toBeNull();
    for (const secret of SECRETS) expect(lines.join(""), secret).not.toContain(secret);
  });

  it("AC3: signs in at the configured address, or at the public forge without one", async () => {
    const { browser, email, password } = await member();
    // `consent` checks the whole address, the client, the scope and the callback under HUB_PUBLIC_URL.
    await browser.connect(forges[kind]);
    expect(forges[kind].exchanges).toBe(1);
    expect(await accountOf(browser, kind)).toEqual(OCTO_SHOWN);
    await other({ ...forges.clients }, async (h) => {
      const plain = new Browser(h.raw);
      await plain.signIn(email, password);
      const at = new URL(await plain.start(forges[kind]));
      expect(`${at.origin}${at.pathname}`).toBe(kind === "github" ? "https://github.com/login/oauth/authorize" : "https://gitlab.com/oauth/authorize");
    });
  });

  it("AC3: the private-address guard covers the sign-in too", async () => {
    const { email, password } = await member();
    await other({ ...forges.options, git: { caFile: forges.caFile, pullInterval: 0 } }, async (h) => {
      const browser = new Browser(h.raw);
      await browser.signIn(email, password);
      refused(await browser.connect(forges[kind]), "failed");
      expect(forges[kind].exchanges).toBe(0);
      expect(await accountOf(browser, kind)).toBeNull();
    });
  });

  it("AC4: an expired token is refreshed once, also when several pages ask at the same time", async () => {
    const { browser } = await member();
    const forge = forges[kind];
    forge.expiresIn = 1;
    await browser.connect(forge);
    forge.revokeAccess();
    const all = await Promise.all(Array.from({ length: 8 }, () => accountOf(browser, kind)));
    expect(all).toEqual(Array.from({ length: 8 }, () => OCTO_SHOWN));
    expect(forge.refreshes).toBe(1);
    // The new refresh token was kept: the old one no longer works.
    forge.revokeAccess();
    expect(await accountOf(browser, kind)).toEqual(OCTO_SHOWN);
    expect(forge.refreshes).toBe(2);
  });

  it("AC4: when the forge refuses the refresh, the account is disconnected with the reason and the member stays signed in", async () => {
    const { browser } = await member();
    const forge = forges[kind];
    await browser.connect(forge);
    forge.revokeAll();
    // The second is a reload: the refused token isn't tried again.
    for (let i = 0; i < 2; i++) {
      expect(await accountOf(browser, kind)).toEqual({ ...OCTO_SHOWN, disconnected: expect.stringContaining(LABEL[kind]) });
    }
    expect(forge.refreshes).toBe(1);
    expect((await browser.get("/api/auth/me")).statusCode).toBe(200);
    await browser.connect(forge);
    expect(await accountOf(browser, kind)).toEqual(OCTO_SHOWN);
  });

  it("AC4: a revoked token that has no refresh token disconnects the account", async () => {
    const { browser } = await member();
    forges[kind].refreshable = false;
    await browser.connect(forges[kind]);
    forges[kind].revokeAll();
    expect(await accountOf(browser, kind)).toMatchObject({ login: "octo", disconnected: expect.stringContaining(LABEL[kind]) });
    expect((await browser.get("/api/auth/me")).statusCode).toBe(200);
  });

  it("AC4: a forge that is down for now disconnects nobody, even while a token needs a refresh", async () => {
    const { browser } = await member();
    const forge = forges[kind];
    forge.expiresIn = 1;
    await browser.connect(forge);
    forge.down = true;
    expect(await accountOf(browser, kind)).toEqual(OCTO_SHOWN);
    forge.down = false;
    expect(await accountOf(browser, kind)).toEqual(OCTO_SHOWN);
    expect(forge.refreshes).toBe(1);
  });

  it("AC5: disconnecting deletes the member's tokens, and nobody else's", async () => {
    const [ana, bob] = [(await member()).browser, (await member()).browser];
    await ana.connect(forges[kind]);
    await bob.connect(forges[kind]);
    const before = (await rows()).length;
    const res = await ana.send({ method: "DELETE", url: `/api/forge/${kind}` });
    expect(res.statusCode, res.body).toBe(204);
    expect(res.headers["x-api-id"]).toBe("API-FORGE-DISCONNECT");
    expect((await rows()).length).toBe(before - 1);
    expect(await accountOf(ana, kind)).toBeNull();
    expect(await accountOf(bob, kind)).toEqual(OCTO_SHOWN);
    expect((await ana.send({ method: "DELETE", url: `/api/forge/${kind}` })).statusCode).toBe(404);
  });

  it("AC6: a state issued to another session is refused, also to one of the same member, and the forge isn't asked", async () => {
    const ana = await member();
    const again = new Browser(hub.raw);
    await again.signIn(ana.email, ana.password);
    for (const browser of [(await member()).browser, again]) {
      const back = forges[kind].consent(await ana.browser.start(forges[kind]));
      refused(landed(await browser.get(back)), "state");
      expect(await accountOf(browser, kind)).toBeNull();
    }
    expect(forges[kind].exchanges).toBe(0);
  });

  it("AC6: a state doesn't outlive the session it was issued to, in the same browser", async () => {
    const { browser } = await member();
    const bob = await member();
    const back = forges[kind].consent(await browser.start(forges[kind]));
    expect((await browser.send({ method: "POST", url: "/api/auth/logout" })).statusCode).toBe(204);
    await browser.signIn(bob.email, bob.password);
    refused(landed(await browser.get(back)), "state");
    expect(forges[kind].exchanges).toBe(0);
    expect(await accountOf(browser, kind)).toBeNull();
  });

  it("AC6: a forged or missing state, one used before and the other forge's are refused", async () => {
    const { browser } = await member();
    const callback = `/api/forge/${kind}/callback`;
    await browser.start(forges[kind]);
    refused(landed(await browser.get(`${callback}?code=code-1&state=forged`)), "state");
    await browser.start(forges[kind]);
    refused(landed(await browser.get(`${callback}?code=code-1`)), "state");
    const elsewhere = KINDS.find((k) => k !== kind)!;
    const crossed = forges[elsewhere].consent(await browser.start(forges[elsewhere]));
    refused(landed(await browser.get(crossed.replace(`/${elsewhere}/`, `/${kind}/`))), "state");
    expect(forges[kind].exchanges).toBe(0);
    const back = forges[kind].consent(await browser.start(forges[kind]));
    expect(landed(await browser.get(back)).pathname).toBe(SCREEN);
    refused(landed(await browser.get(back)), "state");
    expect(forges[kind].exchanges).toBe(1);
  });

  it("AC6: never returns to an address outside the hub, nor to an API path", async () => {
    const { browser } = await member();
    for (const next of [
      "https://evil.example.com/", "//evil.example.com", "/\\evil.example.com", "/\t/evil.example.com", "/.//evil.example.com", "javascript:alert(1)", "evil", "",
      `/api/forge/${kind}/connect`,
    ]) {
      // `landed` throws for another origin.
      expect((await browser.connect(forges[kind], next)).pathname, JSON.stringify(next)).toBe(SCREEN);
    }
  });
});
